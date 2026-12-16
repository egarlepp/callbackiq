import type { SpeakerAudio, SpeakerLevelFit, SpeakerVoiceFit, TranscriptSpeakers } from "../db/schema";
import { alignWordTimes } from "./transcript-times";
import { CANDIDATE_NAME, shortParagraphs, splitSentences } from "./transcript-speakers";

/*
 * Who said each word, from the recording rather than from the text. When the
 * user records a call on their own computer, their microphone is far louder
 * than the other side of the call, so each word's loudness falls into one of
 * two groups. A two-state model then smooths the word-by-word guesses: the
 * speaker only changes where the loudness says so clearly, and a pause makes
 * a change more likely. Each word also gets a confidence, and words the audio
 * can't settle are marked for the user to check instead of being guessed.
 *
 * Voice separation, when it has run, is a second signal: each word's voice
 * (one of two voice prints) adds evidence for its side, so a quiet reply in
 * the middle of the other person's turn can still be heard as yours, and a
 * recording where both sides are at the same level can still be labeled.
 * Where the voice and the loudness clearly disagree, the words are marked
 * to check rather than settled silently.
 *
 * The audio tells "you" from "the other side". When Claude has also labeled
 * the text, Claude's names are used, and with more than one interviewer
 * Claude decides which of them said the quiet words.
 *
 * Pure, so the tests and the labeling service share it. Nothing here changes,
 * drops or adds a word.
 */

/** Below this many measured words, the two groups can't be told apart reliably. */
const MIN_WORDS = 50;
/** The two groups must be at least this far apart, in dB... */
const MIN_GAP_DB = 10;
/** ...and this many spreads apart (gap over the pooled standard deviation). */
const MIN_SEPARATION = 2.5;
/** Each group must hold at least this share of the words. */
const MIN_SHARE = 0.08;
/** A spread below this is noise from too few words, not a real group. */
const MIN_SD_DB = 2;
/** Words at or below this level had no sound to measure. */
const UNMEASURED_DB = -90;
/** One word's loudness never counts for more than this, so a single odd word can't flip a turn. */
const MAX_EVIDENCE = 15;

/** A gap this long between two word starts is a pause, where a quick reply from the other person can fit. */
const MIN_PAUSE_MS = 700;
/** Up to this many unsure words with no pause around them stay with the sentence they sit in. */
const MAX_ABSORBED_WORDS = 3;

/** At or above this confidence, the audio decides who said a word. */
export const SURE = 0.9;
/** Below this confidence, a word is marked for the user to check. */
export const REVIEW_BELOW = 0.75;
/** When the audio and Claude disagree, a word below this confidence is marked to check. */
export const REVIEW_DISAGREE_BELOW = 0.97;

/** How much one word's voice counts, in the same units as a word's loudness evidence (which tops out at 15). */
export const VOICE_EVIDENCE = 5;
/** A word gets a voice only when the other voice covers less than this share of the voiced time around it. */
const MAX_OTHER_VOICE = 0.35;
/** A word's voice is read over this window from its start (capped at the next word)... */
const VOICE_WINDOW_MS = 600;
/** ...and at least this long. */
const MIN_VOICE_WINDOW_MS = 80;
/** With loudness usable too, the voices must agree with it on at least this share of clear words, or they split something else (noise, the line) and are not used. */
export const MIN_VOICE_AGREEMENT = 0.65;
/** A run of at least this many words whose voice says the other side is marked to check; shorter runs are voice-print noise. */
export const MIN_VOICE_CONFLICT_WORDS = 2;

export interface WordSide {
  /** True: the loud group (the person whose computer recorded the call). */
  loud: boolean;
  /** How sure the audio is, from 0.5 (no idea) to 1. */
  confidence: number;
}

