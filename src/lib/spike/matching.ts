/*
 * Matching for the Phase 0 extraction check: does the extractor find the
 * questions a person listed by hand? Uses word overlap rather than exact text,
 * because the extractor rewrites questions into clean form.
 */

const STOPWORDS = new Set(
  "a an the and or of to in on for with at by from about as is are was were be been do does did you your me my i we our us it that this what how why when which who would could can tell".split(
    " ",
  ),
);

export function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOPWORDS.has(w)),
  );
}

/** Share of the expected question's content words that appear in the candidate (0 to 1). */
export function coverage(expected: string, candidate: string): number {
  const want = contentWords(expected);
  if (want.size === 0) return 0;
  const have = contentWords(candidate);
  let hit = 0;
  for (const w of want) if (have.has(w)) hit += 1;
  return hit / want.size;
}

export interface RecallReport {
  recall: number;
  matched: { expected: string; extracted: string; score: number }[];
  missed: string[];
  /** Extracted questions that matched nothing on the list: possible false positives. */
  extra: string[];
}

/**
 * Greedy one-to-one matching of expected questions to extracted ones. A pair
 * counts as a match at or above `threshold` coverage.
 */
export function measureRecall(expected: readonly string[], extracted: readonly string[], threshold = 0.5): RecallReport {
  if (!(threshold > 0 && threshold <= 1)) throw new RangeError("threshold must be in (0, 1]");
  const pairs: { e: number; x: number; score: number }[] = [];
  expected.forEach((e, ei) => extracted.forEach((x, xi) => pairs.push({ e: ei, x: xi, score: coverage(e, x) })));
  pairs.sort((a, b) => b.score - a.score);

  const usedE = new Set<number>();
  const usedX = new Set<number>();
  const matched: RecallReport["matched"] = [];
  for (const p of pairs) {
    if (p.score < threshold) break;
    if (usedE.has(p.e) || usedX.has(p.x)) continue;
    usedE.add(p.e);
    usedX.add(p.x);
    matched.push({ expected: expected[p.e] ?? "", extracted: extracted[p.x] ?? "", score: p.score });
  }
  return {
    recall: expected.length === 0 ? 1 : matched.length / expected.length,
    matched,
    missed: expected.filter((_, i) => !usedE.has(i)),
    extra: extracted.filter((_, i) => !usedX.has(i)),
  };
}
