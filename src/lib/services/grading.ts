import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { scoreAnswer, type ScoredAnswer } from "../ai/score-answer";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import {
  attempts,
  calibrationRuns,
  type CalibrationRubricResult,
  DEFAULT_METHODOLOGY,
  humanGrades,
  interviewers,
  scoreReviews,
  questions,
  questionSources,
  sourceDocuments,
  type Methodology,
} from "../db/schema";
import { gateDimensionsOf, getRubric, getRubricById, type Rubric } from "../rubrics";
import { measureAgreement, type GradedPair } from "../spike/agreement";

/**
 * The scorer must be within ±1 of the user's grade on this share of answers.
 * The check is optional for now: nothing in the app blocks on a passed run.
 */
export const CALIBRATION_GATE = 0.8;
/** Fewer graded answers than this makes the agreement figure too noisy to trust. */
export const MIN_GRADED_ANSWERS = 10;
/** A question type needs this many graded answers of its own before a run can mark its rubric calibrated. */
export const MIN_ANSWERS_PER_RUBRIC = 5;
/** Grading every dimension is slow; two well-chosen ones still test the scorer. */
export const MIN_GRADED_DIMENSIONS = 2;
const CALIBRATION_CONCURRENCY = 3;

export interface GradableAnswer {
  attemptId: string;
  question: string;
  category: (typeof questions.$inferSelect)["category"];
  answer: string;
  source: string | null;
  askedBy: string | null;
  /** What the interviewer said just before asking, when the extraction captured it. */
  context: string | null;
  /** The grades for the requested methodology, and the rubric they were made under. */
  grades: Record<string, number> | null;
  gradedRubric: { id: string; version: number } | null;
  /** False when the grade was made after seeing Claude's score; only blind grades count in the check. */
  blind: boolean;
  /** The user reviewed Claude's score on this answer, so it can no longer be graded blind. */
  reviewed: boolean;
  modelScores: Record<string, number> | null;
}

/** Stores a Claude score on an answer, as practice and the agreement check both do. */
export function storeAttemptScore(db: AppDatabase, attemptId: string, score: ScoredAnswer): void {
  db.update(attempts)
    .set({
      rubricId: score.rubricId,
      rubricVersion: score.rubricVersion,
      methodology: score.methodology,
      scoredModel: score.model,
      overallScore: score.overall,
      dimensionScores: score.dimensions.map((d) => ({ key: d.key, score: d.score, rationale: d.rationale })),
      good: score.good,
      bad: score.bad,
      ugly: score.ugly,
      status: "scored",
    })
    .where(eq(attempts.id, attemptId))
    .run();
}

/** Where each question was first asked: the source, who asked it and what they said just before. */
export function answerOrigins(db: AppDatabase): Map<string, { source: string | null; askedBy: string | null; context: string | null }> {
  const origin = new Map<string, { source: string | null; askedBy: string | null; context: string | null }>();
  for (const s of db
    .select({
      questionId: questionSources.questionId,
      source: sourceDocuments.title,
      askedBy: interviewers.name,
      context: questionSources.context,
    })
    .from(questionSources)
    .leftJoin(sourceDocuments, eq(questionSources.sourceDocId, sourceDocuments.id))
    .leftJoin(interviewers, eq(questionSources.interviewerId, interviewers.id))
    .all()) {
    if (!origin.has(s.questionId)) origin.set(s.questionId, { source: s.source, askedBy: s.askedBy, context: s.context });
  }
  return origin;
}

