import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import {
  attempts,
  DEFAULT_METHODOLOGY,
  questions,
  type Methodology,
  type QuestionCategory,
} from "../db/schema";
import { getRubric, type Rubric } from "../rubrics";

/*
 * Home's "Last answer" card: the latest scored practice answer, shown through
 * the rubric that actually scored it, with its trend and the one fix to make
 * next time. Imported transcript answers have no session and are not practice.
 */

/** How many earlier scored answers the trend compares against. */
export const TREND_WINDOW = 5;

export interface ScoredDimension {
  key: string;
  name: string;
  score: number;
}

export interface LastAnswerCard {
  attemptId: string;
  questionId: string;
  questionText: string;
  score: number;
  methodology: Methodology;
  /** The scoring rubric's category, or the question's when the rubric is gone. */
  category: QuestionCategory;
  /** Every dimension the rubric scored, weakest first (rubric order breaks ties). */
  dimensions: ScoredDimension[];
  /** This score against the average of up to TREND_WINDOW earlier scored answers. */
  trend: { average: number; count: number; delta: number } | null;
  /** The scorer's own top point to fix, else what a 5 looks like on the weakest dimension. */
  fix: {
    text: string;
    from: "feedback" | "rubric";
    dimension: string | null;
  } | null;
}

/** The rubric an answer was scored under: that exact version, else the newest with that id. */
function scoringRubric(
  installed: readonly Rubric[],
  id: string | null,
  version: number | null,
): Rubric | null {
  if (!id) return null;
  const same = installed.filter((r) => r.id === id);
  return (
    same.find((r) => r.version === version) ??
    same.sort((a, b) => b.version - a.version)[0] ??
    null
  );
}

export function lastAnswerCard(
  db: AppDatabase,
  installed: readonly Rubric[],
): LastAnswerCard | null {
  const rows = db
    .select({
      id: attempts.id,
      questionId: attempts.questionId,
      score: attempts.overallScore,
      methodology: attempts.methodology,
      dims: attempts.dimensionScores,
      rubricId: attempts.rubricId,
      rubricVersion: attempts.rubricVersion,
      bad: attempts.bad,
      ugly: attempts.ugly,
      text: questions.text,
      category: questions.category,
    })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .where(
      and(
        eq(attempts.status, "scored"),
        isNotNull(attempts.overallScore),
        isNotNull(attempts.sessionId),
      ),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(TREND_WINDOW + 1)
    .all();
  const [last, ...earlier] = rows;
  if (!last || last.score === null) return null;

  const rubric = scoringRubric(installed, last.rubricId, last.rubricVersion);
  const order = new Map((rubric?.dimensions ?? []).map((d, i) => [d.key, i]));
  const dimensions = (last.dims ?? [])
    .filter((d) => typeof d.score === "number")
    .map((d) => ({
      key: d.key,
      name: rubric?.dimensions.find((r) => r.key === d.key)?.name ?? d.key,
      score: d.score,
    }))
    .sort(
      (a, b) =>
        a.score - b.score ||
        (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99),
    );

  const scores = earlier
    .map((r) => r.score)
    .filter((s): s is number => s !== null);
  const average = scores.length
    ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
    : null;

  const told = [...(last.ugly ?? []), ...(last.bad ?? [])]
    .map((s) => s.trim())
    .find(Boolean);
  const weakest = dimensions[0];
  const anchor =
    weakest && weakest.score < 5
      ? rubric?.dimensions.find((d) => d.key === weakest.key)?.anchors["5"]
      : undefined;
  const fix = told
    ? { text: told, from: "feedback" as const, dimension: null }
    : weakest && anchor
      ? { text: anchor, from: "rubric" as const, dimension: weakest.name }
      : null;

  return {
    attemptId: last.id,
    questionId: last.questionId,
    questionText: last.text,
    score: last.score,
    methodology: last.methodology ?? DEFAULT_METHODOLOGY,
    category: rubric?.category ?? last.category,
    dimensions,
    trend:
      average === null
        ? null
        : { average, count: scores.length, delta: last.score - average },
    fix,
  };
}

/** What a scored answer will show, before there is one: the default rubric's dimensions. */
export function rubricPreview(
  installed: readonly Rubric[],
  category: QuestionCategory = "behavioral",
  methodology: Methodology = DEFAULT_METHODOLOGY,
): {
  category: QuestionCategory;
  methodology: Methodology;
  dimensions: string[];
} | null {
  try {
    const rubric = getRubric(installed, category, { methodology });
    return {
      category,
      methodology,
      dimensions: rubric.dimensions.map((d) => d.name),
    };
  } catch {
    return null;
  }
}
