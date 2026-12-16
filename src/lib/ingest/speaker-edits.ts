/*
 * Editing a labeled transcript by hand. A transcript's parts each point at a
 * speaker; these edits change who a part points at, what a speaker is called,
 * or (when the user fixes a word the transcription got wrong) a part's text.
 * Pure, so the editor on the source page and the tests share it.
 */

export interface SpeakerState {
  speakers: { id: string; name: string }[];
  /** The speaker of each part, in order. */
  assign: string[];
  /** The words of each part, in order, as the user has edited them. */
  texts: string[];
  /** When each part starts, in ms, when the times are known. Follows its part when one is removed. */
  times?: number[];
  /** Which section of the call each part is in, when the call has been split. Follows its part like times. */
  sections?: number[];
  /** Parts the recording marked to check, as labeled. Follows its part like times; naming the part yourself takes the mark off. */
  reviews?: (ReviewMark | null)[];
}

/** Why the recording marked a part to check. */
export type ReviewMark = "unclear" | "disagree" | "voice";

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

function nextId(speakers: readonly { id: string }[]): string {
  const top = speakers.reduce(
    (n, s) => Math.max(n, Number(s.id.slice(1)) || 0),
    0,
  );
  return `s${top + 1}`;
}

/** Drops speakers no part points at. */
function prune(state: SpeakerState): SpeakerState {
  const used = new Set(state.assign);
  return {
    ...state,
    speakers: state.speakers.filter((s) => used.has(s.id)),
  };
}

/**
 * Gives a speaker a name across every part they said. When another speaker
 * already has that name, the two become one person.
 */
export function nameEverywhere(
  state: SpeakerState,
  speakerId: string,
  name: string,
): SpeakerState {
  const clean = name.trim();
  if (!clean) return state;
  const other = state.speakers.find(
    (s) => s.id !== speakerId && same(s.name, clean),
  );
  if (other)
    return prune({
      ...state,
      assign: state.assign.map((id) => (id === speakerId ? other.id : id)),
    });
  return {
    ...state,
    speakers: state.speakers.map((s) =>
      s.id === speakerId ? { ...s, name: clean } : s,
    ),
  };
}

/**
 * Puts one part under a named speaker: an existing one with that name, or a
 * new speaker when nobody has it yet.
 */
export function nameOnePart(
  state: SpeakerState,
  index: number,
  name: string,
): SpeakerState {
  const clean = name.trim();
  if (!clean || index < 0 || index >= state.assign.length) return state;
  let speakers = state.speakers;
  let target = speakers.find((s) => same(s.name, clean));
  if (!target) {
    target = { id: nextId(speakers), name: clean };
    speakers = [...speakers, target];
  }
  const id = target.id;
  return prune({
    ...state,
    speakers,
    assign: state.assign.map((a, i) => (i === index ? id : a)),
    ...(state.reviews ? { reviews: state.reviews.map((r, i) => (i === index ? null : r)) } : {}),
  });
}

/** Takes the check mark off a part, keeping its speaker: the user listened and it was right. */
export function confirmPart(state: SpeakerState, index: number): SpeakerState {
  if (!state.reviews?.[index]) return state;
  return { ...state, reviews: state.reviews.map((r, i) => (i === index ? null : r)) };
}

/** How many parts are still marked to check. */
export function reviewCount(state: SpeakerState): number {
  return state.reviews?.filter(Boolean).length ?? 0;
}

/**
 * Cuts one part in two before its word number `at` (1 to the word count
 * less one), so each half can be given its own speaker. Both halves keep the
 * part's speaker, time, section and check mark; the times are put right
 * from the recording when the speakers are saved.
 */
export function splitPart(state: SpeakerState, index: number, at: number): SpeakerState {
  const words = state.texts[index]?.split(/\s+/).filter(Boolean) ?? [];
  if (index < 0 || index >= state.assign.length || at < 1 || at >= words.length) return state;
  const twice = <T,>(xs: readonly T[] | undefined) => (xs ? xs.flatMap((x, i) => (i === index ? [x, x] : [x])) : undefined);
  const texts = state.texts.flatMap((t, i) => (i === index ? [words.slice(0, at).join(" "), words.slice(at).join(" ")] : [t]));
  const times = twice(state.times);
  const sections = twice(state.sections);
  const reviews = twice(state.reviews);
  return {
    ...state,
    assign: twice(state.assign) ?? state.assign,
    texts,
    ...(times ? { times } : {}),
    ...(sections ? { sections } : {}),
    ...(reviews ? { reviews } : {}),
  };
}

