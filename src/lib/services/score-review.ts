import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { estimateRequestCost, modelLabel } from "../ai/pricing";
import { scoreAnswer } from "../ai/score-answer";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import {
  attempts,
  claudeUsage,
  DEFAULT_METHODOLOGY,
  questions,
  scoreReviews,
  type DimensionScore,
  type Methodology,
} from "../db/schema";
import { getRubric, type Rubric } from "../rubrics";
import { answerOrigins, storeAttemptScore } from "./grading";

/** A note on one dimension is a sentence or two, not an essay. */
export const MAX_REVIEW_NOTE_CHARS = 500;
const SCORE_ALL_CONCURRENCY = 3;

export interface ReviewableAnswer {
  attemptId: string;
  question: string;
  category: (typeof questions.$inferSelect)["category"];
  answer: string;
  /** "interview" for an answer pulled out of an imported transcript, else "practice". */
  origin: "interview" | "practice";
  source: string | null;
  askedBy: string | null;
  context: string | null;
  overallScore: number | null;
  /** How the answer's text was made: "imported", "typed", "whisper" or "captions". */
  transcriptSource: string | null;
  /** Measured on spoken practice only. */
  durationSeconds: number | null;
  wordsPerMinute: number | null;
  longPauses: number | null;
  rubric: { id: string; version: number };
  model: string | null;
  dimensions: DimensionScore[];
  review: { scores: Record<string, number>; notes: Record<string, string>; claudeScores: Record<string, number> } | null;
  createdAt: Date;
}

export type ReviewState = "waiting" | "agreed" | "changed";

/** Whether the user left Claude's scores as they were, changed any, or has not reviewed yet. */
export function reviewState(a: Pick<ReviewableAnswer, "review">): ReviewState {
  if (!a.review) return "waiting";
  return changedKeys(a.review).length ? "changed" : "agreed";
}

/** Dimensions where the user's final score differs from Claude's. */
export function changedKeys(review: { scores: Record<string, number>; claudeScores: Record<string, number> }): string[] {
  return Object.keys(review.scores).filter((k) => review.claudeScores[k] !== undefined && review.scores[k] !== review.claudeScores[k]);
}

/**
 * Answers Claude scored under one methodology, with the user's review of each.
 * Waiting ones first, newest first within each group.
 */
