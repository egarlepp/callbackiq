/*
 * Near-duplicate detection for questions. Interviewers word the same question
 * differently ("Why us?" vs "What draws you to this company?"), so the review
 * screen suggests merges. Lexical similarity is enough to suggest; the user
 * always confirms, so a missed or wrong match costs one click, not data.
 */

const STOPWORDS = new Set(
  (
    "a an and are as at be but by can could did do does for from had has have how i if in into is it its me my " +
    "of on or our so that the their them then there these they this to us was we were what when where which " +
    "who why will with would you your about tell walk through give example time go going went"
  ).split(" "),
);

/** Lowercase content words with a light suffix strip, so "hiring" matches "hire". */
export function contentTokens(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map((w) =>
      w
        .replace(/ies$/, "y")
        .replace(/(ing|ed|es|s)$/, "")
        .replace(/e$/, ""),
    )
    .filter((w) => w.length > 1);
  return new Set(words);
}

/** Dice coefficient over content tokens: 1 for the same words, 0 for none shared. */
export function similarity(a: string, b: string): number {
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return (2 * shared) / (ta.size + tb.size);
}

export interface DuplicateCandidate {
  id: string;
  text: string;
}

export interface DuplicateMatch extends DuplicateCandidate {
  score: number;
}

export const DUPLICATE_THRESHOLD = 0.6;

/** The most similar existing question at or above the threshold, or null. */
export function findDuplicate(
  text: string,
  candidates: readonly DuplicateCandidate[],
  threshold = DUPLICATE_THRESHOLD,
): DuplicateMatch | null {
  let best: DuplicateMatch | null = null;
  for (const c of candidates) {
    const score = similarity(text, c.text);
    if (score >= threshold && (!best || score > best.score)) best = { ...c, score };
  }
  return best;
}

/**
 * Existing questions worded like this one, best first, at or above the
 * threshold: the choices a review screen offers for filing a question under
 * one the bank already has.
 */
export function findSimilar(
  text: string,
  candidates: readonly DuplicateCandidate[],
  opts: { threshold?: number; limit?: number } = {},
): DuplicateMatch[] {
  const threshold = opts.threshold ?? DUPLICATE_THRESHOLD;
  return candidates
    .map((c) => ({ id: c.id, text: c.text, score: similarity(text, c.text) }))
    .filter((m) => m.score >= threshold)
    .sort((a, b) => b.score - a.score)
    // A question can be listed under several wordings; keep its closest one.
    .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i)
    .slice(0, opts.limit ?? 3);
}
