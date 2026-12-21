import { z } from "zod";

/*
 * Delivery facts: blunt counts worked out in code from an answer's text, the
 * same way for imported, typed and spoken answers. Nothing here calls Claude.
 * They are counts, not judgments: "like" in "I'd like to" still counts.
 */

export const MAX_LIST_WORDS = 40;
export const MAX_LIST_ENTRY = 30;

/** Rough speaking pace used to estimate an answer's length from its words. */
export const ESTIMATED_WORDS_PER_MINUTE = 150;

export const DEFAULT_FILLERS = ["um", "umm", "uh", "uhh", "er", "erm", "ah", "hmm", "mm", "like", "you know", "i mean"] as const;
export const DEFAULT_HEDGES = ["i think", "maybe", "probably", "kind of", "sort of", "i guess", "just", "perhaps", "i believe"] as const;

export interface WordLists {
  fillers: string[];
  hedges: string[];
}

export const DEFAULT_WORD_LISTS: WordLists = { fillers: [...DEFAULT_FILLERS], hedges: [...DEFAULT_HEDGES] };

const entry = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(MAX_LIST_ENTRY, `Each word or phrase is at most ${MAX_LIST_ENTRY} characters`)
  .refine((s) => /[a-z]/.test(s), "Each entry needs a letter");

export const wordListsSchema = z
  .object({
    fillers: z.array(entry).max(MAX_LIST_WORDS, `At most ${MAX_LIST_WORDS} fillers`),
    hedges: z.array(entry).max(MAX_LIST_WORDS, `At most ${MAX_LIST_WORDS} hedges`),
  })
  .transform((l) => ({ fillers: [...new Set(l.fillers)], hedges: [...new Set(l.hedges)] }))
  .refine((l) => !l.fillers.some((f) => l.hedges.includes(f)), "A phrase can be a filler or a hedge, not both");

export type FactKind = "filler" | "hedge" | "self" | "team" | "number" | "leadIn";

/** A run of the answer's text, marked when it was counted. */
export interface FactSegment {
  text: string;
  kind: FactKind | null;
}

export interface WordTally {
  total: number;
  /** Most used first. */
  byWord: { word: string; count: number }[];
}

export interface DeliveryFacts {
  words: number;
  fillers: WordTally;
  hedges: WordTally;
  /** "I", "me", "my" and the like, outside a counted phrase such as "I think". */
  self: number;
  /** "we", "us", "our" and the like. */
  team: number;
  /** Runs of figures: "61%", "twelve", "$1.2 million" each count once. */
  numbers: number;
  /** Words of throat-clearing ("So, um, that's a good question.") before the answer starts. */
  leadInWords: number;
  segments: FactSegment[];
}

const SELF = new Set(["i", "i'm", "i've", "i'd", "i'll", "me", "my", "mine", "myself"]);
const TEAM = new Set(["we", "we're", "we've", "we'd", "we'll", "us", "our", "ours", "ourselves"]);
const NUMBER_WORDS = new Set(
  "two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion dozen half percent".split(
    " ",
  ),
);
const LEAD_IN_WORDS = new Set(["so", "yeah", "yes", "well", "okay", "ok", "right", "sure", "oh", "alright", "absolutely", "and", "hmm"]);
const LEAD_IN_PHRASES = [
  "that's a good question",
  "that's a great question",
  "that's an interesting question",
  "that's a really good question",
  "good question",
  "great question",
  "let me think about that",
  "let me think",
  "thanks for asking",
  "thank you for asking",
  "that's interesting",
].map((p) => p.split(" "));

/** "like" after these is a verb or a comparison ("I'd like to", "it looks like"), not a filler. */
const LIKE_NOT_FILLER_AFTER = new Set(["would", "i'd", "we'd", "you'd", "they'd", "he'd", "she'd", "look", "looks", "looked", "feel", "feels", "felt", "sounds", "seems", "seemed", "something", "things", "don't", "didn't", "really"]);

const normalize = (token: string) =>
  token
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^[^a-z0-9$]+|[^a-z0-9%]+$/g, "");

interface Token {
  start: number;
  end: number;
  norm: string;
  raw: string;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/\S+/g)) {
    const raw = m[0];
    const norm = normalize(raw);
    if (!norm) continue;
    // Highlight the word, not the punctuation around it.
    const lead = raw.length - raw.replace(/^[^A-Za-z0-9$\u2018\u2019']+/, "").length;
    const trail = raw.length - raw.replace(/[^A-Za-z0-9%]+$/, "").length;
    out.push({ start: (m.index ?? 0) + lead, end: (m.index ?? 0) + raw.length - trail, norm, raw });
  }
  return out;
}

const phrases = (list: readonly string[]) =>
  list
    .map((p) => p.trim().toLowerCase().split(/\s+/).map(normalize).filter(Boolean))
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);

