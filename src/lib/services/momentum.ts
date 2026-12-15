import { and, count, eq, gte, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { answerLibrary, attempts } from "../db/schema";
import { localIsoDate } from "../jobs/calendar";
import { questionProgress } from "./overview";

/*
 * The Home banner's Momentum view: practice over the last two weeks, how
 * scores are trending, how much of the bank has been practiced, and the
 * verified best answers. Practice answers only (attempts in a session);
 * answers imported from transcripts are not practice. Read-only.
 */

export const REP_DAYS = 14;
export const SCORE_WEEKS = 8;

export interface MomentumSummary {
  /** Practice answers per local day, oldest first, REP_DAYS long; the last 7 are this week. */
  repsByDay: number[];
  repsThisWeek: number;
  repsLastWeek: number;
  /** Days in a row with practice, ending today (or yesterday when nothing yet today). */
  streak: number;
  /** Average scored practice per 7-day window, oldest first, SCORE_WEEKS long; null for a window with none. */
  scoreByWeek: (number | null)[];
  /** The newest window's average, or the latest window that has one. */
  score: number | null;
  /** Newest minus oldest window that has scores; null with fewer than two such windows. */
  scoreChange: number | null;
  bank: { total: number; practiced: number; due: number; never: number };
  best: { verified: number; drafts: number; verifiedThisWeek: number };
}

/** True when there is anything to show: questions in the bank or practice done. */
export function hasMomentum(m: MomentumSummary): boolean {
  return m.bank.total > 0 || m.repsByDay.some((n) => n > 0) || m.best.verified + m.best.drafts > 0;
}

/** The local date `n` days after `iso` (negative goes back). */
function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return localIsoDate(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + n));
}

export function momentumSummary(db: AppDatabase, now: Date = new Date()): MomentumSummary {
  const today = localIsoDate(now);
  const firstDay = addDays(today, -(REP_DAYS - 1));
  const windowStart = new Date(now.getTime() - SCORE_WEEKS * 7 * 86_400_000);
  const practice = db
    .select({ createdAt: attempts.createdAt, status: attempts.status, score: attempts.overallScore })
    .from(attempts)
    .where(
      and(
        isNotNull(attempts.sessionId),
        gte(attempts.createdAt, new Date(Math.min(windowStart.getTime(), new Date(`${firstDay}T00:00:00`).getTime()))),
      ),
    )
    .all();

  const days = Array.from({ length: REP_DAYS }, (_, i) => addDays(firstDay, i));
  const perDay = new Map(days.map((d) => [d, 0]));
  for (const a of practice) {
    const d = localIsoDate(a.createdAt);
    if (perDay.has(d)) perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const repsByDay = days.map((d) => perDay.get(d) ?? 0);
  let streak = 0;
  for (let i = repsByDay.length - 1; i >= 0; i--) {
    if (repsByDay[i]) streak++;
    else if (i === repsByDay.length - 1)
      continue; // Nothing yet today does not break yesterday's streak.
    else break;
  }

  const scoreByWeek: (number | null)[] = Array.from({ length: SCORE_WEEKS }, (_, i) => {
    const from = now.getTime() - (SCORE_WEEKS - i) * 7 * 86_400_000;
    const to = from + 7 * 86_400_000;
    const scores = practice.flatMap((a) =>
      a.status === "scored" && a.score !== null && a.createdAt.getTime() > from && a.createdAt.getTime() <= to ? [a.score] : [],
    );
    return scores.length ? Math.round(scores.reduce((x, y) => x + y, 0) / scores.length) : null;
  });
  const scored = scoreByWeek.filter((s): s is number => s !== null);
  const first = scored[0];
  const last = scored.at(-1);

  let total = 0;
  let practiced = 0;
  let due = 0;
  for (const p of questionProgress(db, now).values()) {
    total++;
    if (p.status === "practiced") practiced++;
    else if (p.status === "due") due++;
  }

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const verified = db.select({ n: count() }).from(answerLibrary).where(eq(answerLibrary.status, "verified")).get()?.n ?? 0;
  const drafts = db.select({ n: count() }).from(answerLibrary).where(eq(answerLibrary.status, "draft")).get()?.n ?? 0;
  const verifiedThisWeek =
    db
      .select({ n: count() })
      .from(answerLibrary)
      .where(and(eq(answerLibrary.status, "verified"), gte(answerLibrary.verifiedAt, weekAgo)))
      .get()?.n ?? 0;

  return {
    repsByDay,
    repsThisWeek: repsByDay.slice(-7).reduce((a, b) => a + b, 0),
    repsLastWeek: repsByDay.slice(0, -7).reduce((a, b) => a + b, 0),
    streak,
    scoreByWeek,
    score: last ?? null,
    scoreChange: scored.length >= 2 && first !== undefined && last !== undefined ? last - first : null,
    bank: { total, practiced, due, never: total - practiced - due },
    best: { verified, drafts, verifiedThisWeek },
  };
}
