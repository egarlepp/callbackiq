/*
 * Local text similarity for imports: "is this incoming item already in the
 * app, worded differently?". Runs on this computer only; nothing is sent to
 * Claude. It is lexical, so it catches rewordings that share most of their
 * words ("Grew ARR 40% in 2022" vs "In 2022, grew ARR by 40%") and misses true
 * paraphrases with no words in common. Imports only use it to point things out:
 * the user decides what happens to each match, so a wrong match costs a click.
 */

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its " +
    "me my of on or our over she so than that the their them then there these they this those to up us was we were what " +
    "when where which who whom why will with would you your about also while"
  ).split(" "),
);

/** Lowercase, accents and punctuation stripped, "&" read as "and". */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

/** Light suffix strip, so "hiring", "hired" and "hires" meet at "hir". */
function stem(w: string): string {
  if (/^\d/.test(w)) return w;
  return w
    .replace(/ies$/, "y")
    .replace(/(ing|ed|es|s)$/, "")
    .replace(/e$/, "");
}

/** Content words of a text, stemmed. `extraStop` drops words that every item of a kind starts with (such as "skill"). */
export function contentTokens(text: string, extraStop?: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const raw of normalizeText(text).split(" ")) {
    if (raw.length < 2 && !/^\d$/.test(raw)) continue;
    if (STOPWORDS.has(raw) || extraStop?.has(raw)) continue;
    const w = stem(raw);
    if (w.length > 1 || /^\d$/.test(w)) out.add(w);
  }
  return out;
}

/** Below this many content words in the shorter text, containment is not trusted. */
const MIN_CONTAINED_WORDS = 3;
/** A short text found whole inside a longer one counts as this similar. */
const CONTAINED_SCORE = 0.85;

/**
 * 0 (no content words shared) to 1 (same content words). The Dice
 * coefficient, raised when the shorter text's words all appear in the longer
 * one, so "Grew ARR 40%" matches a longer fact that says the same and more.
 */
export function tokenSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) if (large.has(t)) shared += 1;
  const dice = (2 * shared) / (a.size + b.size);
  const contained = small.size >= MIN_CONTAINED_WORDS ? (shared / small.size) * CONTAINED_SCORE : 0;
  return Math.max(dice, contained);
}

export function textSimilarity(a: string, b: string, extraStop?: ReadonlySet<string>): number {
  return tokenSimilarity(contentTokens(a, extraStop), contentTokens(b, extraStop));
}

/** At or above this, two items are shown as similar. Tuned on the synthetic fixtures; see tests/similar.test.ts. */
export const SIMILAR_THRESHOLD = 0.6;

export type MatchLevel = "same" | "similar";

export interface Ranked<T> {
  item: T;
  score: number;
  /** "same": identical once case, accents and punctuation are ignored. */
  level: MatchLevel;
}

/**
 * The existing items most like `text`, best first, at or above the threshold.
 * Identical wording always ranks first with a score of 1.
 */
export function rankSimilar<T>(
  text: string,
  items: readonly T[],
  textOf: (item: T) => string,
  opts: { threshold?: number; limit?: number; extraStop?: ReadonlySet<string> } = {},
): Ranked<T>[] {
  const threshold = opts.threshold ?? SIMILAR_THRESHOLD;
  const norm = normalizeText(text);
  const tokens = contentTokens(text, opts.extraStop);
  const out: Ranked<T>[] = [];
  for (const item of items) {
    const other = textOf(item);
    if (normalizeText(other) === norm && norm) {
      out.push({ item, score: 1, level: "same" });
      continue;
    }
    const score = tokenSimilarity(tokens, contentTokens(other, opts.extraStop));
    if (score >= threshold) out.push({ item, score, level: "similar" });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, opts.limit ?? out.length);
}

/** "92% alike", for labels next to a match. */
export function similarityLabel(score: number): string {
  return score >= 1 ? "same wording" : `${Math.round(score * 100)}% alike`;
}
