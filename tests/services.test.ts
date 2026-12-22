import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import type { ExtractionResult } from "@/lib/ai/extract-questions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, questionSources, sourceDocuments } from "@/lib/db/schema";
import { getRubric, loadRubrics, type Rubric } from "@/lib/rubrics";
import { filterOptions, listQuestions } from "@/lib/services/bank";
import { findDuplicate, similarity } from "@/lib/services/dedup";
import { runExtraction } from "@/lib/services/extraction";
import {
  gradingCoverage,
  latestCalibration,
  listGradable,
  MIN_GRADED_ANSWERS,
  nextToGrade,
  runCalibration,
  saveHumanGrade,
  type GradableAnswer,
} from "@/lib/services/grading";
import { isCalibrated } from "@/lib/services/practice";
import { prepareReview, saveReview, type ReviewDecision } from "@/lib/services/review";
import { importSource, listSources, type ImportInput } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const rubrics = loadRubrics();

function fakeClient(outputs: unknown[] | ((body: { system: { text: string }[] }) => unknown)) {
  let i = 0;
  const parse = vi.fn(async (body: { system: { text: string }[] }) => {
    const parsed = typeof outputs === "function" ? outputs(body) : outputs[i++];
    if (parsed instanceof Error) throw parsed;
    return { stop_reason: "end_turn", parsed_output: parsed, model: "claude-opus-5-5", usage };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse };
}

const input = (over: Partial<ImportInput> = {}): ImportInput => ({
  title: "Fictional panel with Fernbrook",
  kind: "transcript",
  text: "Priya: Tell me about a time you aligned teams.\nSam: At Halcyon Freight I pulled dispute data...",
  fileName: "panel.md",
  company: "Fernbrook Logistics",
  role: "Operations Lead",
  interviewDate: "2026-10-01",
  interviewers: ["Priya Okafor"],
  consentConfirmed: true,
  ...over,
});

const extraction: ExtractionResult = {
  interviewers: [{ name: "Priya Okafor", title: "VP Operations" }],
  candidateQuestions: [],
  couldHaveAsked: [],
  questions: [
    {
      question: "Tell me about a time you aligned several teams on a decision.",
      verbatim: "Tell me about a time you aligned teams.",
      answer: "At Halcyon Freight I pulled dispute data per region and got three leads to agree.",
      askedBy: "Priya Okafor",
      category: "behavioral",
      competencies: ["stakeholder management"],
      followUpOf: null,
      difficulty: 3,
      context: "We merged two regions last year and the teams still argue about priorities.",
    },
    {
      question: "What data did you use?",
      verbatim: "What data?",
      answer: "",
      askedBy: "Priya Okafor",
      category: "behavioral",
      competencies: [],
      followUpOf: 0,
      difficulty: 2,
      context: "",
    },
  ],
};

const keep = (r: { extracted: { question: string; category: ExtractionResult["questions"][number]["category"]; askedBy: string | null }; duplicate: { id: string } | null }): ReviewDecision => ({
  include: true,
  text: r.extracted.question,
  category: r.extracted.category,
  askedBy: r.extracted.askedBy,
  mergeInto: r.duplicate?.id ?? null,
});

describe("question dedup", () => {
  it("scores rewordings of the same question as similar and different questions as not", () => {
    expect(similarity("Why do you want to join Fernbrook?", "Why do you want to join Fernbrook")).toBe(1);
    expect(similarity("How do you hire sales engineers?", "How did you go about hiring sales engineers?")).toBeGreaterThan(0.6);
    expect(similarity("How do you hire sales engineers?", "What is your desk setup like?")).toBeLessThan(0.2);
  });

  it("returns the best match above the threshold", () => {
    const match = findDuplicate("How do you hire sales engineers?", [
      { id: "a", text: "What is your desk setup like?" },
      { id: "b", text: "How did you go about hiring sales engineers?" },
    ]);
    expect(match?.id).toBe("b");
    expect(findDuplicate("Completely unrelated", [{ id: "a", text: "Home lab" }])).toBeNull();
  });
});

describe("import, extraction, review and grading", () => {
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

  it("rejects an import without consent or text", async () => {
    await expect(importSource(ctx, input({ consentConfirmed: false as true }))).rejects.toThrow();
    await expect(importSource(ctx, input({ text: "short" }))).rejects.toThrow();
    expect(listSources(ctx.database.db)).toHaveLength(0);
  });

  it("stores the source encrypted, then extraction fills the review", async () => {
    const id = await importSource(ctx, input());
    const doc = ctx.database.db.select().from(sourceDocuments).get();
    expect(doc?.fileId).toBeTruthy();
    expect((await ctx.files.read(doc!.fileId!)).toString("utf8")).toContain("Halcyon Freight");

    const { client, parse } = fakeClient([extraction]);
    expect(await runExtraction(ctx, client, id)).toEqual({ ok: true, questionCount: 2 });
    const body = (parse.mock.calls[0] as unknown as [{ messages: { content: string }[] }])[0];
    expect(body.messages[0]?.content).toContain("Company: Fernbrook Logistics");
    expect(body.messages[0]?.content).toContain("Known interviewers: Priya Okafor");
    expect(prepareReview(ctx.database.db, id)).toHaveLength(2);
  });

  it("records only an error code when extraction fails", async () => {
    const id = await importSource(ctx, input());
    const { client } = fakeClient([{ not: "valid" }]);
    expect(await runExtraction(ctx, client, id)).toEqual({ ok: false, code: "INVALID_OUTPUT" });
    expect(ctx.database.db.select().from(sourceDocuments).get()?.errorCode).toBe("INVALID_OUTPUT");
  });

  it("files reviewed questions with interviewer, role, follow-up and answer, then merges repeats", async () => {
    const first = await importSource(ctx, input());
    await runExtraction(ctx, fakeClient([extraction]).client, first);
    const review = prepareReview(ctx.database.db, first)!;
    const decisions = review.map(keep);
    decisions[1]!.include = false;
    expect(saveReview(ctx, first, decisions)).toEqual({ created: 1, merged: 0, answers: 1, combined: 0 });
    expect(prepareReview(ctx.database.db, first)).toBeNull();

    const second = await importSource(ctx, input({ title: "Second round", interviewers: [], role: "Head of Ops" }));
    await runExtraction(ctx, fakeClient([extraction]).client, second);
    const review2 = prepareReview(ctx.database.db, second)!;
    expect(review2[0]?.duplicate).not.toBeNull();
    expect(saveReview(ctx, second, review2.map(keep))).toEqual({ created: 1, merged: 1, answers: 1, combined: 0 });

    const bank = listQuestions(ctx.database.db);
    expect(bank).toHaveLength(2);
    const aligned = bank.find((q) => q.text.startsWith("Tell me"))!;
    expect(aligned.timesAsked).toBe(2);
    expect(aligned.answers).toBe(2);
    expect(aligned.askedBy).toEqual(["Priya Okafor"]);
    expect(aligned.roles).toEqual(["Head of Ops", "Operations Lead"]);

    const opts = filterOptions(ctx.database.db);
    const headOfOps = opts.roles.find((r) => r.title === "Head of Ops")!;
    expect(listQuestions(ctx.database.db, { roleId: headOfOps.id })).toHaveLength(2);
    expect(listQuestions(ctx.database.db, { category: "motivation" })).toHaveLength(0);
    expect(listQuestions(ctx.database.db, { search: "data did" })).toHaveLength(1);
  });

  it("validates grades against the rubric and gates calibration on the user's grades", async () => {
    const behavioral = getRubric(rubrics, "behavioral");
    // Fill the bank with enough distinct answered questions.
    for (let n = 0; n < MIN_GRADED_ANSWERS; n += 1) {
      const id = await importSource(ctx, input({ title: `Round ${n}` }));
      const q = structuredClone(extraction.questions[0]!);
      q.question = `Question number ${n} about topic${n} subject${n}?`;
      await runExtraction(ctx, fakeClient([{ interviewers: [], questions: [q] }]).client, id);
      saveReview(ctx, id, prepareReview(ctx.database.db, id)!.map((r) => ({ ...keep(r), mergeInto: null })));
    }
    const gradable = listGradable(ctx.database.db);
    expect(gradable).toHaveLength(MIN_GRADED_ANSWERS);

    const first = gradable[0]!.attemptId;
    expect(() => saveHumanGrade(ctx.database.db, rubrics, first, { relevance: 4 })).toThrow(/at least 2/);
    expect(() => saveHumanGrade(ctx.database.db, rubrics, first, { relevance: 4, made_up: 3 })).toThrow();
    expect(() => saveHumanGrade(ctx.database.db, rubrics, first, { relevance: 6, structure: 3 })).toThrow();

    const { client } = fakeClient(() => ({
      dimensions: behavioral.dimensions.map((d) => ({ key: d.key, score: 4, rationale: "r", fix: "f" })),
      redFlags: [],
    }));
    await expect(runCalibration(ctx, client, rubrics)).rejects.toThrow(/at least 10/);

    gradable.forEach((g, i) => {
      // Two answers are graded far from the scorer's 4s, so 8 of 10 agree.
      const relevance = i < 2 ? 1 : 5;
      saveHumanGrade(ctx.database.db, rubrics, g.attemptId, { relevance, specificity: 4 });
    });
    saveHumanGrade(ctx.database.db, rubrics, first, { relevance: 1, specificity: 4 }); // regrade replaces
    const run = await runCalibration(ctx, client, rubrics);
    expect(run.answerCount).toBe(10);
    expect(run.answerAgreement).toBeCloseTo(0.8);
    expect(run.passed).toBe(true);
    expect(run.disagreements).toHaveLength(2);
    expect(run.rubricResults).toEqual({ behavioral: { version: 1, answers: 10, agreement: 0.8, passed: true } });
    expect(run.skippedAnswers).toBe(0);
    expect(run.perDimension.specificity?.exact).toBe(1);
    const provenance = { methodology: "classic" as const, rubricVersion: 1, model: null };
    expect(isCalibrated(ctx.database.db, { ...provenance, rubricId: "behavioral" })).toBe(true);
    // A pass on behavioral answers says nothing about technical ones.
    expect(isCalibrated(ctx.database.db, { ...provenance, rubricId: "technical" })).toBe(false);
    expect(latestCalibration(ctx.database.db)?.id).toBe(run.id);
    expect(ctx.database.db.select().from(attempts).all().every((a) => a.status === "scored")).toBe(true);
  });

  it("grades the same answers under each methodology separately and calibrates them like for like", async () => {
    for (let n = 0; n < MIN_GRADED_ANSWERS; n += 1) {
      const id = await importSource(ctx, input({ title: `Method round ${n}` }));
      const q = structuredClone(extraction.questions[0]!);
      q.question = `Method question ${n} about area${n} theme${n}?`;
      await runExtraction(ctx, fakeClient([{ interviewers: [], questions: [q] }]).client, id);
      saveReview(ctx, id, prepareReview(ctx.database.db, id)!.map((r) => ({ ...keep(r), mergeInto: null })));
    }
    const { db } = ctx.database;
    expect(db.select({ context: questionSources.context }).from(questionSources).all()[0]?.context).toMatch(/merged two regions/);

    const gradable = listGradable(db);
    for (const g of gradable) {
      saveHumanGrade(db, rubrics, g.attemptId, { relevance: 4, structure: 4 });
      saveHumanGrade(db, rubrics, g.attemptId, { relevance: 4, headline: 2, engagement: 1 }, "demo");
    }
    expect(() => saveHumanGrade(db, rubrics, gradable[0]!.attemptId, { relevance: 4, structure: 4 }, "demo")).toThrow();
    expect(listGradable(db)[0]?.grades).toEqual({ relevance: 4, structure: 4 });
    expect(listGradable(db, "demo")[0]?.grades).toEqual({ relevance: 4, headline: 2, engagement: 1 });

    // A newer classic rubric that drops "structure" must not break grades made under v1.
    const v1 = getRubric(rubrics, "behavioral");
    const v2: Rubric = {
      ...structuredClone(v1),
      version: 2,
      dimensions: v1.dimensions.map((d) => (d.key === "structure" ? { ...d, key: "headline" } : d)),
    };
    const withV2 = [...rubrics, v2];
    const scorer = fakeClient((body) => {
      const system = body.system.map((b) => b.text).join("");
      const rubric = withV2.find((r) => system.includes(`Rubric: ${r.id} v${r.version}.`))!;
      return { dimensions: rubric.dimensions.map((d) => ({ key: d.key, score: 4, rationale: "r", fix: "f" })), redFlags: [] };
    }).client;

    const classic = await runCalibration(ctx, scorer, withV2);
    expect(classic.methodology).toBe("classic");
    expect(classic.rubricVersions).toEqual({ behavioral: 1 });
    expect(classic.passed).toBe(true);

    // Demo: headline is 2 points off (gated) on every answer; engagement is 3 off but not gated.
    const demo = await runCalibration(ctx, scorer, withV2, "demo");
    expect(demo.methodology).toBe("demo");
    expect(demo.answerAgreement).toBe(0);
    expect(demo.passed).toBe(false);
    expect(demo.perDimension.engagement?.agreement).toBe(0);

    // The demo run did not overwrite the classic score stored on each answer.
    expect(db.select().from(attempts).all().every((a) => a.rubricId === "behavioral" && a.methodology === "classic")).toBe(true);
    expect(latestCalibration(db)?.id).toBe(classic.id);
    expect(latestCalibration(db, "demo")?.id).toBe(demo.id);
    expect(demo.rubricResults?.behavioral_demo?.passed).toBe(false);
    expect(isCalibrated(db, { methodology: "demo", rubricId: "behavioral_demo", rubricVersion: 1, model: null })).toBe(false);

    // Regrading keeps the v1 rubric the answer was graded under, though v2 is newer.
    saveHumanGrade(db, withV2, gradable[0]!.attemptId, { relevance: 3, structure: 4 });
    expect(listGradable(db)[0]?.gradedRubric).toEqual({ id: "behavioral", version: 1 });

    // With v1 gone, its grades are left out and counted rather than stopping the run mid-way.
    const v2Only = [...rubrics.filter((r) => r.id !== "behavioral"), v2];
    await expect(runCalibration(ctx, scorer, v2Only)).rejects.toThrow(/9 more were graded under a rubric that is no longer installed/) // the regrade above came after the comparison, so it is not blind;
  });
});

describe("choosing what to grade next", () => {
  const answer = (attemptId: string, category: GradableAnswer["category"], graded: boolean): GradableAnswer => ({
    attemptId,
    question: attemptId,
    category,
    answer: "a",
    source: null,
    askedBy: null,
    context: null,
    grades: graded ? { relevance: 3, structure: 3 } : null,
    gradedRubric: graded ? { id: category, version: 1 } : null,
    blind: true,
    reviewed: false,
    modelScores: null,
  });

  it("takes an ungraded answer from the type with the fewest grades", () => {
    const answers = [
      answer("b1", "behavioral", true),
      answer("b2", "behavioral", true),
      answer("b3", "behavioral", false),
      answer("t1", "technical", true),
      answer("t2", "technical", false),
      answer("m1", "motivation", false),
    ];
    expect(nextToGrade(answers)?.attemptId).toBe("m1");
    expect(nextToGrade(answers, "m1")?.attemptId).toBe("t2");
    expect(nextToGrade(answers.filter((a) => a.grades !== null))).toBeUndefined();
    expect(gradingCoverage(answers).map((c) => [c.category, c.graded, c.total])).toEqual([
      ["motivation", 0, 1],
      ["technical", 1, 2],
      ["behavioral", 2, 3],
    ]);
  });
});
