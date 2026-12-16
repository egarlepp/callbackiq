import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, questions } from "@/lib/db/schema";
import { endSession, startSession } from "@/lib/services/practice";
import { lastAnswerCard, rubricPreview } from "@/lib/services/last-answer";
import { loadRubrics } from "@/lib/rubrics";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const NOW = new Date("2026-12-15T18:00:00Z");
const installed = loadRubrics();

describe("Home's Last answer card", () => {
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let cleanup: () => void;
  let questionId: string;
  let sessionId: string;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    const { db } = ctx.database;
    questionId = db
      .insert(questions)
      .values({
        text: "Tell me about a launch that slipped.",
        category: "behavioral",
      })
      .returning({ id: questions.id })
      .get().id;
    sessionId = startSession(db, {});
    endSession(db, sessionId);
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  function score(
    overall: number,
    minutesAgo: number,
    extra: Partial<typeof attempts.$inferInsert> = {},
    session: string | null = sessionId,
  ) {
    ctx.database.db
      .insert(attempts)
      .values({
        questionId,
        sessionId: session,
        attemptNo: 1,
        status: "scored",
        overallScore: overall,
        transcript: "A synthetic answer.",
        createdAt: new Date(NOW.getTime() - minutesAgo * 60_000),
        rubricId: "behavioral",
        rubricVersion: 1,
        methodology: "classic",
        dimensionScores: [
          { key: "relevance", score: 4, rationale: "ok" },
          { key: "impact", score: 2, rationale: "thin" },
          { key: "structure", score: 2, rationale: "loose" },
        ],
        ...extra,
      })
      .run();
  }

  it("is null before any practice answer is scored, and previews the default rubric", () => {
    score(90, 1, {}, null); // imported from a transcript: not practice
    expect(lastAnswerCard(ctx.database.db, installed)).toBeNull();
    const preview = rubricPreview(installed);
    expect(preview).toMatchObject({
      category: "behavioral",
      methodology: "classic",
    });
    expect(preview?.dimensions).toContain("Impact and metrics");
  });

  it("names every dimension from the scoring rubric, weakest first, with the trend and the scorer's fix", () => {
    score(60, 50);
    score(70, 40);
    score(80, 5, {
      bad: ["Say what changed after the slip.", "Trim the setup."],
    });
    const card = lastAnswerCard(ctx.database.db, installed);
    expect(card).toMatchObject({
      score: 80,
      category: "behavioral",
      methodology: "classic",
      questionText: "Tell me about a launch that slipped.",
    });
    // Ties keep the rubric's own order: structure comes before impact in behavioral.v1.
    expect(card?.dimensions.map((d) => `${d.name} ${d.score}`)).toEqual([
      "Structure 2",
      "Impact and metrics 2",
      "Relevance 4",
    ]);
    expect(card?.trend).toEqual({ average: 65, count: 2, delta: 15 });
    expect(card?.fix).toEqual({
      text: "Say what changed after the slip.",
      from: "feedback",
      dimension: null,
    });
  });

  it("falls back to what a 5 looks like on the weakest dimension when the scorer gave no fix", () => {
    score(55, 5);
    const card = lastAnswerCard(ctx.database.db, installed);
    expect(card?.trend).toBeNull();
    expect(card?.fix?.from).toBe("rubric");
    expect(card?.fix?.dimension).toBe("Structure");
    expect(card?.fix?.text).toMatch(/Situation, Task, Action, Result/);
  });
});