/** How many parts each speaker said. */
export function partCounts(state: SpeakerState): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of state.assign) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

/** A part's words on one line: runs of spaces, tabs and line breaks become one space. */
export function tidyPartText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Removes one part. The last part left can't be removed. */
export function deletePart(state: SpeakerState, index: number): SpeakerState {
  if (index < 0 || index >= state.assign.length || state.assign.length <= 1)
    return state;
  return prune({
    speakers: state.speakers,
    assign: state.assign.filter((_, i) => i !== index),
    texts: state.texts.filter((_, i) => i !== index),
    ...(state.times ? { times: state.times.filter((_, i) => i !== index) } : {}),
    ...(state.sections ? { sections: state.sections.filter((_, i) => i !== index) } : {}),
    ...(state.reviews ? { reviews: state.reviews.filter((_, i) => i !== index) } : {}),
  });
}

/** Replaces one part's words. Emptying a part removes it. */
export function editPartText(
  state: SpeakerState,
  index: number,
  text: string,
): SpeakerState {
  if (index < 0 || index >= state.texts.length) return state;
  const clean = tidyPartText(text);
  if (!clean) return deletePart(state, index);
  if (clean === state.texts[index]) return state;
  return {
    ...state,
    texts: state.texts.map((t, i) => (i === index ? clean : t)),
  };
}

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

/** A pattern for the text to find, taken literally. Null when there is nothing to find. */
export function findPattern(find: string, opts: FindOptions): RegExp | null {
  if (!find.trim()) return null;
  const literal = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = opts.wholeWord
    ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`
    : literal;
  return new RegExp(body, opts.matchCase ? "gu" : "giu");
}

/** How often the pattern occurs, and in how many parts. Only the given parts when a list is passed. */
export function countMatches(
  texts: readonly string[],
  pattern: RegExp | null,
  only?: ReadonlySet<number>,
): { matches: number; parts: number } {
  let matches = 0;
  let parts = 0;
  if (!pattern) return { matches, parts };
  texts.forEach((t, i) => {
    if (only && !only.has(i)) return;
    const n = t.match(pattern)?.length ?? 0;
    matches += n;
    if (n) parts += 1;
  });
  return { matches, parts };
}

/**
 * Replaces every match with the given text, taken literally (a "$" is just a
 * dollar sign). Only the given parts when a list is passed. A part left empty
 * is removed.
 */
export function replaceAll(
  state: SpeakerState,
  pattern: RegExp | null,
  replacement: string,
  only?: ReadonlySet<number>,
): { state: SpeakerState; count: number } {
  if (!pattern) return { state, count: 0 };
  let count = 0;
  const texts = state.texts.map((t, i) => {
    if (only && !only.has(i)) return t;
    return t.replace(pattern, () => {
      count += 1;
      return replacement;
    });
  });
  if (!count) return { state, count };
  let next: SpeakerState = { ...state, texts: texts.map(tidyPartText) };
  for (let i = next.texts.length - 1; i >= 0; i -= 1)
    if (!next.texts[i] && next.texts.length > 1) next = deletePart(next, i);
  return { state: next, count };
}

/** Cuts text into plain runs and matched runs, for highlighting. */
export function highlightRuns(
  text: string,
  pattern: RegExp | null,
): { text: string; match: boolean }[] {
  if (!pattern) return [{ text, match: false }];
  const runs: { text: string; match: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (!m[0]) continue;
    if (at > last) runs.push({ text: text.slice(last, at), match: false });
    runs.push({ text: m[0], match: true });
    last = at + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), match: false });
  return runs.length ? runs : [{ text, match: false }];
}

/**
 * A short fingerprint of the parts as loaded. The editor sends it with a save
 * so the server can refuse changes made to a transcript that Claude relabeled
 * or someone edited in another tab since the page was opened.
 */
export function partsFingerprint(
  parts: readonly { speaker: string; text: string }[],
): string {
  let h = 0x811c9dc5;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  for (const p of parts) {
    feed(p.speaker);
    feed("\u0000");
    feed(p.text);
    feed("\u0001");
  }
  return `${parts.length}-${h.toString(16)}`;
}
