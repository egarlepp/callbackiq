import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import type { ExtractionResult } from "@/lib/ai/extract-questions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { humanGrades } from "@/lib/db/schema";
import { getRubric, loadRubrics } from "@/lib/rubrics";
import { runExtraction } from "@/lib/services/extraction";
import { listGradable, MIN_GRADED_ANSWERS, nextToGrade, runCalibration, saveHumanGrade, gradingCoverage } from "@/lib/services/grading";
import { prepareReview, saveReview } from "@/lib/services/review";
import {
  averageScores,
  changedKeys,
  deleteScoreReview,
  estimateScoreCost,
  listReviewable,
  listUnscored,
  nextToReview,
  reviewState,
  reviewSummary,
  saveScoreReview,
  scoreAllUnscored,
} from "@/lib/services/score-review";
import { importSource, type ImportInput } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const rubrics = loadRubrics();
const behavioral = getRubric(rubrics, "behavioral");

function fakeClient(outputs: unknown[] | ((body: { system: { text: string }[] }) => unknown)) {
  let i = 0;
  const parse = vi.fn(async (body: { system: { text: string }[] }) => {
    const parsed = typeof outputs === "function" ? outputs(body) : outputs[i++];
    if (parsed instanceof Error) throw parsed;
    return { stop_reason: "end_turn", parsed_output: parsed, model: "claude-opus-5-5", usage };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse };
}

const scoreAll4 = () => ({
  dimensions: behavioral.dimensions.map((d) => ({ key: d.key, score: 4, rationale: "Clear example.", fix: "Add a number." })),
  redFlags: [],
});

const input = (n: number): ImportInput => ({
  title: `Fictional round ${n} with Fernbrook`,
  kind: "transcript",
  text: "Priya: Tell me about a time you aligned teams.\nSam: At Halcyon Freight I pulled dispute data...",
  fileName: `round-${n}.md`,
  company: "Fernbrook Logistics",
  role: "Operations Lead",
  interviewDate: "2026-10-01",
  interviewers: ["Priya Okafor"],
  consentConfirmed: true,
});

const question = (n: number): ExtractionResult["questions"][number] => ({
  question: `Question number ${n} about topic${n} subject${n}?`,
  verbatim: `Question ${n}?`,
  answer: "At Halcyon Freight I pulled dispute data per region and got three leads to agree.",
  askedBy: "Priya Okafor",
  category: "behavioral",
  competencies: [],
  followUpOf: null,
  difficulty: 3,
  context: n === 0 ? "We merged two regions last year." : "",
});

async function importAnswers(ctx: UnlockedContext, count: number) {
  for (let n = 0; n < count; n += 1) {
    const id = await importSource(ctx, input(n));
    await runExtraction(ctx, fakeClient([{ interviewers: [], questions: [question(n)] }]).client, id);
    saveReview(
      ctx,
      id,
      prepareReview(ctx.database.db, id)!.map((r) => ({
        include: true,
        text: r.extracted.question,
        category: r.extracted.category,
        askedBy: r.extracted.askedBy,
        mergeInto: null,
      })),
    );
  }
}

describe("Score all and reviewing Claude's scores", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("scores every unscored interview answer and keeps going past a failure", async () => {
    await importAnswers(ctx, 3);
    const { db } = ctx.database;
    expect(listUnscored(db)).toHaveLength(3);
    expect(listReviewable(db)).toHaveLength(0);

    let call = 0;
    const { client, parse } = fakeClient(() => (call++ === 1 ? new Error("overloaded") : scoreAll4()));
    const outcome = await scoreAllUnscored(ctx, client, rubrics);
    expect(outcome).toEqual({ scored: 2, failed: 1 });
    expect(parse).toHaveBeenCalledTimes(3);
    expect(listUnscored(db)).toHaveLength(1);

    const list = listReviewable(db);
    expect(list).toHaveLength(2);
    expect(list.every((a) => a.origin === "interview" && a.rubric.id === "behavioral" && a.review === null)).toBe(true);
    expect(list[0]!.dimensions[0]!.rationale).toBe("Clear example.");
    // Demo-method answers are listed under Demo only.
    expect(listReviewable(db, "demo")).toHaveLength(0);

    // A second run picks up only the one that failed.
    const again = await scoreAllUnscored(ctx, fakeClient(() => scoreAll4()).client, rubrics);
    expect(again).toEqual({ scored: 1, failed: 0 });
    expect(listUnscored(db)).toHaveLength(0);
  });

  it("sends the interview's context with the answer", async () => {
    await importAnswers(ctx, 1);
    const { client, parse } = fakeClient(() => scoreAll4());
    await scoreAllUnscored(ctx, client, rubrics);
    expect(JSON.stringify(parse.mock.calls[0]![0])).toContain("We merged two regions last year.");
  });

  it("saves agreements and changes, rejects unknown dimensions and unscored answers", async () => {
    await importAnswers(ctx, 3);
    const { db } = ctx.database;
    const unscored = listUnscored(db)[0]!.attemptId;
    expect(() => saveScoreReview(db, unscored, { scores: {}, notes: {} })).toThrow(/not scored/);

    await scoreAllUnscored(ctx, fakeClient(() => scoreAll4()).client, rubrics);
    const [a, b, c] = listReviewable(db);
    const key = behavioral.dimensions[0]!.key;

    expect(() => saveScoreReview(db, a!.attemptId, { scores: { made_up: 3 }, notes: {} })).toThrow(/Unknown/);
    expect(() => saveScoreReview(db, a!.attemptId, { scores: { [key]: 6 }, notes: {} })).toThrow();
    expect(() => saveScoreReview(db, a!.attemptId, { scores: {}, notes: {} }, "demo")).toThrow(/not scored/);

    saveScoreReview(db, a!.attemptId, { scores: {}, notes: { [key]: "  " } });
    saveScoreReview(db, b!.attemptId, { scores: { [key]: 2 }, notes: { [key]: "No result given." } });

    const list = listReviewable(db);
    expect(list[0]!.attemptId).toBe(c!.attemptId); // waiting first
    const byId = new Map(list.map((x) => [x.attemptId, x]));
    const agreed = byId.get(a!.attemptId)!;
    expect(reviewState(agreed)).toBe("agreed");
    expect(agreed.review!.notes).toEqual({});
    expect(Object.keys(agreed.review!.scores)).toHaveLength(behavioral.dimensions.length);
    const changed = byId.get(b!.attemptId)!;
    expect(reviewState(changed)).toBe("changed");
    expect(changedKeys(changed.review!)).toEqual([key]);
    expect(changed.review!.notes[key]).toBe("No result given.");

    expect(reviewSummary(list)).toEqual({ scored: 3, waiting: 1, agreed: 1, changed: 1, waitingByType: [{ category: "behavioral", count: 1 }] });
    expect(nextToReview(list)?.attemptId).toBe(c!.attemptId);
    expect(nextToReview(list, c!.attemptId)).toBeUndefined();

    // Saving again replaces the review.
    saveScoreReview(db, b!.attemptId, { scores: {}, notes: {} });
    expect(reviewState(listReviewable(db).find((x) => x.attemptId === b!.attemptId)!)).toBe("agreed");
    deleteScoreReview(db, b!.attemptId);
    expect(reviewState(listReviewable(db).find((x) => x.attemptId === b!.attemptId)!)).toBe("waiting");
  });

  it("estimates the cost from typical token counts until scoring runs are logged", () => {
    const estimate = estimateScoreCost(ctx.database.db, "claude-opus-5-5");
    expect(estimate?.basis).toBe("guess");
    expect(estimate!.perAnswerUsd).toBeGreaterThan(0);
  });

  it("keeps the blind check blind: reviewed answers leave the queue and seen grades don't count", async () => {
    await importAnswers(ctx, MIN_GRADED_ANSWERS + 1);
    const { db } = ctx.database;
    const gradable = listGradable(db);
    const [reviewed, ...rest] = gradable;

    // Claude scores one answer, the user reviews it, then grades it anyway.
    const target = reviewed!.attemptId;
    await scoreAllUnscored(ctx, fakeClient(() => scoreAll4()).client, rubrics);
    saveScoreReview(db, target, { scores: {}, notes: {} });

    const listed = listGradable(db).find((g) => g.attemptId === target)!;
    expect(listed.reviewed).toBe(true);
    expect(nextToGrade(listGradable(db))?.attemptId).not.toBe(target);

    saveHumanGrade(db, rubrics, target, { relevance: 4, specificity: 4 });
    expect(db.select().from(humanGrades).all().find((g) => g.attemptId === target)?.blind).toBe(false);
    expect(gradingCoverage(listGradable(db))[0]!.graded).toBe(0);

    // Nine blind grades plus the seen one are not enough.
    rest.slice(0, MIN_GRADED_ANSWERS - 1).forEach((g) => saveHumanGrade(db, rubrics, g.attemptId, { relevance: 4, specificity: 4 }));
    const scorer = fakeClient(() => scoreAll4()).client;
    await expect(runCalibration(ctx, scorer, rubrics)).rejects.toThrow(/blind/);

    // The tenth blind grade is.
    saveHumanGrade(db, rubrics, rest[MIN_GRADED_ANSWERS - 1]!.attemptId, { relevance: 4, specificity: 4 });
    const run = await runCalibration(ctx, scorer, rubrics);
    expect(run.answerCount).toBe(MIN_GRADED_ANSWERS);
  });
});

describe("averageScores", () => {
  it("averages both sides over the same answers", () => {
    expect(
      averageScores([
        { claude: 80, you: 70 },
        { claude: 60, you: 60 },
        { claude: 90, you: null },
      ]),
    ).toEqual({ claude: 70, you: 65, count: 2 });
  });

  it("is null when nothing was reviewed", () => {
    expect(averageScores([])).toBeNull();
    expect(averageScores([{ claude: null, you: 50 }])).toBeNull();
  });
});
