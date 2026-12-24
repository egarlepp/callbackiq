import type { JobOutcome, JobStage, RoundResult } from "../db/schema";

/*
 * What the interviews you passed had in common, worked out with plain counting.
 * Two questions, both answered without a model: did an interview lead to the
 * next step, and does a number tend to sit higher or lower in the ones that
 * did. A handful of interviews can line up by luck, so every comparison also
 * says how often luck alone would split them this cleanly.
 */

// ── Passed or not ───────────────────────────────────────────────────────────

/** "waiting" is not counted: nothing says yet how it went. */
export type InterviewResult = "passed" | "not_passed" | "waiting" | "skip";

export interface ReadRound {
  id: string;
  name: string;
  /** YYYY-MM-DD. */
  date: string;
  /** It is over, and not on hold. */
  held: boolean;
  /** It is on hold, so it says nothing about the ones before it. */
  paused: boolean;
  /** Set by the user; wins over the reading. */
  result: RoundResult | null;
}

export interface RoundReading {
  result: InterviewResult;
  /** One sentence on what it was read from. */
  why: string;
  /** What it reads as without the user's own choice. */
  auto: Exclude<InterviewResult, "skip">;
  /** The user's own choice, when there is one. */
  set: RoundResult | null;
}

const OFFER_OUTCOMES: ReadonlySet<JobOutcome> = new Set(["accepted", "declined"]);

/**
 * How each held interview of one job went. A later interview, or an offer,
 * means it was passed; the last day of interviews on a job that turned you down
 * was not. Interviews on the same day are one step, so none of them proves
 * another was passed.
 */
export function readRounds(job: { stage: JobStage; outcome: JobOutcome | null }, rounds: readonly ReadRound[]): Map<string, RoundReading> {
  const offer = job.stage === "offer" || (job.outcome !== null && OFFER_OUTCOMES.has(job.outcome));
  const rejected = job.outcome === "rejected";
  // On a job that said no, an interview that never took place was called off, not reached.
  const reached = rounds.filter((r) => !r.paused && (r.held || !rejected)).sort((a, b) => a.date.localeCompare(b.date));
  const out = new Map<string, RoundReading>();
  for (const r of rounds) {
    if (!r.held) continue;
    const next = reached.find((x) => x.date > r.date);
    const [auto, why]: [RoundReading["auto"], string] = next
      ? ["passed", `${next.name} came after it`]
      : offer
        ? ["passed", "The job reached an offer"]
        : rejected
          ? ["not_passed", "The last step before a no"]
          : ["waiting", job.outcome === "withdrawn" ? "You withdrew after it" : "Nothing after it yet"];
    out.set(r.id, r.result ? { result: r.result, why: "Set by you", auto, set: r.result } : { result: auto, why, auto, set: null });
  }
  return out;
}

// ── Comparing two groups ────────────────────────────────────────────────────

/** Fewer interviews than this on either side and nothing is said about a difference. */
export const MIN_PER_SIDE = 3;
/** Luck alone would split the interviews this cleanly at most this often. */
export const WORTH_A_LOOK = 0.05;
export const EARLY_SIGN = 0.2;

export const VERDICTS = ["look", "early", "same", "thin"] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface Comparison {
  passed: number;
  notPassed: number;
  /** Averages; null with no interview on that side. */
  passedAverage: number | null;
  notPassedAverage: number | null;
  /** The middle value over both groups: where the counts below split. */
  middle: number | null;
  /** Interviews above the middle. */
  passedAbove: number;
  notPassedAbove: number;
  verdict: Verdict;
  /** How often luck alone would split them at least this cleanly, 0 to 1. Null when there are too few. */
  luck: number | null;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

/**
 * The share of all ways to deal these values into two groups of these sizes
 * that separate them at least as far as they are separated now, in either
 * direction (an exact two-sided rank-sum test, ties sharing a rank). Counted
 * in full rather than approximated, since the groups are small.
 */
export function chanceOfSplit(a: readonly number[], b: readonly number[]): number {
  const all = [...a, ...b];
  // Ranks doubled, so a rank shared by a tie stays a whole number.
  const rank = (v: number) => 2 * all.filter((x) => x < v).length + all.filter((x) => x === v).length + 1;
  const ranks = all.map(rank);
  const total = ranks.reduce((n, r) => n + r, 0);
  // ways[k].get(s): how many ways to pick k values whose ranks add up to s.
  const ways = Array.from({ length: a.length + 1 }, () => new Map<number, number>());
  ways[0]?.set(0, 1);
  for (const r of ranks) {
    for (let k = a.length; k >= 1; k -= 1) {
      for (const [s, n] of ways[k - 1] ?? []) ways[k]?.set(s + r, (ways[k]?.get(s + r) ?? 0) + n);
    }
  }
  const expected = (total * a.length) / all.length;
  const seen = Math.abs(ranks.slice(0, a.length).reduce((n, r) => n + r, 0) - expected);
  let atLeast = 0;
  let count = 0;
  for (const [s, n] of ways[a.length] ?? []) {
    count += n;
    if (Math.abs(s - expected) >= seen - 1e-9) atLeast += n;
  }
  return count ? atLeast / count : 1;
}

export function compare(passed: readonly number[], notPassed: readonly number[]): Comparison {
  const middle = median([...passed, ...notPassed]);
  const above = (xs: readonly number[]) => (middle === null ? 0 : xs.filter((x) => x > middle).length);
  const thin = passed.length < MIN_PER_SIDE || notPassed.length < MIN_PER_SIDE;
  const luck = thin ? null : chanceOfSplit(passed, notPassed);
  return {
    passed: passed.length,
    notPassed: notPassed.length,
    passedAverage: mean(passed),
    notPassedAverage: mean(notPassed),
    middle,
    passedAbove: above(passed),
    notPassedAbove: above(notPassed),
    verdict: luck === null ? "thin" : luck <= WORTH_A_LOOK ? "look" : luck <= EARLY_SIGN ? "early" : "same",
    luck,
  };
}

/** Of `n` comparisons, how many would reach at least an early sign by luck alone. */
export const signsByLuck = (n: number): number => Math.round(n * EARLY_SIGN);

/** One sentence on how much luck could explain, such as "Luck alone would split them this cleanly about 1 time in 10." */
export function luckLine(luck: number): string {
  const often = luck < 0.01 ? "less than 1 time in 100" : luck > 0.4 ? "about as often as not" : `about 1 time in ${Math.round(1 / luck)}`;
  return `Luck alone would split them this cleanly ${often}.`;
}
