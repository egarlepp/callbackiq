import type Anthropic from "@anthropic-ai/sdk";
import { promises as fs } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveAnalysis, type AnalysisOutput, type BankQuestionRef } from "@/lib/ai/analyze-job";
import { ClaudeClient } from "@/lib/ai/client";
import { resolveImportedAnswers } from "@/lib/ai/extract-answers";
import { DEFAULT_GAP, enforceStoredAnswer } from "@/lib/ai/suggest-answer";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, practiceSessions, questions, questionSources, roles, sourceDocuments, type CitedSentence } from "@/lib/db/schema";
import { bucketByWeek, weekStart } from "@/lib/services/analytics";
import {
  getAnswerImport,
  getLibraryEntry,
  getLibraryEntryDetails,
  LibraryError,
  listLibrary,
  nextDrill,
  nextDrillCard,
  rateDrill,
  runAnswerImport,
  saveAnswerImport,
  saveAttemptToLibrary,
  storeAnswersDocument,
  updateLibraryAnswer,
  verifyLibraryAnswer,
} from "@/lib/services/library";
import { ensureCurrentAttempt, pickWeight, startSession } from "@/lib/services/practice";
import { addFact, deleteFact, updateFact } from "@/lib/services/profile";
import { analyzeRole, getRoleTargeting, importJobDescription, listTargetRoles, updateRoleCompetencies, updateRoleCompetencyMarkdown } from "@/lib/services/targeting";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const NOW = new Date("2026-12-10T12:00:00Z");
const JD = `Senior Solutions Engineering Manager, Fernbrook Analytics.
You will lead a team of eight solutions engineers across North America, own technical win rates, partner with sales leadership on forecasting, and coach engineers on discovery and demos. Experience hiring and developing engineers is required.`;

/** A Claude stand-in that answers by which prompt it was sent. */
function fakeClient(outputs: { analysis?: AnalysisOutput; answers?: unknown }) {
  const calls: { system: string; input: string }[] = [];
  const parse = vi.fn(async (body: { system: { text: string }[]; messages: { content: string }[] }) => {
    const system = body.system[0]?.text ?? "";
    calls.push({ system, input: body.messages[0]?.content ?? "" });
    const parsed_output = system.includes("prepare for interviews for one specific role") ? outputs.analysis : outputs.answers;
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), calls };
}

// ── Pure helpers ────────────────────────────────────────────────────────────

describe("job analysis output", () => {
  const bank: BankQuestionRef[] = [
    { id: "q-lead", text: "How do you coach a struggling engineer?", category: "behavioral", competencies: ["coaching"] },
    { id: "q-why", text: "Why this company?", category: "motivation", competencies: [] },
  ];

  it("resolves aliases, keeps the best rating per question and maps competency names", () => {
    const out = resolveAnalysis(
      {
        company: " Fernbrook ",
        title: null,
        summary: "Leads SEs.",
        competencies: [
          { name: "Coaching", weight: 2, evidence: "coach engineers" },
          { name: "Team leadership", weight: 3, evidence: "lead a team of eight" },
          { name: "coaching", weight: 1, evidence: "duplicate" },
        ],
        relevantQuestions: [
          { ref: "q1", relevance: 2, competencies: ["COACHING", "made-up"] },
          { ref: "Q1", relevance: 3, competencies: ["Team leadership"] },
          { ref: "Q9", relevance: 3, competencies: [] },
        ],
        predictedQuestions: [
          { question: "How do you coach a struggling engineer?", category: "behavioral", competencies: [] },
          { question: "How have you raised technical win rates?", category: "behavioral", competencies: ["team leadership"] },
          { question: "How have you raised technical win rates?", category: "behavioral", competencies: [] },
        ],
      },
      bank,
    );
    expect(out.company).toBe("Fernbrook");
    expect(out.analysis.competencies.map((c) => c.name)).toEqual(["Team leadership", "Coaching"]);
    expect(out.relevant).toEqual([{ questionId: "q-lead", relevance: 3, competencies: ["Team leadership"] }]);
    expect(out.predicted).toEqual([{ question: "How have you raised technical win rates?", category: "behavioral", competencies: ["Team leadership"] }]);
  });
});

