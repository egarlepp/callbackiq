import type { TranscriptSpeakers } from "../db/schema";

/*
 * When each part of a transcript was said. A recording's speech engine gives
 * a start time for every word; these helpers line those words up with the
 * transcript's own words (which may have been tidied or edited since), turn
 * them into a start time per part, and group parts into 5 or 10 minute
 * windows. Without a recording, times are estimated from how far into the
 * transcript a word is, at a typical speaking pace, and shown as "about".
 */

/** A typical speaking pace, for estimated times: 150 words a minute. */
export const ESTIMATE_MS_PER_WORD = 400;
/** Windows are 5 minutes long, or 10 once the interview runs past an hour. */
export const SHORT_WINDOW_MS = 5 * 60_000;
export const LONG_WINDOW_MS = 10 * 60_000;
export const LONG_INTERVIEW_MS = 60 * 60_000;
/** How far ahead the aligner looks for the same word before giving up on one. */
const ALIGN_WINDOW = 40;
/** Below this share of words matched, the recording isn't this transcript. */
const MIN_MATCHED_SHARE = 0.3;

export interface TimedWord {
  word: string;
  startMs: number;
}

const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Fills unknown times by drawing a straight line between the known ones on either side. */
export function fillGaps(times: readonly (number | null)[]): number[] {
  const known = times
    .map((t, i) => (t === null ? null : { i, t }))
    .filter((k): k is { i: number; t: number } => k !== null);
  if (!known.length) return times.map((_, i) => i * ESTIMATE_MS_PER_WORD);
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i];
    if (t !== null && t !== undefined) {
      out.push(t);
      continue;
    }
    while (k < known.length - 1 && (known[k + 1]?.i ?? 0) < i) k += 1;
    const at = known[k];
    const before = at && at.i < i ? at : null;
    const after = known.find((x) => x.i > i) ?? null;
    if (before && after)
      out.push(Math.round(before.t + ((after.t - before.t) * (i - before.i)) / (after.i - before.i)));
    else if (before) out.push(before.t + (i - before.i) * ESTIMATE_MS_PER_WORD);
    else if (after) out.push(Math.max(0, after.t - (after.i - i) * ESTIMATE_MS_PER_WORD));
  }
  // Times never run backwards.
  for (let i = 1; i < out.length; i += 1) out[i] = Math.max(out[i] ?? 0, out[i - 1] ?? 0);
  return out;
}

/**
 * Gives each of the transcript's words a start time from the recording's timed
 * words. Words are matched in order, ignoring case and punctuation, looking a
 * little ahead on either side to step over words that were edited, added or
 * dropped; words with no match get a time between their neighbours'. Null when
 * too few words match for the recording to be this transcript.
 */
export function alignWordTimes(
  textWords: readonly string[],
  timed: readonly TimedWord[],
): number[] | null {
  if (!textWords.length) return [];
  const a = textWords.map(norm);
  const b = timed.map((w) => norm(w.word));
  const times: (number | null)[] = new Array(a.length).fill(null);
  let i = 0;
  let j = 0;
  let matched = 0;
  while (i < a.length && j < b.length) {
    if (!a[i]) {
      i += 1;
      continue;
    }
    if (!b[j]) {
      j += 1;
      continue;
    }
    if (a[i] === b[j]) {
      times[i] = timed[j]?.startMs ?? null;
      matched += 1;
      i += 1;
      j += 1;
      continue;
    }
    let skipB = -1;
    for (let d = 1; d <= ALIGN_WINDOW && j + d < b.length; d += 1)
      if (b[j + d] === a[i]) {
        skipB = d;
        break;
      }
    let skipA = -1;
    for (let d = 1; d <= ALIGN_WINDOW && i + d < a.length; d += 1)
      if (a[i + d] === b[j]) {
        skipA = d;
        break;
      }
    if (skipB > 0 && (skipA < 0 || skipB <= skipA)) j += skipB;
    else if (skipA > 0) i += skipA;
    else {
      i += 1;
      j += 1;
    }
  }
  const countable = a.filter(Boolean).length;
  if (!countable || matched / countable < MIN_MATCHED_SHARE) return null;
  return fillGaps(times);
}

/** The time each part starts: the time of its first word. */
export function partStartTimes(
  parts: readonly { text: string }[],
  wordTimes: readonly number[],
): number[] {
  let at = 0;
  return parts.map((p) => {
    const t = wordTimes[Math.min(at, wordTimes.length - 1)] ?? at * ESTIMATE_MS_PER_WORD;
    at += wordsOf(p.text).length;
    return t;
  });
}

