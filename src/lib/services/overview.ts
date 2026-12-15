import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { attempts, DEFAULT_METHODOLOGY, questions, questionStats, type Methodology, type QuestionCategory } from "../db/schema";
import { listQuestions, type BankQuestion } from "./bank";
import { pickWeight } from "./practice";

/*
 * Read-only summaries for the home page and the question bank: where each
 * question stands in practice, what comes up next, and recent scores.
 */

export type PracticeStatus = "new" | "due" | "practiced";

export interface QuestionProgress {
  seenCount: number;
  bestScore: number | null;
  lastScore: number | null;
  dueAt: Date | null;
  status: PracticeStatus;
}

/** Scores of practice answers only; answers imported from transcripts are not scored practice. */
function scoredAttempts(db: AppDatabase) {
  return db
    .select({ questionId: attempts.questionId, score: attempts.overallScore, createdAt: attempts.createdAt })
    .from(attempts)
    .where(and(eq(attempts.status, "scored"), isNotNull(attempts.overallScore), isNotNull(attempts.sessionId)))
    .orderBy(desc(attempts.createdAt))
    .all();
}

export function questionProgress(db: AppDatabase, now: Date = new Date()): Map<string, QuestionProgress> {
  const stats = new Map(db.select().from(questionStats).all().map((s) => [s.questionId, s]));
  const scores = new Map<string, { best: number; last: number }>();
  for (const a of scoredAttempts(db)) {
    const score = a.score as number;
    const prev = scores.get(a.questionId);
    // Rows come newest first, so the first one seen is the last score.
    scores.set(a.questionId, prev ? { best: Math.max(prev.best, score), last: prev.last } : { best: score, last: score });
  }
  const out = new Map<string, QuestionProgress>();
  for (const q of db.select({ id: questions.id }).from(questions).all()) {
    const s = stats.get(q.id);
    const seen = s?.seenCount ?? 0;
    const sc = scores.get(q.id);
    const dueAt = s?.dueAt ?? null;
    const status: PracticeStatus = seen === 0 && !sc ? "new" : dueAt === null || dueAt.getTime() <= now.getTime() ? "due" : "practiced";
    out.set(q.id, { seenCount: seen, bestScore: sc?.best ?? null, lastScore: sc?.last ?? null, dueAt, status });
  }
  return out;
}

export interface UpNextQuestion {
  id: string;
  text: string;
  category: QuestionCategory;
  askedBy: string[];
  progress: QuestionProgress;
}

/** The questions the practice picker most favors right now, strongest first. */
export function upNext(db: AppDatabase, limit = 3, now: Date = new Date()): UpNextQuestion[] {
  const progress = questionProgress(db, now);
  const stats = new Map(db.select().from(questionStats).all().map((s) => [s.questionId, s]));
  return listQuestions(db)
    .map((q) => {
      const s = stats.get(q.id);
      const weight = pickWeight({ questionId: q.id, seenCount: s?.seenCount ?? 0, rollingScore: s?.rollingScore ?? null, dueAt: s?.dueAt ?? null }, now);
      return { q, weight };
    })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, limit)
    .map(({ q }) => ({
      id: q.id,
      text: q.text,
      category: q.category,
      askedBy: q.askedBy,
      progress: progress.get(q.id) ?? { seenCount: 0, bestScore: null, lastScore: null, dueAt: null, status: "new" },
    }));
}

export interface LastAnswer {
  attemptId: string;
  questionText: string;
  score: number;
  methodology: Methodology;
  rubricId: string | null;
  /** The strongest and weakest rubric dimensions (by key), for a one-line summary. */
  best: { key: string; score: number } | null;
  weakest: { key: string; score: number } | null;
}

export function lastScoredAnswer(db: AppDatabase): LastAnswer | null {
  const row = db
    .select({
      id: attempts.id,
      score: attempts.overallScore,
      methodology: attempts.methodology,
      dims: attempts.dimensionScores,
      rubricId: attempts.rubricId,
      text: questions.text,
    })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .where(and(eq(attempts.status, "scored"), isNotNull(attempts.overallScore), isNotNull(attempts.sessionId)))
    .orderBy(desc(attempts.createdAt))
    .limit(1)
    .get();
  if (!row || row.score === null) return null;
  const dims = [...(row.dims ?? [])].filter((d) => typeof d.score === "number").sort((a, b) => b.score - a.score);
  const label = (d: (typeof dims)[number] | undefined) => (d ? { key: d.key, score: d.score } : null);
  return {
    attemptId: row.id,
    questionText: row.text,
    score: row.score,
    methodology: row.methodology ?? DEFAULT_METHODOLOGY,
    rubricId: row.rubricId,
    best: label(dims[0]),
    weakest: dims.length > 1 ? label(dims.at(-1)) : null,
  };
}

/** Average overall score of practice answers in the last `days` days. */
export function recentAverage(db: AppDatabase, days = 7, now: Date = new Date()): { average: number | null; count: number } {
  const since = new Date(now.getTime() - days * 86_400_000);
  const rows = db
    .select({ score: attempts.overallScore })
    .from(attempts)
    .where(and(eq(attempts.status, "scored"), isNotNull(attempts.overallScore), isNotNull(attempts.sessionId), gte(attempts.createdAt, since)))
    .all();
  const scores = rows.map((r) => r.score as number);
  return { average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null, count: scores.length };
}

export type BankRow = BankQuestion & { progress: QuestionProgress };

export function bankWithProgress(db: AppDatabase, rows: BankQuestion[], now: Date = new Date()): BankRow[] {
  const progress = questionProgress(db, now);
  return rows.map((q) => ({ ...q, progress: progress.get(q.id) ?? { seenCount: 0, bestScore: null, lastScore: null, dueAt: null, status: "new" } }));
}

/**
 * A random question from the bank rows given, preferring ones never practiced,
 * then ones due for review, then any. `rng` returns [0, 1); injectable for tests.
 */
export function pickRandomQuestion(rows: readonly BankRow[], rng: () => number = Math.random): BankRow | null {
  const tiers = [rows.filter((r) => r.progress.status === "new"), rows.filter((r) => r.progress.status === "due"), rows];
  const pool = tiers.find((t) => t.length > 0);
  if (!pool) return null;
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))] ?? null;
}