describe("stored-answer citation check", () => {
  const s = (over: Partial<CitedSentence>): CitedSentence => ({ text: "I did it.", factIds: [], gap: null, framing: false, ...over });

  it("drops citations of facts that are no longer verified and turns the claim into a gap", () => {
    const out = enforceStoredAnswer(
      [s({ text: "I grew the team to 23.", factIds: ["gone", "ok"] }), s({ text: "I cut churn 30%.", factIds: ["gone"], gap: "old note" })],
      new Set(["ok"]),
      "classic",
    );
    expect(out.sentences[0]).toEqual({ text: "I grew the team to 23.", factIds: ["ok"], gap: null, framing: false });
    expect(out.sentences[1]?.gap).toBe(DEFAULT_GAP);
    expect(out.droppedRefs).toBe(2);
    expect(out.gaps).toBe(1);
  });

  it("refuses framing that smuggles in a claim, and keeps parts only for Demo", () => {
    const out = enforceStoredAnswer([s({ text: "We hit 120% of plan.", framing: true, part: "headline" })], new Set(), "demo");
    expect(out.sentences[0]).toMatchObject({ framing: false, gap: DEFAULT_GAP, part: "headline" });
    expect(enforceStoredAnswer([s({ text: "Here is how.", framing: true, part: "how" })], new Set(), "classic").sentences[0]).toEqual({
      text: "Here is how.",
      factIds: [],
      gap: null,
      framing: true,
    });
  });
});

describe("imported answers", () => {
  it("matches bank questions by alias or exact wording and enforces citations", () => {
    const facts = [{ id: "fact-1", type: "metric", text: "Grew the SE team from 6 to 14." }];
    const bank: BankQuestionRef[] = [{ id: "q-a", text: "Tell me about building a team.", category: "behavioral", competencies: [] }];
    const items = resolveImportedAnswers(
      {
        items: [
          {
            question: "Tell me about building a team.",
            bankRef: null,
            category: "behavioral",
            sentences: [
              { text: "I grew the team from 6 to 14.", factRefs: ["F1"], gap: null, framing: false, part: null },
              { text: "Ramp time fell by a quarter.", factRefs: ["F7"], gap: null, framing: false, part: null },
            ],
          },
          { question: "Empty one", bankRef: "Q1", category: "behavioral", sentences: [] },
          { question: "Why us?", bankRef: "Q5", category: "motivation", sentences: [{ text: "Here's why.", factRefs: [], gap: null, framing: true, part: null }] },
        ],
      },
      "classic",
      facts,
      bank,
    );
    expect(items).toHaveLength(2);
    expect(items[0]?.matchedQuestionId).toBe("q-a");
    expect(items[0]?.answer.map((s) => s.factIds)).toEqual([["fact-1"], []]);
    expect(items[0]?.answer[1]?.gap).toBe(DEFAULT_GAP);
    expect(items[1]?.matchedQuestionId).toBeNull();
  });
});

describe("flashcard schedule", () => {
  const fresh = { drillEase: 2.5, drillDueAt: null, lastDrilledAt: null, drillCount: 0 };

  it("brings a missed card back in minutes and spaces out known ones", () => {
    expect(nextDrill(fresh, "again", NOW).drillDueAt.getTime() - NOW.getTime()).toBe(10 * 60_000);
    const good = nextDrill(fresh, "good", NOW);
    expect(good.drillDueAt.getTime() - NOW.getTime()).toBe(2 * 86_400_000);
    const later = nextDrill(good, "good", good.drillDueAt);
    expect(later.drillDueAt.getTime() - good.drillDueAt.getTime()).toBe(5 * 86_400_000);
    expect(later.drillCount).toBe(2);
    expect(nextDrill({ ...fresh, drillEase: 1.3 }, "again", NOW).drillEase).toBe(1.3);
  });
});