/** Answers imported from transcripts, with the user's grades under one methodology, ungraded first. */
export function listGradable(db: AppDatabase, methodology: Methodology = DEFAULT_METHODOLOGY): GradableAnswer[] {
  const rows = db
    .select({
      attemptId: attempts.id,
      question: questions.text,
      questionId: questions.id,
      category: questions.category,
      answer: attempts.transcript,
      dimensionScores: attempts.dimensionScores,
      scoreMethodology: attempts.methodology,
      grades: humanGrades.grades,
      gradeRubricId: humanGrades.rubricId,
      gradeRubricVersion: humanGrades.rubricVersion,
      blind: humanGrades.blind,
      reviewId: scoreReviews.id,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .leftJoin(humanGrades, and(eq(humanGrades.attemptId, attempts.id), eq(humanGrades.methodology, methodology)))
    .leftJoin(scoreReviews, and(eq(scoreReviews.attemptId, attempts.id), eq(scoreReviews.methodology, methodology)))
    .orderBy(asc(attempts.createdAt))
    .all();
  const origin = answerOrigins(db);
  return rows
    .filter((r): r is typeof r & { answer: string } => Boolean(r.answer?.trim()))
    .map((r) => ({
      attemptId: r.attemptId,
      question: r.question,
      category: r.category,
      answer: r.answer,
      source: origin.get(r.questionId)?.source ?? null,
      askedBy: origin.get(r.questionId)?.askedBy ?? null,
      context: origin.get(r.questionId)?.context ?? null,
      grades: r.grades ?? null,
      gradedRubric:
        r.gradeRubricId && r.gradeRubricVersion !== null ? { id: r.gradeRubricId, version: r.gradeRubricVersion } : null,
      blind: r.blind ?? true,
      reviewed: r.reviewId !== null,
      // Stored scores belong to one methodology; only show them under that one.
      modelScores:
        r.dimensionScores && (r.scoreMethodology ?? DEFAULT_METHODOLOGY) === methodology
          ? Object.fromEntries(r.dimensionScores.map((d) => [d.key, d.score]))
          : null,
    }))
    .sort((a, b) => Number(a.grades !== null) - Number(b.grades !== null));
}

/** The rubric to grade an answer on: the one it was already graded under while installed, else the newest. */
function rubricToGrade(rubrics: readonly Rubric[], g: Pick<GradableAnswer, "category" | "gradedRubric">, methodology: Methodology): Rubric {
  const graded = g.gradedRubric ? rubrics.find((r) => r.id === g.gradedRubric?.id && r.version === g.gradedRubric.version) : undefined;
  return graded ?? getRubric(rubrics, g.category, { methodology });
}

/** One answer with the rubric to grade it on: the one already graded under, else the newest for the methodology. */
export function getGradable(
  db: AppDatabase,
  rubrics: readonly Rubric[],
  attemptId: string,
  methodology: Methodology = DEFAULT_METHODOLOGY,
) {
  const found = listGradable(db, methodology).find((g) => g.attemptId === attemptId);
  if (!found) return null;
  return { ...found, rubric: rubricToGrade(rubrics, found, methodology) };
}

export interface GradingCoverage {
  category: GradableAnswer["category"];
  graded: number;
  total: number;
}

/** Graded and gradable answers per question type, fewest graded first. */
export function gradingCoverage(answers: readonly GradableAnswer[]): GradingCoverage[] {
  const byType = new Map<GradableAnswer["category"], GradingCoverage>();
  for (const a of answers) {
    const c = byType.get(a.category) ?? { category: a.category, graded: 0, total: 0 };
    c.total += 1;
    if (a.grades !== null && a.blind) c.graded += 1;
    byType.set(a.category, c);
  }
  return [...byType.values()].sort((a, b) => a.graded - b.graded || b.total - a.total);
}

/**
 * The next answer to grade: an ungraded one from the question type with the
 * fewest grades, so the check covers every type rather than whichever came first.
 * Answers whose Claude score was already reviewed are left out: they can't be graded blind.
 */
export function nextToGrade(answers: readonly GradableAnswer[], exceptId?: string): GradableAnswer | undefined {
  const open = answers.filter((a) => a.grades === null && !a.reviewed && a.attemptId !== exceptId);
  if (!open.length) return undefined;
  const graded = new Map<string, number>();
  for (const a of answers) if (a.grades !== null && a.blind) graded.set(a.category, (graded.get(a.category) ?? 0) + 1);
  return open.reduce((best, a) => ((graded.get(a.category) ?? 0) < (graded.get(best.category) ?? 0) ? a : best));
}

export function gradesSchema(rubric: Rubric) {
  const keys = new Set(rubric.dimensions.map((d) => d.key));
  return z
    .record(z.string(), z.number().int().min(1).max(5))
    .refine((g) => Object.keys(g).every((k) => keys.has(k)), "Unknown rubric dimension")
    .refine(
      (g) => Object.keys(g).length >= MIN_GRADED_DIMENSIONS,
      `Grade at least ${MIN_GRADED_DIMENSIONS} dimensions`,
    );
}

/**
 * Saves (or replaces) the user's grades for one answer under one methodology,
 * checked against the rubric the grading page showed: the one it was already
 * graded under while installed, else the newest.
 */
export function saveHumanGrade(
  db: AppDatabase,
  rubrics: readonly Rubric[],
  attemptId: string,
  grades: Record<string, number>,
  methodology: Methodology = DEFAULT_METHODOLOGY,
): void {
  const row = db
    .select({
      category: questions.category,
      rubricId: humanGrades.rubricId,
      rubricVersion: humanGrades.rubricVersion,
      wasBlind: humanGrades.blind,
      scoreMethodology: attempts.methodology,
      hasScore: attempts.dimensionScores,
      reviewId: scoreReviews.id,
    })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .leftJoin(humanGrades, and(eq(humanGrades.attemptId, attempts.id), eq(humanGrades.methodology, methodology)))
    .leftJoin(scoreReviews, and(eq(scoreReviews.attemptId, attempts.id), eq(scoreReviews.methodology, methodology)))
    .where(eq(attempts.id, attemptId))
    .get();
  if (!row) throw new Error("Answer not found");
  const gradedRubric = row.rubricId && row.rubricVersion !== null ? { id: row.rubricId, version: row.rubricVersion } : null;
  const rubric = rubricToGrade(rubrics, { category: row.category, gradedRubric }, methodology);
  const valid = gradesSchema(rubric).parse(grades);
  // Saving a grade shows Claude's score for the answer, if it has one; a regrade after that is no longer blind.
  const claudeShown = row.hasScore !== null && (row.scoreMethodology ?? DEFAULT_METHODOLOGY) === methodology;
  const regradeAfterReveal = row.rubricId !== null && claudeShown;
  const blind = row.reviewId === null && !regradeAfterReveal && (row.wasBlind ?? true);
  db.insert(humanGrades)
    .values({ attemptId, rubricId: rubric.id, rubricVersion: rubric.version, methodology, grades: valid, blind })
    .onConflictDoUpdate({
      target: [humanGrades.attemptId, humanGrades.methodology],
      set: { rubricId: rubric.id, rubricVersion: rubric.version, grades: valid, blind, updatedAt: new Date() },
    })
    .run();
}

export type CalibrationRun = typeof calibrationRuns.$inferSelect;

/**
 * Scores every answer the user graded under one methodology and records how
 * often the scorer lands within ±1 of the user. Each answer is re-scored with
 * the exact rubric version it was graded under, so a newer rubric can't make a
 * grade refer to a dimension the scorer no longer has; grades made under a
 * rubric that is no longer installed are left out and counted. Only the
 * dimensions the rubric gates on count toward the pass; the rest are still
 * reported. Each rubric also gets its own result, and only a rubric with
 * enough answers of its own that pass is marked calibrated.
 */
export async function runCalibration(
  ctx: UnlockedContext,
  client: ClaudeClient,
  rubrics: readonly Rubric[],
  methodology: Methodology = DEFAULT_METHODOLOGY,
): Promise<CalibrationRun> {
  const { db } = ctx.database;
  const all = listGradable(db, methodology).filter(
    (g): g is GradableAnswer & { grades: Record<string, number>; gradedRubric: { id: string; version: number } } =>
      g.grades !== null && g.gradedRubric !== null && g.blind,
  );
  const installed = (g: (typeof all)[number]) =>
    rubrics.some((r) => r.id === g.gradedRubric.id && r.version === g.gradedRubric.version);
  const graded = all.filter(installed);
  const skippedAnswers = all.length - graded.length;
  if (graded.length < MIN_GRADED_ANSWERS) {
    const stale = skippedAnswers ? `; ${skippedAnswers} more were graded under a rubric that is no longer installed, so regrade them` : "";
    throw new Error(`Grade at least ${MIN_GRADED_ANSWERS} answers blind first (${graded.length} so far${stale})`);
  }

  // A few calls at a time: 15 answers one by one at high effort takes many minutes.
  const pairs: (GradedPair & { rubricId: string })[] = new Array(graded.length);
  const rubricVersions: Record<string, number> = {};
  let next = 0;
  const worker = async () => {
    while (next < graded.length) {
      const i = next++;
      const g = graded[i];
      if (!g) return;
      const rubric = getRubricById(rubrics, g.gradedRubric.id, g.gradedRubric.version);
      rubricVersions[rubric.id] = rubric.version;
      const score = await scoreAnswer(client, {
        rubric,
        question: g.question,
        answer: g.answer,
        ...(g.context ? { priorTurns: g.context } : {}),
      });
      // An imported answer keeps one stored score. Classic owns it; other
      // methodologies' results live only in their calibration runs.
      if (methodology === DEFAULT_METHODOLOGY) {
        storeAttemptScore(db, g.attemptId, score);
      }
      pairs[i] = {
        id: g.attemptId,
        human: g.grades,
        model: Object.fromEntries(score.dimensions.map((d) => [d.key, d.score])),
        gate: gateDimensionsOf(rubric),
        rubricId: rubric.id,
      };
    }
  };
  await Promise.all(Array.from({ length: Math.min(CALIBRATION_CONCURRENCY, graded.length) }, worker));

  const report = measureAgreement(pairs);
  const rubricResults: Record<string, CalibrationRubricResult> = {};
  for (const [rubricId, version] of Object.entries(rubricVersions)) {
    const own = measureAgreement(pairs.filter((p) => p.rubricId === rubricId));
    rubricResults[rubricId] = {
      version,
      answers: own.gatedAnswers,
      agreement: own.answerAgreement,
      passed: own.gatedAnswers >= MIN_ANSWERS_PER_RUBRIC && own.answerAgreement >= CALIBRATION_GATE,
    };
  }
  return db
    .insert(calibrationRuns)
    .values({
      methodology,
      rubricVersions,
      answerCount: pairs.length,
      answerAgreement: report.answerAgreement,
      dimensionAgreement: report.dimensionAgreement,
      passed: report.answerAgreement >= CALIBRATION_GATE,
      perDimension: report.perDimension,
      disagreements: report.disagreements.map((d) => ({ attemptId: d.id, key: d.key, human: d.human, model: d.model })),
      model: client.modelFor("score-answer"),
      rubricResults,
      skippedAnswers,
    })
    .returning()
    .get();
}

/** The newest calibration run for a methodology. Runs from before methodologies existed are classic. */
export function latestCalibration(db: AppDatabase, methodology: Methodology = DEFAULT_METHODOLOGY): CalibrationRun | null {
  const match =
    methodology === DEFAULT_METHODOLOGY
      ? or(isNull(calibrationRuns.methodology), eq(calibrationRuns.methodology, methodology))
      : eq(calibrationRuns.methodology, methodology);
  return db.select().from(calibrationRuns).where(match).orderBy(desc(calibrationRuns.createdAt)).limit(1).get() ?? null;
}
