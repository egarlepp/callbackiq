import { eq, lte } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { answerLibrary, interviewRounds, questions } from "../db/schema";
import { localIsoDate } from "../jobs/calendar";
import type { WeekTrend } from "./analytics";
import { questionProgress } from "./overview";
import { PROVEN_SCORE } from "./question-ladder";

/*
 * Progress, "By the loop": one row per P over the last few weeks.
 * Prepare counts questions with a verified best answer, Practice the weekly
 * average score out loud, Prove the questions proven and the rounds debriefed.
 */

export const LOOP_WEEKS = 6;
const WEEK_MS = 7 * 86_400_000;

export interface LoopRow {
  key: "prepare" | "practice" | "prove";
  headline: string;
  sub: string;
  /** One value per week, oldest first; null for a week with nothing. */
  bars: (number | null)[];
  /** The big number on the right. */
  stat: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The end of each of the last `weeks` weeks, oldest first; the last is now. */
function weekEnds(now: Date, weeks: number): Date[] {
  return Array.from({ length: weeks }, (_, i) => new Date(now.getTime() - (weeks - 1 - i) * WEEK_MS));
}

export function progressLoop(db: AppDatabase, trends: readonly WeekTrend[], now: Date = new Date()): LoopRow[] {
  const ends = weekEnds(now, LOOP_WEEKS);
  const totalQuestions = db.select({ id: questions.id }).from(questions).all().length;

  // Prepare: the first time each question got a verified best answer.
  const firstVerified = new Map<string, number>();
  for (const r of db
    .select({ questionId: answerLibrary.questionId, verifiedAt: answerLibrary.verifiedAt })
    .from(answerLibrary)
    .where(eq(answerLibrary.status, "verified"))
    .all()) {
    const t = r.verifiedAt?.getTime() ?? 0;
    const prev = firstVerified.get(r.questionId);
    if (prev === undefined || t < prev) firstVerified.set(r.questionId, t);
  }
  const prepared = firstVerified.size;
  const preparedBy = (d: Date) => [...firstVerified.values()].filter((t) => t <= d.getTime()).length;
  const fourWeeksAgo = new Date(now.getTime() - 4 * WEEK_MS);
  const newlyPrepared = prepared - preparedBy(fourWeeksAgo);

  // Practice: the weekly averages the rest of the page charts.
  const recent = trends.slice(-LOOP_WEEKS);
  const scored = recent.filter((w) => w.averageScore !== null);
  const latest = scored.at(-1)?.averageScore ?? null;
  const first = scored[0]?.averageScore ?? null;
  const answers = recent.reduce((n, w) => n + w.answers, 0);

  // Prove: questions scored PROVEN_SCORE or better, and past rounds debriefed by week.
  const proven = [...questionProgress(db, now).values()].filter((p) => p.bestScore !== null && p.bestScore >= PROVEN_SCORE).length;
  const today = localIsoDate(now);
  const held = db
    .select({ debriefedAt: interviewRounds.debriefedAt })
    .from(interviewRounds)
    .where(lte(interviewRounds.date, today))
    .all();
  const debriefed = held.filter((r) => r.debriefedAt !== null);
  const debriefsIn = (end: Date) =>
    debriefed.filter((r) => {
      const t = r.debriefedAt?.getTime() ?? 0;
      return t <= end.getTime() && t > end.getTime() - WEEK_MS;
    }).length;

  return [
    {
      key: "prepare",
      headline: `${prepared} of ${plural(totalQuestions, "question")} prepared`,
      sub: `A verified best answer. ${newlyPrepared > 0 ? `+${newlyPrepared} in the last 4 weeks.` : "None new in the last 4 weeks."}`,
      bars: ends.map((d) => preparedBy(d)),
      stat: totalQuestions ? `${Math.round((prepared / totalQuestions) * 100)}%` : "–",
    },
    {
      key: "practice",
      headline: latest === null ? "No scored answers yet" : `Average ${Math.round(latest)} out loud`,
      sub:
        latest === null
          ? "Answer a question out loud and it is scored against its rubric."
          : `${plural(answers, "answer")} scored in ${LOOP_WEEKS} weeks.${first !== null && scored.length > 1 ? ` ${latest >= first ? "Up" : "Down"} from ${Math.round(first)}.` : ""}`,
      bars: recent.map((w) => w.averageScore),
      stat: latest === null ? "–" : String(Math.round(latest)),
    },
    {
      key: "prove",
      headline: `${plural(proven, "question")} proven`,
      sub: `Scored ${PROVEN_SCORE} or better. ${debriefed.length} of ${plural(held.length, "past round")} debriefed.`,
      bars: ends.map((d) => debriefsIn(d)),
      stat: String(proven),
    },
  ];
}