describe("delivery trends", () => {
  it("buckets by week with empty weeks, ignoring typed answers for delivery", () => {
    const row = (daysAgo: number, over: Partial<Parameters<typeof bucketByWeek>[0][number]> = {}) => ({
      createdAt: new Date(NOW.getTime() - daysAgo * 86_400_000),
      overallScore: 60,
      wordsPerMinute: 150,
      fillerCount: 4,
      longPauses: 1,
      durationSeconds: 120,
      transcriptSource: "whisper",
      ...over,
    });
    const weeks = bucketByWeek([row(0), row(1, { overallScore: 80, transcriptSource: "typed", wordsPerMinute: 999 }), row(14)], 4, NOW);
    expect(weeks).toHaveLength(4);
    expect(weeks[3]?.weekStart).toEqual(weekStart(NOW));
    expect(weeks[3]).toMatchObject({ answers: 2, averageScore: 70, wordsPerMinute: 150, fillersPerMinute: 2, durationSeconds: 120 });
    expect(weeks[2]?.answers).toBe(0);
    expect(weeks[2]?.averageScore).toBeNull();
    expect(weeks[1]?.answers).toBe(1);
  });
});

describe("picker weighting for a targeted role", () => {
  it("favors questions that test core competencies", () => {
    const base = { questionId: "q", seenCount: 0, rollingScore: null, dueAt: null };
    expect(pickWeight({ ...base, relevance: 3 }, NOW)).toBeGreaterThan(pickWeight({ ...base, relevance: 1 }, NOW));
    expect(pickWeight({ ...base, relevance: 1 }, NOW)).toBe(12);
  });
});

// ── End to end against an encrypted vault ───────────────────────────────────

