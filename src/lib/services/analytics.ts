import { and, asc, eq, gte } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { attempts, DEFAULT_METHODOLOGY, type Methodology } from "../db/schema";

/*
 * Delivery analytics: score, pace, fillers, pauses and answer length of
 * scored spoken answers, bucketed by week so trends show. Typed answers have
 * no delivery figures and only count towards the score.
 */

export interface WeekTrend {
  /** Monday 00:00 UTC of the week. */
  weekStart: Date;
  answers: number;
  averageScore: number | null;
  wordsPerMinute: number | null;
  fillersPerMinute: number | null;
  longPauses: number | null;
  durationSeconds: number | null;
}

const DAY_MS = 86_400_000;

export function weekStart(d: Date): Date {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const offset = (day.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(day.getTime() - offset * DAY_MS);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface TrendRow {
  createdAt: Date;
  overallScore: number | null;
  wordsPerMinute: number | null;
  fillerCount: number | null;
  longPauses: number | null;
  durationSeconds: number | null;
  transcriptSource: string | null;
}

/** Buckets scored attempts by week, oldest first, with empty weeks included so the chart's x-axis is even. */
export function bucketByWeek(rows: readonly TrendRow[], weeks: number, now: Date): WeekTrend[] {
  const last = weekStart(now).getTime();
  const out: WeekTrend[] = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const start = last - i * 7 * DAY_MS;
    const inWeek = rows.filter((r) => r.createdAt.getTime() >= start && r.createdAt.getTime() < start + 7 * DAY_MS);
    // Typed answers have no real pace, and browser captions drop fillers, so only measured figures count.
    const spoken = inWeek.filter((r) => r.transcriptSource !== "typed" && r.durationSeconds);
    const fpm = spoken
      .filter((r) => r.fillerCount !== null && r.durationSeconds)
      .map((r) => (r.fillerCount as number) / ((r.durationSeconds as number) / 60));
    const round1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
    out.push({
      weekStart: new Date(start),
      answers: inWeek.length,
      averageScore: round1(mean(inWeek.map((r) => r.overallScore).filter((s): s is number => s !== null))),
      wordsPerMinute: round1(mean(spoken.map((r) => r.wordsPerMinute).filter((s): s is number => s !== null))),
      fillersPerMinute: round1(mean(fpm)),
      longPauses: round1(mean(spoken.map((r) => r.longPauses).filter((s): s is number => s !== null))),
      durationSeconds: round1(mean(spoken.map((r) => r.durationSeconds as number))),
    });
  }
  return out;
}

export function deliveryTrends(db: AppDatabase, opts: { methodology?: Methodology; weeks?: number; now?: Date } = {}): WeekTrend[] {
  const weeks = Math.min(52, Math.max(4, opts.weeks ?? 12));
  const now = opts.now ?? new Date();
  const since = new Date(weekStart(now).getTime() - (weeks - 1) * 7 * DAY_MS);
  const methodology = opts.methodology ?? DEFAULT_METHODOLOGY;
  const rows = db
    .select({
      createdAt: attempts.createdAt,
      overallScore: attempts.overallScore,
      wordsPerMinute: attempts.wordsPerMinute,
      fillerCount: attempts.fillerCount,
      longPauses: attempts.longPauses,
      durationSeconds: attempts.durationSeconds,
      transcriptSource: attempts.transcriptSource,
      methodology: attempts.methodology,
    })
    .from(attempts)
    .where(and(eq(attempts.status, "scored"), gte(attempts.createdAt, since)))
    .orderBy(asc(attempts.createdAt))
    .all()
    // Answers imported from real interviews are not practice.
    .filter((r) => r.transcriptSource !== "imported" && (r.methodology ?? DEFAULT_METHODOLOGY) === methodology);
  return bucketByWeek(rows, weeks, now);
}
