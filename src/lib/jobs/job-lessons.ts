import type { LessonCallResult, LessonFinding } from "../db/schema";

/*
 * The job page's Lessons tab, as plain functions: how a lesson went in each
 * of a job's rounds, which lessons to focus on before the next round, and the
 * "do better" points of a debrief split into single points. No database here,
 * so every rule can be tested on its own. Nothing here calls Claude: the focus
 * lessons are picked in code from checks that already ran.
 */

/** How one lesson went in one round. */
export type LessonCell =
  /** Kept every time it came up. */
  | "kept"
  /** Kept some of the times it came up. */
  | "partial"
  /** Missed every time it came up. */
  | "missed"
  /** Checked, and it never came up. */
  | "none"
  /** Done, but the call was not checked against it (no check, or the lesson was not scored then). */
  | "unchecked"
  /** The round is still ahead. */
  | "upcoming"
  /** A reminder lesson: never scored. */
  | "reminder";

export function cellFor(result: Pick<LessonCallResult, "applicable" | "kept"> | undefined, opts: { upcoming: boolean; reminder: boolean }): LessonCell {
  if (opts.reminder) return "reminder";
  if (opts.upcoming) return "upcoming";
  if (!result) return "unchecked";
  if (result.applicable === 0) return "none";
  if (result.kept >= result.applicable) return "kept";
  return result.kept === 0 ? "missed" : "partial";
}

/** A miss with the round it happened in, newest round last in the input. */
export interface RoundMiss {
  roundName: string;
  /** Where the round sits in the job, for "latest". Higher is later. */
  order: number;
  rate: number;
  finding: LessonFinding | null;
}

export interface FocusCandidate {
  lessonId: string;
  /** Rounds of this job the lesson came up in, with how it went. */
  rounds: readonly RoundMiss[];
  /** The lesson was added from one of this job's debriefs. */
  fromDebrief: boolean;
}

export interface FocusPick {
  lessonId: string;
  /** Rounds it was missed in (rate below 1), in round order. */
  missedIn: string[];
  fromDebrief: boolean;
  /** The newest miss to show as what happened; null when it was never missed (a lesson from a debrief). */
  evidence: { roundName: string; finding: LessonFinding | null } | null;
}

export const FOCUS_LIMIT = 3;

/**
 * The lessons to focus on before the next round, most pressing first: missed
 * in more of this job's rounds, then missed in the latest checked round, then
 * kept least on average. A lesson learned from this job's own debriefs is
 * offered too until it has been kept in a checked call. Lessons with no miss
 * and no debrief origin are never picked: there is nothing to fix.
 */
export function pickFocus(candidates: readonly FocusCandidate[], limit = FOCUS_LIMIT): FocusPick[] {
  const latest = Math.max(-1, ...candidates.flatMap((c) => c.rounds.map((r) => r.order)));
  const scored = candidates.flatMap((c) => {
    const misses = c.rounds.filter((r) => r.rate < 1).sort((a, b) => a.order - b.order);
    const keptSince = c.rounds.some((r) => r.rate === 1);
    if (!misses.length && !(c.fromDebrief && !keptSince)) return [];
    const avg = c.rounds.length ? c.rounds.reduce((n, r) => n + r.rate, 0) / c.rounds.length : 1;
    const inLatest = misses.some((m) => m.order === latest);
    const score = misses.length * 100 + (inLatest ? 50 : 0) + Math.round((1 - avg) * 40) + (c.fromDebrief ? 10 : 0);
    const last = misses.at(-1);
    return [
      {
        score,
        pick: {
          lessonId: c.lessonId,
          missedIn: misses.map((m) => m.roundName),
          fromDebrief: c.fromDebrief,
          evidence: last ? { roundName: last.roundName, finding: last.finding } : null,
        } satisfies FocusPick,
      },
    ];
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.pick);
}

const BULLET = /^\s*(?:[-*•–]|\d+[.)])\s+/;

/**
 * A debrief's "do better" text as single points: one per bullet or line, with
 * the bullet taken off. A paragraph with no line breaks stays one point.
 * Duplicates (same words, any case) are dropped.
 */
export function debriefPoints(text: string | null | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const point = raw.replace(BULLET, "").trim();
    if (point.length < 3) continue;
    const key = pointKey(point);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(point.slice(0, 300));
  }
  return out;
}

/** The point's words in lower case without punctuation: how a decision is matched to a point. */
export function pointKey(point: string): string {
  return point
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** The average of the rates given, 0 to 100, or null when there are none. */
export function meanPercent(rates: readonly number[]): number | null {
  return rates.length ? Math.round((rates.reduce((n, r) => n + r, 0) / rates.length) * 100) : null;
}