const endsSentence = (token: string) => /[.!?]["'”’)\]]*$/.test(token);
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);
const sd = (xs: readonly number[], m: number) => Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Splits word levels into a loud and a quiet group (two-means) and says
 * whether they are far enough apart to tell two speakers by. A recording
 * where both sides were levelled (a meeting service's own recording, say)
 * comes back not separable, and labeling falls back to the text alone.
 */
export function fitLevels(levels: readonly number[]): SpeakerLevelFit {
  const measured = levels.filter((l) => l > UNMEASURED_DB);
  const sorted = [...measured].sort((a, b) => a - b);
  let lo = sorted[Math.floor(sorted.length * 0.25)] ?? 0;
  let hi = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
  let quiet: number[] = [];
  let loud: number[] = [];
  for (let iter = 0; iter < 50; iter += 1) {
    const cut = (lo + hi) / 2;
    quiet = measured.filter((l) => l < cut);
    loud = measured.filter((l) => l >= cut);
    const nlo = quiet.length ? mean(quiet) : lo;
    const nhi = loud.length ? mean(loud) : hi;
    if (Math.abs(nlo - lo) < 0.01 && Math.abs(nhi - hi) < 0.01) break;
    lo = nlo;
    hi = nhi;
  }
  const loudMean = loud.length ? mean(loud) : hi;
  const quietMean = quiet.length ? mean(quiet) : lo;
  const loudSd = Math.max(MIN_SD_DB, sd(loud, loudMean));
  const quietSd = Math.max(MIN_SD_DB, sd(quiet, quietMean));
  const gapDb = loudMean - quietMean;
  const separation = gapDb / Math.sqrt((loudSd ** 2 + quietSd ** 2) / 2);
  const n = Math.max(measured.length, 1);
  const separable =
    measured.length >= MIN_WORDS &&
    gapDb >= MIN_GAP_DB &&
    separation >= MIN_SEPARATION &&
    loud.length / n >= MIN_SHARE &&
    quiet.length / n >= MIN_SHARE;
  return {
    loud: { meanDb: round1(loudMean), sdDb: round1(loudSd), share: Math.round((loud.length / n) * 100) / 100 },
    quiet: { meanDb: round1(quietMean), sdDb: round1(quietSd), share: Math.round((quiet.length / n) * 100) / 100 },
    gapDb: round1(gapDb),
    separation: round1(separation),
    separable,
  };
}

/**
 * Each word's voice, from voice segments and the words' start times (ms):
 * the voice heard most over the word, or null when no voice covers it or
 * both voices do (people talking over each other).
 */
export function wordVoices(
  segments: readonly { startMs: number; endMs: number; voice: number }[],
  startsMs: readonly number[],
): (0 | 1 | null)[] {
  return startsMs.map((start, i) => {
    const next = startsMs[i + 1];
    const end = Math.max(start + MIN_VOICE_WINDOW_MS, Math.min(start + VOICE_WINDOW_MS, next ?? start + VOICE_WINDOW_MS));
    const heard: [number, number] = [0, 0];
    for (const seg of segments) {
      if (seg.startMs >= end) break;
      const overlap = Math.min(end, seg.endMs) - Math.max(start, seg.startMs);
      if (overlap > 0) heard[seg.voice === 0 ? 0 : 1] += overlap;
    }
    const [a, b] = heard;
    const total = a + b;
    if (!total || Math.min(a, b) / total >= MAX_OTHER_VOICE) return null;
    return a > b ? 0 : 1;
  });
}

/**
 * How the two voices line up with the loudness: which voice is the user,
 * and whether the voices are worth using. With separable loudness the user's
 * voice is the one that mostly falls in the loud group; otherwise it is the
 * louder voice on average (true when the user recorded on their own computer,
 * and only a guess otherwise, which is why the page says so).
 */
export function fitVoices(voices: readonly (0 | 1 | null)[], levels: readonly number[], fit: SpeakerLevelFit): SpeakerVoiceFit {
  const n = Math.max(voices.length, 1);
  const count = [0, 0];
  const sum = [0, 0];
  const measured = [0, 0];
  for (let i = 0; i < voices.length; i += 1) {
    const v = voices[i];
    if (v === null || v === undefined) continue;
    count[v] = (count[v] ?? 0) + 1;
    const l = levels[i] ?? UNMEASURED_DB;
    if (l > UNMEASURED_DB) {
      sum[v] = (sum[v] ?? 0) + l;
      measured[v] = (measured[v] ?? 0) + 1;
    }
  }
  const shares: [number, number] = [Math.round(((count[0] ?? 0) / n) * 100) / 100, Math.round(((count[1] ?? 0) / n) * 100) / 100];
  let loudVoice: 0 | 1;
  let agreement: number | null = null;
  if (fit.separable) {
    const cut = (fit.loud.meanDb + fit.quiet.meanDb) / 2;
    const margin = Math.min(fit.loud.sdDb, fit.quiet.sdDb);
    // [voice][loud group]: words clearly in one loudness group.
    const table = [
      [0, 0],
      [0, 0],
    ];
    voices.forEach((v, i) => {
      const l = levels[i] ?? UNMEASURED_DB;
      if (v === null || v === undefined || l <= UNMEASURED_DB || Math.abs(l - cut) < margin) return;
      const row = table[v];
      if (row) row[l >= cut ? 1 : 0] = (row[l >= cut ? 1 : 0] ?? 0) + 1;
    });
    const t = (v: number, g: number) => table[v]?.[g] ?? 0;
    const asIs = t(0, 1) + t(1, 0);
    const swapped = t(1, 1) + t(0, 0);
    loudVoice = asIs >= swapped ? 0 : 1;
    const clear = asIs + swapped;
    agreement = clear ? Math.round((Math.max(asIs, swapped) / clear) * 100) / 100 : null;
  } else {
    const mean = (v: number) => ((measured[v] ?? 0) ? (sum[v] ?? 0) / (measured[v] ?? 1) : -Infinity);
    loudVoice = mean(0) >= mean(1) ? 0 : 1;
  }
  const voiced = (count[0] ?? 0) + (count[1] ?? 0);
  const usable =
    voiced >= MIN_WORDS &&
    shares[0] >= MIN_SHARE &&
    shares[1] >= MIN_SHARE &&
    (agreement === null ? !fit.separable : agreement >= MIN_VOICE_AGREEMENT);
  return { loudVoice, shares, agreement, usable };
}

/** Whether the stored audio can say who spoke: the loudness splits into two sides, or the voices do. */
export function audioCanLabel(audio: SpeakerAudio | null | undefined): boolean {
  return Boolean(audio && (audio.fit.separable || audio.voiceFit?.usable));
}

/** Each word's voice evidence as "is the loud side": true, false, or null for none. */
export function voiceSides(voices: readonly (0 | 1 | null)[] | undefined, voiceFit: SpeakerVoiceFit | undefined): (boolean | null)[] | undefined {
  if (!voices || !voiceFit?.usable) return undefined;
  return voices.map((v) => (v === null ? null : v === voiceFit.loudVoice));
}

/** Log-likelihood of a level under a group, as a normal distribution. */
function logLik(level: number, c: { meanDb: number; sdDb: number }): number {
  const z = (level - c.meanDb) / c.sdDb;
  return -0.5 * z * z - Math.log(c.sdDb);
}

/** The cost of changing speaker between two words: high mid-phrase, low after a pause. */
function switchCost(gapMs: number): number {
  if (gapMs < 500) return 3;
  if (gapMs < 1100) return 1;
  return 0.3;
}

const logSumExp = (a: number, b: number) => {
  const m = Math.max(a, b);
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
};

/**
 * Which group said each word and how sure that is, from the word levels and
 * start times (ms). A two-state hidden Markov model, solved forwards and
 * backwards, so each word's confidence takes the words around it into
 * account. Words with no sound measured lean on their neighbors.
 */
export function wordSides(
  levels: readonly number[],
  startsMs: readonly number[],
  fit: SpeakerLevelFit,
  voiceLoud?: readonly (boolean | null)[],
): WordSide[] {
  const n = levels.length;
  if (!n) return [];
  // Evidence for "loud" minus "quiet", per word: the loudness (capped) when it can tell the sides apart, plus the voice.
  const ev = levels.map((l, i) => {
    const level = !fit.separable || l <= UNMEASURED_DB ? 0 : Math.max(-MAX_EVIDENCE, Math.min(MAX_EVIDENCE, logLik(l, fit.loud) - logLik(l, fit.quiet)));
    const v = voiceLoud?.[i];
    const d = level + (v === true ? VOICE_EVIDENCE : v === false ? -VOICE_EVIDENCE : 0);
    return [d / 2, -d / 2] as const;
  });
  const trans = (i: number) => {
    const c = switchCost((startsMs[i] ?? 0) - (startsMs[i - 1] ?? 0));
    const stay = -Math.log1p(Math.exp(-c));
    return { stay, move: stay - c };
  };
  // Forward pass (log space), state 0 = loud, 1 = quiet.
  const fwd: [number, number][] = [];
  const first = ev[0] ?? [0, 0];
  fwd.push([Math.log(0.5) + first[0], Math.log(0.5) + first[1]]);
  for (let i = 1; i < n; i += 1) {
    const { stay, move } = trans(i);
    const [p0, p1] = fwd[i - 1] ?? [0, 0];
    const e = ev[i] ?? [0, 0];
    fwd.push([logSumExp(p0 + stay, p1 + move) + e[0], logSumExp(p1 + stay, p0 + move) + e[1]]);
  }
  // Backward pass.
  const bwd: [number, number][] = new Array(n);
  bwd[n - 1] = [0, 0];
  for (let i = n - 2; i >= 0; i -= 1) {
    const { stay, move } = trans(i + 1);
    const [b0, b1] = bwd[i + 1] ?? [0, 0];
    const e = ev[i + 1] ?? [0, 0];
    bwd[i] = [logSumExp(stay + e[0] + b0, move + e[1] + b1), logSumExp(stay + e[1] + b1, move + e[0] + b0)];
  }
  return fwd.map(([f0, f1], i) => {
    const [b0, b1] = bwd[i] ?? [0, 0];
    const a = f0 + b0;
    const b = f1 + b1;
    const pLoud = 1 / (1 + Math.exp(b - a));
    return { loud: pLoud >= 0.5, confidence: Math.round(Math.max(pLoud, 1 - pLoud) * 1000) / 1000 };
  });
}

/**
 * The stored audio evidence, lined up with `textWords`. When the user has
 * edited the words since import, each edited word takes the level and time
 * of the imported word it lines up with. Null when they can't be lined up.
 */
export function evidenceForWords(
  textWords: readonly string[],
  baseWords: readonly string[],
  audio: SpeakerAudio,
  wordTimes: readonly number[],
): { levels: number[]; startsMs: number[]; voiceLoud?: (boolean | null)[] } | null {
  if (audio.levels.length !== baseWords.length || wordTimes.length !== baseWords.length) return null;
  const voiceLoud = audio.voices?.length === baseWords.length ? voiceSides(audio.voices, audio.voiceFit) : undefined;
  const same = textWords.length === baseWords.length && textWords.every((w, i) => w === baseWords[i]);
  if (same) return { levels: [...audio.levels], startsMs: [...wordTimes], ...(voiceLoud ? { voiceLoud } : {}) };
  // Line the words up by treating each imported word's position as its "time".
  const at = alignWordTimes(textWords, baseWords.map((word, i) => ({ word, startMs: i })));
  if (!at) return null;
  const pick = (i: number) => Math.min(baseWords.length - 1, Math.max(0, Math.round(at[i] ?? 0)));
  return {
    levels: textWords.map((_, i) => audio.levels[pick(i)] ?? UNMEASURED_DB - 10),
    startsMs: textWords.map((_, i) => wordTimes[pick(i)] ?? 0),
    ...(voiceLoud ? { voiceLoud: textWords.map((_, i) => voiceLoud[pick(i)] ?? null) } : {}),
  };
}

type Review = NonNullable<TranscriptSpeakers["parts"][number]["review"]>;

interface WordLabel {
  speaker: string;
  confidence: number;
  review: Review | null;
}

/** Each word's speaker id from labeled parts. */
function speakerPerWord(value: TranscriptSpeakers): string[] {
  return value.parts.flatMap((p) => p.text.split(/\s+/).filter(Boolean).map(() => p.speaker));
}

/** The speaker id that said the most of the given words. */
function mostCommon(ids: readonly (string | undefined)[], exclude?: string): string | null {
  const counts = new Map<string, number>();
  for (const id of ids) if (id && id !== exclude) counts.set(id, (counts.get(id) ?? 0) + 1);
  let best: string | null = null;
  let top = 0;
  for (const [id, c] of counts) if (c > top) [best, top] = [id, c];
  return best;
}

/**
 * Takes the check mark off single unsure words that don't matter: a word
 * inside one speaker's turn that stays with that speaker, and a word right
 * at a change of speaker (which side of the change it lands on changes
 * nothing worth checking). A single word that would be a different speaker
 * from both its neighbors, such as a quick "Exactly." in the middle of the
 * other person's answer, keeps its mark, and so does any run of two or more
 * unsure words.
 */
function quietReviews(labels: WordLabel[], words: readonly string[], startsMs: readonly number[] | undefined): void {
  type Run = { from: number; to: number; speaker: string; review: Review | null };
  const runs: Run[] = [];
  labels.forEach((l, i) => {
    const last = runs.at(-1);
    if (last && last.speaker === l.speaker && last.review === l.review) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, speaker: l.speaker, review: l.review });
  });
  const pauseAt = (i: number) => startsMs !== undefined && i > 0 && i < startsMs.length && (startsMs[i] ?? 0) - (startsMs[i - 1] ?? 0) >= MIN_PAUSE_MS;
  runs.forEach((run, k) => {
    if (run.review !== "unclear") return;
    const before = runs[k - 1]?.speaker;
    const after = runs[k + 1]?.speaker;
    const flanked = before !== undefined && before === after;
    const size = run.to - run.from;
    const clear = (speaker?: string) => {
      for (let i = run.from; i < run.to; i += 1) {
        const label = labels[i];
        if (!label) continue;
        label.review = null;
        if (speaker) label.speaker = speaker;
      }
    };
    // A few unsure words inside a sentence, with no pause on either side, are part of that sentence.
    // A whole short sentence ("100%.", "Exactly.") may be the other person cutting in, so it stays marked.
    const wholeSentence = (run.from === 0 || endsSentence(words[run.from - 1] ?? "")) && endsSentence(words[run.to - 1] ?? "");
    if (flanked && size <= MAX_ABSORBED_WORDS && !wholeSentence && !pauseAt(run.from) && !pauseAt(run.to)) return clear(before);
    if (size > 1 || wholeSentence) return;
    const island = flanked && before !== run.speaker;
    if (!island) clear();
  });
}