function matchAt(tokens: Token[], i: number, list: string[][]): number {
  for (const p of list) {
    if (p.every((w, j) => tokens[i + j]?.norm === w)) return p.length;
  }
  return 0;
}

const isNumber = (t: Token) => /\d/.test(t.norm) || NUMBER_WORDS.has(t.norm);

function tally(counts: Map<string, number>): WordTally {
  const byWord = [...counts.entries()].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
  return { total: byWord.reduce((n, w) => n + w.count, 0), byWord };
}

/** Counts fillers, hedges, I and we, numbers and the lead-in in one answer. */
export function deliveryFacts(text: string, lists: WordLists = DEFAULT_WORD_LISTS): DeliveryFacts {
  const tokens = tokenize(text);
  const fillerList = phrases(lists.fillers);
  const hedgeList = phrases(lists.hedges);
  const kinds: (FactKind | null)[] = tokens.map(() => null);
  const fillerCounts = new Map<string, number>();
  const hedgeCounts = new Map<string, number>();

  for (let i = 0; i < tokens.length; ) {
    const likeVerb = tokens[i]?.norm === "like" && LIKE_NOT_FILLER_AFTER.has(tokens[i - 1]?.norm ?? "");
    const f = likeVerb ? 0 : matchAt(tokens, i, fillerList);
    const h = f ? 0 : matchAt(tokens, i, hedgeList);
    const len = f || h;
    if (len) {
      const phrase = tokens.slice(i, i + len).map((t) => t.norm).join(" ");
      const counts = f ? fillerCounts : hedgeCounts;
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
      for (let j = i; j < i + len; j += 1) kinds[j] = f ? "filler" : "hedge";
      i += len;
    } else i += 1;
  }

  let leadInEnd = 0;
  while (leadInEnd < tokens.length) {
    const p = matchAt(tokens, leadInEnd, LEAD_IN_PHRASES);
    if (p) leadInEnd += p;
    else if (kinds[leadInEnd] || LEAD_IN_WORDS.has(tokens[leadInEnd]?.norm ?? "")) leadInEnd += 1;
    else break;
  }
  // An answer that is nothing but lead-in words has no answer to start.
  if (leadInEnd === tokens.length) leadInEnd = 0;
  for (let j = 0; j < leadInEnd; j += 1) kinds[j] ??= "leadIn";

  let self = 0;
  let team = 0;
  let numbers = 0;
  tokens.forEach((t, i) => {
    if (kinds[i]) return;
    if (SELF.has(t.norm)) {
      self += 1;
      kinds[i] = "self";
    } else if (TEAM.has(t.norm) && !(t.norm === "us" && t.raw.replace(/[^A-Za-z]/g, "") === "US")) {
      team += 1;
      kinds[i] = "team";
    } else if (isNumber(t)) {
      kinds[i] = "number";
      if (!(i > 0 && kinds[i - 1] === "number")) numbers += 1;
    }
  });

  const segments: FactSegment[] = [];
  let at = 0;
  tokens.forEach((t, i) => {
    const kind = kinds[i] ?? null;
    if (!kind) return;
    if (t.start > at) segments.push({ text: text.slice(at, t.start), kind: null });
    segments.push({ text: text.slice(t.start, t.end), kind });
    at = t.end;
  });
  if (at < text.length) segments.push({ text: text.slice(at), kind: null });

  return {
    words: tokens.length,
    fillers: tally(fillerCounts),
    hedges: tally(hedgeCounts),
    self,
    team,
    numbers,
    leadInWords: leadInEnd,
    segments,
  };
}

/** Minutes an answer of `words` takes at the estimated pace. */
export function estimatedMinutes(words: number): number {
  return words / ESTIMATED_WORDS_PER_MINUTE;
}

/** "um ×2 · you know ×1", most used first. */
export function tallyLabel(t: WordTally, max = 4): string {
  const shown = t.byWord.slice(0, max).map((w) => `${w.word} ×${w.count}`);
  return t.byWord.length > max ? `${shown.join(" · ")} · +${t.byWord.length - max} more` : shown.join(" · ");
}

/**
 * The counts as one line for Claude's scorer, always from the default word
 * lists so that changing your lists never changes how an answer is scored.
 */
