import type { FactType } from "../db/schema";
import { contentTokens, normalizeText, SIMILAR_THRESHOLD, tokenSimilarity, type MatchLevel } from "./similar";

/*
 * Compares an imported fact with the facts already in the profile, so an
 * import can say "you have this already" instead of doubling it. Facts from
 * different sources are worded differently ("Director of Sales at Halcyon
 * Freight, 2019 to present" vs "Served as Director of Sales at Halcyon Freight
 * from 2019"), so exact matching is not enough. Tests, cheapest first:
 *   1. same text once normalized: "same", the import skips it;
 *   2. key phrases: every phrase the candidate names (title and employer,
 *      school and degree, a skill) appears in an existing fact of the same
 *      type: "similar";
 *   3. word similarity (src/lib/services/similar.ts) against facts of the same
 *      type, or a higher bar against facts of another type, since an extractor
 *      may file the same line as an achievement once and a metric the next
 *      time: "similar".
 * A "similar" fact is still imported, unverified and flagged, so the user
 * decides: keep what they have, take the new wording, or keep both.
 */

export const normalizeFactText = normalizeText;

export interface DedupeFact {
  type: FactType;
  text: string;
}

export interface ExistingFact extends DedupeFact {
  /** Absent for a line accepted earlier in the same import that has no row yet. */
  id?: string;
  verified?: boolean;
}

export interface DedupeCandidate extends DedupeFact {
  /** Phrases that, all found in one existing fact of the same type, make this similar. */
  keys?: readonly string[];
}

export interface FactMatch {
  level: MatchLevel;
  existing: ExistingFact;
  score: number;
}

/** Words every fact of a kind starts with, which say nothing about which fact it is. */
const FACT_STOP = new Set(["skill", "skilled", "language", "certification", "honor", "project", "linkedin", "headline", "present", "since", "served"]);

/** Against a fact of another type the bar is higher: a role and a metric often share an employer's name. */
const CROSS_TYPE_THRESHOLD = 0.8;
/** Facts with key phrases that did not all match need more shared words: two roles at one employer share most of them. */
const KEYED_THRESHOLD = 0.8;

/** True when the normalized phrase occurs in the normalized text on word boundaries. */
function containsPhrase(haystack: string, phrase: string): boolean {
  const p = normalizeText(phrase);
  if (!p) return true;
  return ` ${haystack} `.includes(` ${p} `);
}

interface Indexed {
  fact: ExistingFact;
  norm: string;
  tokens: Set<string>;
}

export class FactMatcher {
  private readonly all: Indexed[] = [];

  constructor(existing: readonly ExistingFact[]) {
    for (const f of existing) this.add(f);
  }

  add(f: ExistingFact): void {
    this.all.push({ fact: f, norm: normalizeText(f.text), tokens: contentTokens(f.text, FACT_STOP) });
  }

  /** The existing facts this one repeats or resembles, closest first. */
  matches(c: DedupeCandidate, limit = 3): FactMatch[] {
    const out: FactMatch[] = [];
    for (const e of this.all) {
      const m = this.compare(c, e);
      if (m) out.push(m);
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** One candidate against one indexed fact. */
  private compare(c: DedupeCandidate, e: Indexed): FactMatch | null {
    if (e.norm === normalizeText(c.text)) return { level: "same", existing: e.fact, score: 1 };
    const keys = (c.keys ?? []).filter((k) => normalizeText(k).length > 0);
    if (keys.length && e.fact.type === c.type && keys.every((k) => containsPhrase(e.norm, k))) return { level: "similar", existing: e.fact, score: 0.9 };
    const score = tokenSimilarity(contentTokens(c.text, FACT_STOP), e.tokens);
    const bar = e.fact.type !== c.type ? CROSS_TYPE_THRESHOLD : keys.length ? KEYED_THRESHOLD : SIMILAR_THRESHOLD;
    return score >= bar ? { level: "similar", existing: e.fact, score } : null;
  }

  /** The closest existing fact, or null when nothing is close. */
  match(c: DedupeCandidate): FactMatch | null {
    const norm = normalizeText(c.text);
    const same = this.all.find((e) => e.norm === norm);
    if (same) return { level: "same", existing: same.fact, score: 1 };

    const keys = (c.keys ?? []).filter((k) => normalizeText(k).length > 0);
    if (keys.length) {
      const keyed = this.all.find((e) => e.fact.type === c.type && keys.every((k) => containsPhrase(e.norm, k)));
      if (keyed) return { level: "similar", existing: keyed.fact, score: 0.9 };
    }

    const tokens = contentTokens(c.text, FACT_STOP);
    let best: FactMatch | null = null;
    for (const e of this.all) {
      const score = tokenSimilarity(tokens, e.tokens);
      const bar = e.fact.type !== c.type ? CROSS_TYPE_THRESHOLD : keys.length ? KEYED_THRESHOLD : SIMILAR_THRESHOLD;
      if (score >= bar && (!best || score > best.score)) best = { level: "similar", existing: e.fact, score };
    }
    return best;
  }

  /** True when the candidate is the same as, or similar to, a fact already indexed. */
  isDuplicate(c: DedupeCandidate): boolean {
    return this.match(c) !== null;
  }
}