/** Estimated start times: how many words came before, at a typical pace. */
export function estimatedPartTimes(parts: readonly { text: string }[]): number[] {
  let at = 0;
  return parts.map((p) => {
    const t = at * ESTIMATE_MS_PER_WORD;
    at += wordsOf(p.text).length;
    return t;
  });
}

/**
 * A time for every word of the parts, from each part's start time: the words
 * of a part are spread evenly up to the next part's start. Used when Claude
 * labels text the user has edited, so new parts still get times.
 */
export function wordTimesFromParts(
  parts: readonly { text: string; startMs?: number }[],
): number[] | null {
  if (!parts.length || parts.some((p) => typeof p.startMs !== "number")) return null;
  const out: number[] = [];
  parts.forEach((p, i) => {
    const n = wordsOf(p.text).length;
    const from = p.startMs ?? 0;
    const next = parts[i + 1]?.startMs;
    const to = typeof next === "number" && next > from ? next : from + n * ESTIMATE_MS_PER_WORD;
    for (let k = 0; k < n; k += 1) out.push(Math.round(from + ((to - from) * k) / Math.max(n, 1)));
  });
  return out;
}

/** Puts a start time on each part from per-word times over the parts' own words. */
export function withPartTimes(
  value: TranscriptSpeakers,
  wordTimes: readonly number[] | null,
): TranscriptSpeakers {
  const words = value.parts.reduce((n, p) => n + wordsOf(p.text).length, 0);
  if (!wordTimes || wordTimes.length !== words) {
    return { ...value, parts: value.parts.map(({ speaker, text }) => ({ speaker, text })) };
  }
  const starts = partStartTimes(value.parts, wordTimes);
  return {
    ...value,
    parts: value.parts.map((p, i) => ({ speaker: p.speaker, text: p.text, startMs: starts[i] ?? 0 })),
  };
}

/** The parts' times: from the recording when every part has one, else estimated. */
export function transcriptTimes(
  parts: readonly { text: string; startMs?: number }[],
): { startMs: number[]; exact: boolean } {
  const exact = parts.length > 0 && parts.every((p) => typeof p.startMs === "number");
  return {
    startMs: exact ? parts.map((p) => p.startMs ?? 0) : estimatedPartTimes(parts),
    exact,
  };
}

export interface TimeWindow {
  fromMs: number;
  toMs: number;
}

/** 5-minute windows, or 10-minute ones past an hour, covering every part. */
export function timeWindows(lastStartMs: number): TimeWindow[] {
  const size = lastStartMs >= LONG_INTERVIEW_MS ? LONG_WINDOW_MS : SHORT_WINDOW_MS;
  const count = Math.max(1, Math.floor(lastStartMs / size) + 1);
  return Array.from({ length: count }, (_, k) => ({ fromMs: k * size, toMs: (k + 1) * size }));
}

/** Which window a time falls in. */
export function windowIndex(ms: number, windows: readonly TimeWindow[]): number {
  const size = windows[0] ? windows[0].toMs - windows[0].fromMs : SHORT_WINDOW_MS;
  return Math.min(Math.max(0, Math.floor(ms / size)), Math.max(0, windows.length - 1));
}

/** "4:05", or "1:04:05" past an hour. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** A window as minutes, such as "5–10 min". */
export function windowLabel(w: TimeWindow): string {
  return `${Math.round(w.fromMs / 60_000)}–${Math.round(w.toMs / 60_000)} min`;
}

/** The text's words paired with their stored times. Null when there are none or they no longer fit the text. */
export function timedWords(
  text: string,
  wordTimes: readonly number[] | null | undefined,
): TimedWord[] | null {
  if (!wordTimes?.length) return null;
  const words = wordsOf(text);
  if (words.length !== wordTimes.length) return null;
  return words.map((word, i) => ({ word, startMs: wordTimes[i] ?? 0 }));
}

/**
 * Puts recording times on the parts by lining their words up with the timed
 * words, so parts the user edited, merged or split still get the right time.
 * Without timed words, any times on the parts are taken off.
 */
export function timeParts(
  value: TranscriptSpeakers,
  timed: readonly TimedWord[] | null,
): TranscriptSpeakers {
  const words = value.parts.flatMap((p) => wordsOf(p.text));
  return withPartTimes(value, timed ? alignWordTimes(words, timed) : null);
}