export function scorerCountsLine(answer: string): string {
  const f = deliveryFacts(answer);
  const fillers = f.fillers.total ? ` (${f.fillers.byWord.map((w) => `${w.word} ×${w.count}`).join(", ")})` : "";
  return `Counted in code from the answer text: ${f.words} words, ${f.fillers.total} filler words${fillers}, ${f.hedges.total} hedges, ${f.leadInWords} words before the answer starts, ${f.numbers} figures, "I" ${f.self} times and "we" ${f.team} times. A written transcript may leave out um and uh, so a low filler count alone does not prove clean delivery.`;
}

/** Where an answer's text came from, which says how far its filler count can be trusted. */
export type FactsSource = "measured" | "captions" | "imported" | "typed";

export function factsSourceOf(transcriptSource: string | null): FactsSource {
  if (transcriptSource === "whisper" || transcriptSource === "edited") return "measured";
  if (transcriptSource === "captions") return "captions";
  if (transcriptSource === "typed") return "typed";
  return "imported";
}

export const FACTS_SOURCE_LABELS: Record<FactsSource, { short: string; long: string }> = {
  measured: { short: "measured", long: "From your recording: fillers as heard by the speech model" },
  captions: { short: "captions", long: "From browser captions, which leave out um and uh" },
  imported: { short: "as written", long: "From an imported transcript: fillers as written, which may leave out um and uh" },
  typed: { short: "typed", long: "Typed: no spoken delivery to count" },
};

export interface FactsTarget {
  durationSeconds: { min: number; max: number };
  wordsPerMinute: { min: number; max: number };
  maxFillersPerMinute: number;
}

/** Everything the Delivery facts cards show for one answer. */
export interface FactsView {
  facts: DeliveryFacts;
  source: FactsSource;
  /** Seconds, and whether they were measured or estimated from the words. */
  length: { seconds: number; measured: boolean };
  /** Only when measured. */
  wordsPerMinute: number | null;
  /** Only when the length was measured. */
  fillersPerMinute: number | null;
  /** Fillers per minute of the measured or, failing that, estimated length. */
  fillersPerMinuteAny: number;
  longPauses: number | null;
  leadInSeconds: number;
  /** Share of "I" in I + we, or null when neither was said. */
  selfShare: number | null;
  target: FactsTarget | null;
  flags: { fillers: boolean; length: "short" | "long" | null; pace: "slow" | "fast" | null; leadIn: boolean };
}

/** Relevance's 5 anchor asks for the answer within the first 15 seconds. */
export const LEAD_IN_LIMIT_SECONDS = 15;

export function factsView(
  answer: string,
  measured: { transcriptSource: string | null; durationSeconds: number | null; wordsPerMinute: number | null; longPauses: number | null },
  target: FactsTarget | null,
  lists: WordLists = DEFAULT_WORD_LISTS,
): FactsView {
  const facts = deliveryFacts(answer, lists);
  const source = factsSourceOf(measured.transcriptSource);
  const spoken = source === "measured" || source === "captions";
  const measuredSeconds = spoken && measured.durationSeconds && measured.durationSeconds > 0 ? measured.durationSeconds : null;
  const seconds = measuredSeconds ?? estimatedMinutes(facts.words) * 60;
  const wpm = spoken && measured.wordsPerMinute ? measured.wordsPerMinute : null;
  const fpm = measuredSeconds && source === "measured" ? facts.fillers.total / (measuredSeconds / 60) : null;
  const fpmAny = seconds > 0 ? facts.fillers.total / (seconds / 60) : 0;
  const pace = wpm ?? ESTIMATED_WORDS_PER_MINUTE;
  const leadInSeconds = (facts.leadInWords / pace) * 60;
  const pronouns = facts.self + facts.team;
  return {
    facts,
    source,
    length: { seconds, measured: measuredSeconds !== null },
    wordsPerMinute: wpm,
    fillersPerMinute: fpm,
    fillersPerMinuteAny: fpmAny,
    longPauses: source === "measured" ? measured.longPauses : null,
    leadInSeconds,
    selfShare: pronouns ? facts.self / pronouns : null,
    target,
    flags: {
      fillers: target !== null && fpmAny > target.maxFillersPerMinute,
      length: target ? (seconds < target.durationSeconds.min ? "short" : seconds > target.durationSeconds.max ? "long" : null) : null,
      pace: wpm !== null && target ? (wpm < target.wordsPerMinute.min ? "slow" : wpm > target.wordsPerMinute.max ? "fast" : null) : null,
      leadIn: leadInSeconds > LEAD_IN_LIMIT_SECONDS,
    },
  };
}

