/*
 * The words a speech engine keeps getting wrong, and what they should be:
 * "Varnu" for "Varnoo", "Kestrel Moor" for "Kestrelmoor". The user teaches the list
 * by fixing a transcript (a find and replace, or editing a part's words);
 * each change of a few words becomes a heard → correct pair. Imports then
 * put the correct words in. Pure, so the tests and the services share it.
 *
 * Matching ignores case and punctuation on the heard side (one-word fixes
 * learned from a capitalised word match capitalised words only); the replacement
 * is used exactly as the user typed it, keeping the punctuation that
 * followed the heard words ("Varnu," becomes "Varnoo,").
 */

export interface WordFix {
  /** The heard words, normalised (see normalizePhrase). */
  heard: string;
  /** What to put instead, as the user typed it. */
  replacement: string;
  /**
   * Only where the heard word starts with a capital. A one-word fix is
   * usually a name the engine misheard as another name ("Walker" for
   * "Falker"); matching only capitalised words leaves the ordinary word
   * ("a worker") alone.
   */
  capitalized?: boolean;
}

export interface AppliedFix extends WordFix {
  /** How many times it was put in. */
  count: number;
}

/** A change this long or shorter (in words, on either side) is a word fix; longer is the user rewriting. */
export const MAX_HEARD_WORDS = 3;
export const MAX_REPLACEMENT_WORDS = 4;

const tokensOf = (s: string) => s.split(/\s+/).filter(Boolean);
const startsUpper = (t: string) => /^[^\p{L}]*\p{Lu}/u.test(t);
const normToken = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}%&+'@]+/gu, "").replace(/^'+|'+$/g, "");

/** Lower case, punctuation off each word, single spaces: how heard words are stored and matched. */
export function normalizePhrase(text: string): string {
  return tokensOf(text).map(normToken).filter(Boolean).join(" ");
}