describe("targeting and the library", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let qLead: string;
  let qWhy: string;
  let factTeam: string;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    const { db } = ctx.database;
    qLead = db.insert(questions).values({ text: "How do you coach a struggling engineer?", category: "behavioral", competencies: ["coaching"] }).returning().get().id;
    qWhy = db.insert(questions).values({ text: "Why this company?", category: "motivation" }).returning().get().id;
    for (const id of [qLead, qWhy]) db.insert(questionSources).values({ questionId: id }).run();
    factTeam = addFact(db, { type: "metric", text: "At Halcyon Freight, grew the SE team from 6 to 14." });
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const analysis: AnalysisOutput = {
    company: "Fernbrook Analytics",
    title: "Senior Solutions Engineering Manager",
    summary: "Runs the North America SE team.",
    competencies: [
      { name: "Team leadership", weight: 3, evidence: "lead a team of eight solutions engineers" },
      { name: "Coaching", weight: 2, evidence: "coach engineers on discovery and demos" },
    ],
    relevantQuestions: [{ ref: "Q1", relevance: 3, competencies: ["Coaching", "Team leadership"] }],
    predictedQuestions: [{ question: "How have you raised technical win rates?", category: "behavioral", competencies: ["Team leadership"] }],
  };

  it("imports a job description encrypted, analyzes it and targets practice at it", async () => {
    const { db } = ctx.database;
    const roleId = await importJobDescription(ctx, { role: "Senior SE Manager", company: "Fernbrook Analytics", text: JD, fileName: null });
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.roleId, roleId)).get()!;
    expect(doc.kind).toBe("job_description");
    const raw = await fs.readFile(ctx.files.pathFor(doc.fileId!));
    expect(raw.includes(Buffer.from("Fernbrook"))).toBe(false);

    const { client, calls } = fakeClient({ analysis });
    expect(await analyzeRole(ctx, client, roleId)).toEqual({ ok: true, competencies: 2, relevant: 1, predicted: 1 });
    expect(calls[0]?.input).toContain("Q1 [behavioral; coaching] How do you coach a struggling engineer?");
    expect(calls[0]?.input).toContain("lead a team of eight");

    const t = getRoleTargeting(db, roleId)!;
    expect(t.role.competencies).toEqual(["Team leadership", "Coaching"]);
    expect(t.questions.map((q) => [q.text, q.relevance, q.predicted])).toEqual([
      ["How do you coach a struggling engineer?", 3, false],
      ["How have you raised technical win rates?", 3, true],
    ]);
    const predicted = db.select().from(questions).where(eq(questions.text, "How have you raised technical win rates?")).get()!;
    expect(predicted.isSynthetic).toBe(true);
    expect(t.coverage.find((c) => c.name === "Team leadership")).toMatchObject({ weight: 3, questions: 2, practiced: 0 });
    expect(listTargetRoles(db)).toEqual([expect.objectContaining({ id: roleId, competencies: 2, questions: 2 })]);

    // Targeted practice only ever picks questions rated for the role, and records the role for scoring.
    const sessionId = startSession(db, { filters: { targetRoleId: roleId } });
    expect(db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId)).get()?.roleId).toBe(roleId);
    const picked = new Set<string>();
    for (const r of [0, 0.5, 0.99]) {
      db.delete(attempts).where(eq(attempts.sessionId, sessionId)).run();
      const cur = ensureCurrentAttempt(db, sessionId, { rng: () => r });
      if (cur.kind === "attempt") picked.add(db.select().from(attempts).where(eq(attempts.id, cur.attemptId)).get()!.questionId);
    }
    expect(picked.has(qWhy)).toBe(false);
    expect(picked.size).toBeGreaterThan(0);

    // Re-analysis replaces the ratings; the user's own competency edit sticks until then.
    updateRoleCompetencies(db, roleId, ["Coaching", " ", "Forecasting", "Coaching"]);
    expect(getRoleTargeting(db, roleId)!.coverage.map((c) => [c.name, c.questions])).toEqual([
      ["Coaching", 1],
      ["Forecasting", 0],
    ]);
    // The Markdown edit sets weights and evidence too; "Yours" carries none.
    updateRoleCompetencyMarkdown(db, roleId, "## Core\n- **Coaching**\n  > coach engineers on discovery\n\n## Yours\n- **Forecasting**");
    expect(getRoleTargeting(db, roleId)!.coverage.map((c) => [c.name, c.weight, c.evidence])).toEqual([
      ["Coaching", 3, "coach engineers on discovery"],
      ["Forecasting", null, null],
    ]);
    expect(() => updateRoleCompetencyMarkdown(db, roleId, "## Musts\n- **Coaching**")).toThrow(/isn't a heading/);
    const again = fakeClient({ analysis: { ...analysis, relevantQuestions: [], predictedQuestions: [] } });
    await analyzeRole(ctx, again.client, roleId);
    // The question predicted last time is now part of the bank the model sees.
    expect(again.calls[0]?.input).toContain("How have you raised technical win rates?");
    expect(getRoleTargeting(db, roleId)!.questions).toEqual([]);
    expect(db.select().from(roles).where(eq(roles.id, roleId)).get()?.analyzedModel).toBe("claude-opus-5-5");
  });

  function scoredAttempt(answer: CitedSentence[], methodology: "classic" | "demo" = "classic"): string {
    const { db } = ctx.database;
    const sessionId = startSession(db, { methodology });
    return db
      .insert(attempts)
      .values({ questionId: qLead, sessionId, attemptNo: 1, status: "scored", methodology, overallScore: 70, improvedAnswer: answer })
      .returning()
      .get().id;
  }

  it("saves a suggested answer, blocks verification while gaps remain, and flags it when a fact changes", () => {
    const { db } = ctx.database;
    const attemptId = scoredAttempt([
      { text: "I grew the team from 6 to 14.", factIds: [factTeam], gap: null, framing: false },
      { text: "Ramp time fell by three months.", factIds: [], gap: "a ramp-time fact", framing: false },
    ]);
    const entryId = saveAttemptToLibrary(db, attemptId);
    expect(() => verifyLibraryAnswer(db, entryId)).toThrow(LibraryError);
    expect(getLibraryEntry(db, entryId)?.entry.status).toBe("draft");

    // Citing a fact that is not verified does not count: it stays a gap.
    const ramp = addFact(db, { type: "metric", text: "At Halcyon Freight, cut SE ramp from 8 to 5 months." });
    updateFact(db, ramp, { type: "metric", text: "At Halcyon Freight, cut SE ramp from 8 to 5 months.", verified: false });
    const edit = (rampIds: string[]) => [
      { text: "I grew the team from 6 to 14.", factIds: [factTeam], gap: null, framing: false, part: null },
      { text: "Ramp time fell from 8 to 5 months.", factIds: rampIds, gap: null, framing: false, part: null },
      { text: "", factIds: [], gap: null, framing: false, part: null },
    ];
    expect(updateLibraryAnswer(db, entryId, edit([ramp])).gaps).toBe(1);
    updateFact(db, ramp, { type: "metric", text: "At Halcyon Freight, cut SE ramp from 8 to 5 months.", verified: true });
    expect(updateLibraryAnswer(db, entryId, edit([ramp])).gaps).toBe(0);
    verifyLibraryAnswer(db, entryId, NOW);
    expect(getLibraryEntry(db, entryId)?.entry).toMatchObject({ status: "verified", stale: false, verifiedAt: NOW });
    expect(getLibraryEntry(db, entryId)?.entry.answer).toHaveLength(2);

    // A second save into a verified slot needs an explicit replace.
    expect(() => saveAttemptToLibrary(db, attemptId)).toThrow(/already have a verified/);

    // Editing a cited fact flags the answer; re-verifying clears the flag.
    updateFact(db, factTeam, { type: "metric", text: "At Halcyon Freight, grew the SE team from 12 to 24.", verified: true });
    expect(listLibrary(db)[0]).toMatchObject({ id: entryId, stale: true, status: "verified" });
    verifyLibraryAnswer(db, entryId);
    expect(listLibrary(db)[0]?.stale).toBe(false);

    // Deleting a cited fact flags it too, and verification then fails on the new gap.
    deleteFact(db, ramp);
    expect(listLibrary(db)[0]?.stale).toBe(true);
    expect(() => verifyLibraryAnswer(db, entryId)).toThrow(/gap/);
    expect(getLibraryEntry(db, entryId)?.entry.status).toBe("draft");

    // The two methodologies keep separate slots.
    const demoAttempt = scoredAttempt([{ text: "I doubled the team.", factIds: [factTeam], gap: null, framing: false, part: "headline" }], "demo");
    const demoId = saveAttemptToLibrary(db, demoAttempt);
    expect(demoId).not.toBe(entryId);
    expect(getLibraryEntry(db, demoId)?.sibling?.id).toBe(entryId);
    expect(listLibrary(db, { methodology: "demo" })).toHaveLength(1);
  });

  it("loads several best answers at once with the same gaps and citations as their own page", () => {
    const { db } = ctx.database;
    const classic = saveAttemptToLibrary(
      db,
      scoredAttempt([
        { text: "I grew the team from 6 to 14.", factIds: [factTeam], gap: null, framing: false },
        { text: "Ramp time fell by three months.", factIds: [], gap: "a ramp-time fact", framing: false },
      ]),
    );
    const demo = saveAttemptToLibrary(db, scoredAttempt([{ text: "I doubled the team.", factIds: [factTeam], gap: null, framing: false, part: "headline" }], "demo"));
    const details = getLibraryEntryDetails(db, [classic, demo, classic, "missing"]);
    expect([...details.keys()].sort()).toEqual([classic, demo].sort());
    for (const id of [classic, demo]) {
      const one = getLibraryEntry(db, id);
      expect(details.get(id)).toMatchObject({ gaps: one?.gaps, citedFacts: one?.citedFacts });
      expect(details.get(id)?.entry.answer).toEqual(one?.entry.answer);
    }
    expect(details.get(classic)?.gaps).toBe(1);
    expect(details.get(demo)?.gaps).toBe(0);
    expect(getLibraryEntryDetails(db, [])).toEqual(new Map());
  });

  it("drills verified answers by due date", () => {
    const { db } = ctx.database;
    const entryId = saveAttemptToLibrary(db, scoredAttempt([{ text: "I grew the team from 6 to 14.", factIds: [factTeam], gap: null, framing: false }]));
    expect(nextDrillCard(db, {}, NOW)).toEqual({ kind: "done", nextDueAt: null, total: 0 });
    expect(nextDrillCard(db, { includeDrafts: true }, NOW)).toEqual({ kind: "card", entryId, due: 1 });
    verifyLibraryAnswer(db, entryId);
    expect(nextDrillCard(db, {}, NOW)).toMatchObject({ kind: "card", entryId });
    rateDrill(db, entryId, "good", NOW);
    expect(nextDrillCard(db, {}, NOW)).toEqual({ kind: "done", nextDueAt: new Date(NOW.getTime() + 2 * 86_400_000), total: 1 });
    expect(nextDrillCard(db, {}, new Date(NOW.getTime() + 3 * 86_400_000)).kind).toBe("card");
  });

  it("seeds the library from a document of model answers, as drafts with gaps marked", async () => {
    const { db } = ctx.database;
    const existing = saveAttemptToLibrary(db, scoredAttempt([{ text: "I grew the team from 6 to 14.", factIds: [factTeam], gap: null, framing: false }]));
    verifyLibraryAnswer(db, existing);
    const docId = await storeAnswersDocument(ctx, {
      title: "Synthetic playbook",
      text: "Q: How do you coach a struggling engineer?\nA: I grew my team from 6 to 14 and pair new hires with a mentor.\n\nQ: How do you run a forecast call?\nA: I ask for evidence, not adjectives.",
      fileName: null,
    });
    const { client, calls } = fakeClient({
      answers: {
        items: [
          {
            question: "How do you coach a struggling engineer?",
            bankRef: "Q1",
            category: "behavioral",
            sentences: [
              { text: "I grew my team from 6 to 14.", factRefs: ["F1"], gap: null, framing: false, part: null },
              { text: "I pair new hires with a mentor.", factRefs: [], gap: "a fact about mentoring", framing: false, part: null },
            ],
          },
          {
            question: "How do you run a forecast call?",
            bankRef: null,
            category: "situational",
            sentences: [{ text: "I ask for evidence, not adjectives.", factRefs: [], gap: null, framing: false, part: null }],
          },
        ],
      },
    });
    expect(await runAnswerImport(ctx, client, docId, "classic")).toEqual({ ok: true, answers: 2 });
    expect(calls[0]?.system).toContain("F1 [metric] At Halcyon Freight");
    expect(calls[0]?.system).toContain("Q1 How do you coach a struggling engineer?");

    const review = getAnswerImport(db, docId)!;
    expect(review.items.map((i) => [i.matchedQuestion?.id ?? null, i.existing, i.gaps])).toEqual([
      [qLead, "verified", 1],
      [null, null, 1],
    ]);
    const decisions = review.items.map((i) => ({ index: i.index, include: true, target: "matched" as const, category: i.category, replace: false }));
    expect(saveAnswerImport(db, docId, decisions)).toEqual({ saved: 1, skipped: 1, facts: 0, lessons: 0, upgrades: 0 });
    // The verified answer was left alone; the new question was added to the bank with a draft answer.
    expect(getLibraryEntry(db, existing)?.entry.status).toBe("verified");
    const added = listLibrary(db).find((e) => e.question === "How do you run a forecast call?")!;
    expect(added).toMatchObject({ status: "draft", origin: "imported", gaps: 1, category: "situational" });
    expect(db.select().from(questions).where(eq(questions.id, added.questionId)).get()?.isSynthetic).toBe(true);
    expect(() => saveAnswerImport(db, docId, decisions)).toThrow(LibraryError);
    expect(db.select().from(answerLibrary).all()).toHaveLength(2);
  });
});