export function listReviewable(db: AppDatabase, methodology: Methodology = DEFAULT_METHODOLOGY): ReviewableAnswer[] {
  const rows = db
    .select({
      attemptId: attempts.id,
      question: questions.text,
      questionId: questions.id,
      category: questions.category,
      answer: attempts.transcript,
      transcriptSource: attempts.transcriptSource,
      durationSeconds: attempts.durationSeconds,
      wordsPerMinute: attempts.wordsPerMinute,
      longPauses: attempts.longPauses,
      overallScore: attempts.overallScore,
      rubricId: attempts.rubricId,
      rubricVersion: attempts.rubricVersion,
      scoreMethodology: attempts.methodology,
      model: attempts.scoredModel,
      dimensions: attempts.dimensionScores,
      reviewScores: scoreReviews.scores,
      reviewNotes: scoreReviews.notes,
      reviewClaude: scoreReviews.claudeScores,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .leftJoin(scoreReviews, and(eq(scoreReviews.attemptId, attempts.id), eq(scoreReviews.methodology, methodology)))
    .where(and(eq(attempts.status, "scored"), isNotNull(attempts.dimensionScores), isNotNull(attempts.rubricId)))
    .orderBy(desc(attempts.createdAt))
    .all();
  const origins = answerOrigins(db);
  const out: ReviewableAnswer[] = [];
  for (const r of rows) {
    if ((r.scoreMethodology ?? DEFAULT_METHODOLOGY) !== methodology) continue;
    if (!r.answer?.trim() || !r.dimensions?.length || !r.rubricId || r.rubricVersion === null) continue;
    const o = origins.get(r.questionId);
    out.push({
      attemptId: r.attemptId,
      question: r.question,
      category: r.category,
      answer: r.answer,
      origin: r.transcriptSource === "imported" ? "interview" : "practice",
      source: o?.source ?? null,
      askedBy: o?.askedBy ?? null,
      context: o?.context ?? null,
      overallScore: r.overallScore,
      transcriptSource: r.transcriptSource,
      durationSeconds: r.durationSeconds,
      wordsPerMinute: r.wordsPerMinute,
      longPauses: r.longPauses,
      rubric: { id: r.rubricId, version: r.rubricVersion },
      model: r.model,
      dimensions: r.dimensions,
      review: r.reviewScores && r.reviewClaude ? { scores: r.reviewScores, notes: r.reviewNotes ?? {}, claudeScores: r.reviewClaude } : null,
      createdAt: r.createdAt,
    });
  }
  return out.sort((a, b) => Number(a.review !== null) - Number(b.review !== null));
}

export interface ReviewSummary {
  scored: number;
  waiting: number;
  agreed: number;
  changed: number;
  /** Waiting answers per question type, most waiting first. */
  waitingByType: { category: ReviewableAnswer["category"]; count: number }[];
}

export function reviewSummary(list: readonly ReviewableAnswer[]): ReviewSummary {
  const byType = new Map<ReviewableAnswer["category"], number>();
  let agreed = 0;
  let changed = 0;
  for (const a of list) {
    const state = reviewState(a);
    if (state === "agreed") agreed += 1;
    else if (state === "changed") changed += 1;
    else byType.set(a.category, (byType.get(a.category) ?? 0) + 1);
  }
  const waitingByType = [...byType.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
  return { scored: list.length, waiting: list.length - agreed - changed, agreed, changed, waitingByType };
}

/** The next answer waiting for a review, skipping the one just saved. */
export function nextToReview(list: readonly ReviewableAnswer[], exceptId?: string): ReviewableAnswer | undefined {
  return list.find((a) => a.review === null && a.attemptId !== exceptId);
}

const reviewInput = z.object({
  scores: z.record(z.string(), z.number().int().min(1).max(5)),
  notes: z.record(z.string(), z.string().trim().max(MAX_REVIEW_NOTE_CHARS)),
});

/**
 * Saves the user's review of Claude's score on one answer. Every dimension
 * Claude scored gets a final score: the user's where they gave one, else
 * Claude's (an agreement). Notes are kept only where they say something.
 */
export function saveScoreReview(
  db: AppDatabase,
  attemptId: string,
  input: { scores: Record<string, number>; notes: Record<string, string> },
  methodology: Methodology = DEFAULT_METHODOLOGY,
): void {
  const a = db
    .select({
      dimensions: attempts.dimensionScores,
      rubricId: attempts.rubricId,
      rubricVersion: attempts.rubricVersion,
      scoreMethodology: attempts.methodology,
    })
    .from(attempts)
    .where(eq(attempts.id, attemptId))
    .get();
  if (!a) throw new Error("Answer not found");
  if (!a.dimensions?.length || !a.rubricId || a.rubricVersion === null || (a.scoreMethodology ?? DEFAULT_METHODOLOGY) !== methodology) {
    throw new Error("Claude has not scored this answer under this method yet");
  }
  const valid = reviewInput.parse(input);
  const claudeScores = Object.fromEntries(a.dimensions.map((d) => [d.key, d.score]));
  const unknown = [...Object.keys(valid.scores), ...Object.keys(valid.notes)].filter((k) => !(k in claudeScores));
  if (unknown.length) throw new Error("Unknown rubric dimension");
  const scores = Object.fromEntries(Object.entries(claudeScores).map(([k, v]) => [k, valid.scores[k] ?? v]));
  const notes = Object.fromEntries(Object.entries(valid.notes).filter(([, v]) => v.length > 0));
  db.insert(scoreReviews)
    .values({ attemptId, methodology, rubricId: a.rubricId, rubricVersion: a.rubricVersion, claudeScores, scores, notes })
    .onConflictDoUpdate({
      target: [scoreReviews.attemptId, scoreReviews.methodology],
      set: { rubricId: a.rubricId, rubricVersion: a.rubricVersion, claudeScores, scores, notes, updatedAt: new Date() },
    })
    .run();
}

/** Clears a review, so the answer waits again. */
export function deleteScoreReview(db: AppDatabase, attemptId: string, methodology: Methodology = DEFAULT_METHODOLOGY): void {
  db.delete(scoreReviews).where(and(eq(scoreReviews.attemptId, attemptId), eq(scoreReviews.methodology, methodology))).run();
}

/**
 * Answers pulled out of imported interviews that Claude has not scored. Mock
 * interview answers and practice in progress are left out: they are scored by
 * their own flow.
 */
export function listUnscored(db: AppDatabase) {
  return db
    .select({ attemptId: attempts.id, questionId: attempts.questionId, question: questions.text, category: questions.category, answer: attempts.transcript })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .where(and(eq(attempts.transcriptSource, "imported"), eq(attempts.status, "pending"), isNull(attempts.overallScore)))
    .orderBy(asc(attempts.createdAt))
    .all()
    .filter((r): r is typeof r & { answer: string } => Boolean(r.answer?.trim()));
}

export interface ScoreCostEstimate {
  /** Estimated US dollars per answer at list price. */
  perAnswerUsd: number;
  /** "measured": recent scoring runs in the usage log; "guess": typical token counts. */
  basis: "measured" | "guess";
  modelLabel: string;
}

/** A rubric, a question and an answer in; one score, reason and fix per dimension out, with thinking. */
const GUESS_INPUT_TOKENS = 1800;
const GUESS_OUTPUT_TOKENS = 2500;

/** Cost of scoring one answer: the average of recent scoring runs, else typical token counts at list price. */
export function estimateScoreCost(db: AppDatabase, model: string): ScoreCostEstimate | null {
  const recent = db
    .select({ cost: claudeUsage.costUsd, requests: claudeUsage.requests })
    .from(claudeUsage)
    .where(and(inArray(claudeUsage.feature, ["score-answer"]), eq(claudeUsage.status, "ok"), isNotNull(claudeUsage.costUsd)))
    .orderBy(desc(claudeUsage.createdAt))
    .limit(30)
    .all();
  const calls = recent.reduce((n, r) => n + Math.max(1, r.requests), 0);
  if (recent.length >= 3 && calls > 0) {
    const total = recent.reduce((n, r) => n + (r.cost ?? 0), 0);
    return { perAnswerUsd: total / calls, basis: "measured", modelLabel: modelLabel(model) };
  }
  const usd = estimateRequestCost(model, {
    inputTokens: GUESS_INPUT_TOKENS,
    outputTokens: GUESS_OUTPUT_TOKENS,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearches: 0,
  });
  return usd === null ? null : { perAnswerUsd: usd, basis: "guess", modelLabel: modelLabel(model) };
}

export interface ScoreAllOutcome {
  scored: number;
  failed: number;
}

/**
 * Scores every unscored interview answer with the newest Classic rubric for
 * its question type, a few at a time. One failed answer doesn't stop the rest;
 * it stays unscored for the next run.
 */
export async function scoreAllUnscored(ctx: UnlockedContext, client: ClaudeClient, rubrics: readonly Rubric[]): Promise<ScoreAllOutcome> {
  const { db } = ctx.database;
  const todo = listUnscored(db);
  const origins = answerOrigins(db);
  let next = 0;
  let scored = 0;
  let failed = 0;
  const worker = async () => {
    while (next < todo.length) {
      const item = todo[next++];
      if (!item) return;
      try {
        const rubric = getRubric(rubrics, item.category, { methodology: DEFAULT_METHODOLOGY });
        const context = origins.get(item.questionId)?.context;
        const score = await scoreAnswer(client, {
          rubric,
          question: item.question,
          answer: item.answer,
          ...(context ? { priorTurns: context } : {}),
        });
        storeAttemptScore(db, item.attemptId, score);
        scored += 1;
      } catch (err) {
        failed += 1;
        console.warn(`[score-all] an answer could not be scored: ${err instanceof Error ? err.name : "error"}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCORE_ALL_CONCURRENCY, todo.length) }, worker));
  return { scored, failed };
}

/**
 * Average 0-100 score, Claude's against yours, over the answers you reviewed.
 * An answer you agreed with counts the same on both sides. Pairs where either
 * score is missing are left out, so both averages cover the same answers.
 */
export function averageScores(pairs: readonly { claude: number | null; you: number | null }[]): { claude: number; you: number; count: number } | null {
  const both = pairs.filter((p): p is { claude: number; you: number } => p.claude !== null && p.you !== null);
  if (!both.length) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return { claude: mean(both.map((p) => p.claude)), you: mean(both.map((p) => p.you)), count: both.length };
}