export interface AudioLabelOptions {
  /** Claude's labels for the same words, when Claude labeled them too. */
  claude?: TranscriptSpeakers | null;
  /** The other side's name when there is only one interviewer; else they stay unnamed. */
  otherName?: string | null;
  /** Each word's start time in ms, so a pause can tell a quick reply from a quiet word mid-sentence. */
  startsMs?: readonly number[];
  /** Each word's voice as "is the loud side" (null: none), when the voices were separated. */
  voiceLoud?: readonly (boolean | null)[];
}

/**
 * Words where the voice says one side and the final choice is the other, in
 * runs long enough to matter: a quiet reply the loudness put on the other
 * side, or a voice-print slip. Either way the user should hear it.
 */
function voiceConflicts(sides: readonly WordSide[], voiceLoud: readonly (boolean | null)[] | undefined): boolean[] {
  const out = sides.map(() => false);
  if (!voiceLoud) return out;
  let from = -1;
  const close = (to: number) => {
    if (from >= 0 && to - from >= MIN_VOICE_CONFLICT_WORDS) for (let k = from; k < to; k += 1) out[k] = true;
    from = -1;
  };
  sides.forEach((side, i) => {
    const v = voiceLoud[i];
    const conflict = v !== null && v !== undefined && v !== side.loud;
    if (conflict && from < 0) from = i;
    if (!conflict) close(i);
  });
  close(sides.length);
  return out;
}