/** "1:23". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface FactsSummary {
  answers: number;
  /** Over answers with a measured length only; null when there are none. */
  fillersPerMinute: number | null;
  measuredAnswers: number;
  /** Over the other answers, from their estimated length. */
  writtenFillersPerMinute: number | null;
  topFiller: { word: string; share: number } | null;
  fillerShares: { word: string; share: number }[];
  medianLeadInWords: number | null;
  /** "I" share over answers to behavioral questions that said I or we. */
  behavioralSelfShare: number | null;
  withNumberShare: number | null;
  hedgesPerAnswer: number | null;
  withinLengthShare: number | null;
  /** Mean length in seconds, measured where it was, estimated from the words otherwise. */
  averageSeconds: number | null;
  longest: { seconds: number; measured: boolean } | null;
  /** True when every length was measured, so the average needs no "≈". */
  allLengthsMeasured: boolean;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

/** Delivery facts summed over many answers. */
export function summarizeFacts(items: readonly { view: FactsView; category: string }[]): FactsSummary {
  const n = items.length;
  const measured = items.filter((i) => i.view.fillersPerMinute !== null);
  const fillerMinutes = measured.reduce((m, i) => m + i.view.length.seconds / 60, 0);
  const fillerTotal = measured.reduce((m, i) => m + i.view.facts.fillers.total, 0);
  const written = items.filter((i) => i.view.fillersPerMinute === null && i.view.source !== "typed");
  const writtenMinutes = written.reduce((m, i) => m + i.view.length.seconds / 60, 0);
  const writtenTotal = written.reduce((m, i) => m + i.view.facts.fillers.total, 0);
  const byWord = new Map<string, number>();
  for (const i of items) for (const w of i.view.facts.fillers.byWord) byWord.set(w.word, (byWord.get(w.word) ?? 0) + w.count);
  const allFillers = [...byWord.values()].reduce((a, b) => a + b, 0);
  const fillerShares = [...byWord.entries()].map(([word, c]) => ({ word, share: c / allFillers })).sort((a, b) => b.share - a.share);
  const behavioral = items.filter((i) => i.category === "behavioral" && i.view.selfShare !== null);
  const selfAll = behavioral.reduce((a, i) => a + i.view.facts.self, 0);
  const teamAll = behavioral.reduce((a, i) => a + i.view.facts.team, 0);
  const withTarget = items.filter((i) => i.view.target);
  const longest = items.reduce<(typeof items)[number] | null>((best, i) => (!best || i.view.length.seconds > best.view.length.seconds ? i : best), null);
  return {
    answers: n,
    fillersPerMinute: fillerMinutes > 0 ? fillerTotal / fillerMinutes : null,
    measuredAnswers: measured.length,
    writtenFillersPerMinute: writtenMinutes > 0 ? writtenTotal / writtenMinutes : null,
    topFiller: fillerShares[0] ?? null,
    fillerShares,
    medianLeadInWords: median(items.map((i) => i.view.facts.leadInWords)),
    behavioralSelfShare: selfAll + teamAll ? selfAll / (selfAll + teamAll) : null,
    withNumberShare: n ? items.filter((i) => i.view.facts.numbers > 0).length / n : null,
    hedgesPerAnswer: n ? items.reduce((a, i) => a + i.view.facts.hedges.total, 0) / n : null,
    withinLengthShare: withTarget.length ? withTarget.filter((i) => i.view.flags.length === null).length / withTarget.length : null,
    averageSeconds: n ? items.reduce((a, i) => a + i.view.length.seconds, 0) / n : null,
    longest: longest ? { seconds: longest.view.length.seconds, measured: longest.view.length.measured } : null,
    allLengthsMeasured: n > 0 && items.every((i) => i.view.length.measured),
  };
}

/** Quick filters for answer lists. */
export const FACT_FILTERS = {
  fillers: { label: "Fillers over target", test: (v: FactsView) => v.flags.fillers },
  nonumbers: { label: "No numbers", test: (v: FactsView) => v.facts.numbers === 0 },
  leadin: { label: "Lead-in over 15 s", test: (v: FactsView) => v.flags.leadIn },
  hedges: { label: "4+ hedges", test: (v: FactsView) => v.facts.hedges.total >= 4 },
} as const;
export type FactFilter = keyof typeof FACT_FILTERS;