/** A replacement as the user typed it, with surrounding punctuation and extra spaces taken off. */
export function tidyReplacement(text: string): string {
  return tokensOf(text)
    .join(" ")
    .replace(/^[^\p{L}\p{N}]+|[.,;:!?"'”’)\]]+$/gu, "")
    .trim();
}

/** True when a pair is worth keeping: both sides have words, they differ by more than case and punctuation, and neither is long. */
export function isUsefulFix(heard: string, replacement: string): boolean {
  const h = normalizePhrase(heard);
  const r = tidyReplacement(replacement);
  if (!h || !r || !/\p{L}/u.test(r)) return false;
  if (h === normalizePhrase(r)) return false;
  return h.split(" ").length <= MAX_HEARD_WORDS && tokensOf(r).length <= MAX_REPLACEMENT_WORDS;
}

/**
 * Puts the replacements in a list of words (plain strings, or timed words).
 * `build` makes a new item from a replacement word and the original items it
 * stands for, so timed words keep the times of the words they replace. Longer
 * heard phrases win over shorter ones that start at the same word.
 */
export function fixWords<T>(
  items: readonly T[],
  wordOf: (item: T) => string,
  build: (word: string, span: readonly T[]) => T,
  fixes: readonly WordFix[],
): { items: T[]; applied: AppliedFix[] } {
  const usable = fixes
    .map((f) => ({ ...f, tokens: f.heard.split(" ").filter(Boolean), words: tokensOf(f.replacement) }))
    .filter((f) => f.tokens.length > 0 && f.words.length > 0)
    .sort((a, b) => b.tokens.length - a.tokens.length);
  if (!usable.length) return { items: [...items], applied: [] };
  const norms = items.map((it) => normToken(wordOf(it)));
  const counts = new Map<string, AppliedFix>();
  const out: T[] = [];
  let i = 0;
  while (i < items.length) {
    const hit = usable.find(
      (f) => f.tokens.every((t, k) => norms[i + k] === t) && (!f.capitalized || startsUpper(wordOf(items[i] as T))),
    );
    if (!hit) {
      const item = items[i];
      if (item !== undefined) out.push(item);
      i += 1;
      continue;
    }
    const span = items.slice(i, i + hit.tokens.length);
    const last = wordOf(span[span.length - 1] as T);
    const trailing = /[.,;:!?"'”’)\]]+$/.exec(last)?.[0] ?? "";
    const words = hit.words.map((w, k) => (k === hit.words.length - 1 && !/[.,;:!?]$/.test(w) ? `${w}${trailing}` : w));
    if (span.map(wordOf).join(" ") === words.join(" ")) {
      // Already right (the heard words are the correct ones, as typed): leave them as they are.
      out.push(...span);
    } else {
      for (const w of words) out.push(build(w, span));
      const key = `${hit.heard}\u0000${hit.replacement}`;
      const prev = counts.get(key);
      counts.set(key, { heard: hit.heard, replacement: hit.replacement, count: (prev?.count ?? 0) + 1 });
    }
    i += hit.tokens.length;
  }
  return { items: out, applied: [...counts.values()] };
}

/** Puts the replacements in plain text, keeping its paragraph breaks. */
export function fixText(text: string, fixes: readonly WordFix[]): { text: string; applied: AppliedFix[] } {
  const all: AppliedFix[] = [];
  const paragraphs = text.split(/\n\s*\n/).map((p) => {
    const { items, applied } = fixWords(tokensOf(p), (w) => w, (w) => w, fixes);
    all.push(...applied);
    return items.join(" ");
  });
  return { text: paragraphs.join("\n\n"), applied: mergeApplied(all) };
}

/** Adds up the counts of the same fix. */
export function mergeApplied(list: readonly AppliedFix[]): AppliedFix[] {
  const by = new Map<string, AppliedFix>();
  for (const a of list) {
    const key = `${a.heard}\u0000${a.replacement}`;
    const prev = by.get(key);
    by.set(key, { ...a, count: (prev?.count ?? 0) + a.count });
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}

/**
 * The word fixes in an edit: where a few words of `before` became a few
 * different words in `after`. Words are lined up ignoring case and
 * punctuation (longest common run), and each changed stretch of up to 3
 * words, replaced by up to 4, is a fix. Pure insertions, deletions and longer
 * rewrites are not fixes, and neither is one lower-case word changed into
 * another: that is correcting ordinary speech ("there" for "their"), not a
 * misheard name, and it would be wrong in most other places.
 */
export function learnFixes(before: string, after: string): WordFix[] {
  const a = tokensOf(before);
  const b = tokensOf(after);
  if (!a.length || !b.length || a.length * b.length > 4_000_000) return [];
  const na = a.map(normToken);
  const nb = b.map(normToken);
  // Longest common subsequence table, filled from the end.
  const w = b.length + 1;
  const dp = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      dp[i * w + j] = na[i] === nb[j] ? (dp[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(dp[(i + 1) * w + j] ?? 0, dp[i * w + j + 1] ?? 0);
  const out = new Map<string, WordFix>();
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && na[i] === nb[j]) {
      i += 1;
      j += 1;
      continue;
    }
    const si = i;
    const sj = j;
    // Walk the changed stretch until the next matched word.
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && na[i] === nb[j]) break;
      if (j >= b.length || (i < a.length && (dp[(i + 1) * w + j] ?? 0) >= (dp[i * w + j + 1] ?? 0))) i += 1;
      else j += 1;
    }
    const heard = a.slice(si, i).join(" ");
    const replacement = tidyReplacement(b.slice(sj, j).join(" "));
    const oneWord = i - si === 1;
    if (i > si && j > sj && isUsefulFix(heard, replacement) && (!oneWord || startsUpper(heard))) {
      const fix: WordFix = { heard: normalizePhrase(heard), replacement, ...(oneWord ? { capitalized: true } : {}) };
      out.set(`${fix.heard}\u0000${fix.replacement}`, fix);
    }
  }
  return [...out.values()];
}