/**
 * Builds speaker parts from the audio's word-by-word sides. The loud group
 * is you (or whoever Claude put most of those words under); the quiet group
 * is the other side, split between interviewers the way Claude split them.
 * Where the audio is unsure, Claude's choice stands (or the audio's best
 * guess, without Claude), and the words are put in a part of their own,
 * marked to check.
 */
export function partsFromAudio(words: readonly string[], sides: readonly WordSide[], opts: AudioLabelOptions = {}): TranscriptSpeakers {
  const claude = opts.claude ?? null;
  const claudeWords = claude ? speakerPerWord(claude) : [];
  const usable = claude !== null && claudeWords.length === words.length;
  const names = new Map<string, string>(usable ? claude.speakers.map((s) => [s.id, s.name]) : []);
  const sure = (loud: boolean) => claudeWords.filter((_, i) => sides[i]?.loud === loud && (sides[i]?.confidence ?? 0) >= SURE);

  let loudId = usable ? mostCommon(sure(true)) : null;
  if (!loudId) {
    loudId = "s1";
    names.set(loudId, names.get(loudId) ?? CANDIDATE_NAME);
  }
  let quietId = usable ? mostCommon(sure(false), loudId) : null;
  if (!quietId) {
    let n = 1;
    while (names.has(`s${n}`) || `s${n}` === loudId) n += 1;
    quietId = `s${n}`;
    names.set(quietId, opts.otherName?.trim() || "");
  }

  const conflicts = voiceConflicts(sides, opts.voiceLoud);
  const labels: WordLabel[] = words.map((_, i) => {
    const side = sides[i] ?? { loud: true, confidence: 0.5 };
    const fromClaude = usable ? claudeWords[i] : undefined;
    let speaker: string;
    if (side.confidence >= SURE) {
      speaker = side.loud ? loudId : fromClaude && fromClaude !== loudId ? fromClaude : quietId;
    } else {
      speaker = fromClaude ?? (side.loud ? loudId : quietId);
    }
    const claudeSaysLoud = fromClaude === undefined ? null : fromClaude === loudId;
    let review: Review | null = null;
    if (side.confidence < REVIEW_BELOW) review = "unclear";
    else if (claudeSaysLoud !== null && claudeSaysLoud !== side.loud && side.confidence < REVIEW_DISAGREE_BELOW) review = "disagree";
    else if (conflicts[i]) review = "voice";
    return { speaker, confidence: side.confidence, review };
  });

  quietReviews(labels, words, opts.startsMs);

  // Runs of the same speaker and the same review mark become parts; long runs are cut into short paragraphs.
  const parts: TranscriptSpeakers["parts"] = [];
  let i = 0;
  while (i < words.length) {
    const head = labels[i];
    if (!head) break;
    let j = i + 1;
    while (j < words.length && labels[j]?.speaker === head.speaker && labels[j]?.review === head.review) j += 1;
    const run = words.slice(i, j);
    const confidence = mean(labels.slice(i, j).map((l) => l.confidence));
    const chunks = head.review ? [run.join(" ")] : shortParagraphs(splitSentences(run.join(" ")));
    for (const text of chunks)
      parts.push({
        speaker: head.speaker,
        text,
        confidence: Math.round(confidence * 100) / 100,
        ...(head.review ? { review: head.review } : {}),
      });
    i = j;
  }

  const used = [...new Set(parts.map((p) => p.speaker))];
  return {
    speakers: used.map((id, k) => ({ id, name: names.get(id) || `Speaker ${k + 1}` })),
    parts,
    labeledBy: usable ? "audio+claude" : "audio",
  };
}

/** How many parts are marked for the user to check. */
export function partsToCheck(value: TranscriptSpeakers): number {
  return value.parts.filter((p) => p.review).length;
}
