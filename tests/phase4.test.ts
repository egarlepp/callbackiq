import type Anthropic from "@anthropic-ai/sdk";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError, ClaudeClient } from "@/lib/ai/client";
import { cleanFollowUp, debriefInput, resolveDebrief, type DebriefRequest } from "@/lib/ai/mock-interview";
import { mergeSources, researchInput } from "@/lib/ai/research-company";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import {
  answerLibrary,
  attempts,
  companies,
  practiceSessions,
  questions,
  researchBriefs,
  roleQuestionTargets,
  roles,
  sourceDocuments,
  type CitedSentence,
} from "@/lib/db/schema";
import { activeHref, groupLinks, headerLinks, isGroup, NAV, USER_MENU } from "@/components/nav";
import { inline, parseBlocks } from "@/components/plain-markdown";
import { loadRubrics } from "@/lib/rubrics";
import { listQuestions } from "@/lib/services/bank";
import { runExtraction } from "@/lib/services/extraction";
import {
  conversation,
  deliverySummary,
  ensureMockTurn,
  finishMock,
  followUpBudget,
  getMock,
  listMocks,
  planMock,
  skipMockTurn,
  startMock,
  submitMockAnswer,
  type PlanCandidate,
} from "@/lib/services/mock";
import { attachRecording, getAttemptView } from "@/lib/services/practice";
import { addFact } from "@/lib/services/profile";
import { importRecording, paragraphsFromWords, RecordingImportError } from "@/lib/services/recording-import";
import { addCompany, getCompanyResearch, listResearchCompanies, writeBrief } from "@/lib/services/research";
import { linkAnswerToStory, createStory, storyMap } from "@/lib/services/stories";
import type { SpeechTranscriber } from "@/lib/speech/adapter";
import { tempDir } from "@/lib/vault/temp";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const NOW = new Date("2026-12-10T12:00:00Z");
const rubrics = loadRubrics();

// ── Navigation ──────────────────────────────────────────────────────────────

describe("grouped navigation", () => {
  it("keeps the bar to six entries in working order and every page reachable once", () => {
    expect(NAV).toHaveLength(6);
    const hrefs = headerLinks().map((l) => l.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const href of ["/guide", "/import", "/profile", "/companies", "/questions", "/practice", "/mock", "/library", "/library/drill", "/progress", "/stories", "/patterns", "/next-round", "/rubrics", "/settings", "/cheat-sheets", "/questions-to-ask", "/thank-you-notes", "/lessons", "/jobs", "/jobs/calendar", "/jobs/offers"]) {
      expect(hrefs).toContain(href);
    }
    expect(NAV.filter(isGroup).map((g) => g.label)).toEqual(["Jobs", "Interviews", "Questions", "Calibrate", "Practice"]);
    for (const path of ["/grading", "/grading/review", "/rubrics/edit"]) expect(activeHref(path)).toBe("/rubrics");
    expect(USER_MENU.map((l) => l.href)).toEqual(["/profile", "/settings", "/guide"]);
  });

  it("orders each menu in working order", () => {
    const menu = (label: string) => NAV.filter(isGroup).find((g) => g.label === label)!.sections.map((s) => [s.title ?? "", s.items.map((i) => i.label)]);
    expect(menu("Jobs")).toEqual([["Your search", ["Jobs", "Companies", "Calendar invites", "Offers"]], ["Set up once", ["Roles"]]]);
    expect(menu("Interviews")).toEqual([
      ["Before the call", ["Questions to ask", "Cheat sheets"]],
      ["After the call", ["Imports", "Thank-you notes", "Lessons learned"]],
    ]);
    expect(menu("Questions")).toEqual([["What they ask", ["Question bank", "Categories", "Patterns"]], ["What you answer", ["My best answers", "Stories"]]]);
    expect(menu("Calibrate")).toEqual([["Where you stand", ["Story map", "Next round"]], ["Trust the scores", ["Scoring"]]]);
    expect(menu("Practice")).toEqual([["Easiest first", ["Drill", "Practice out loud", "Mock interview"]], ["How it's going", ["Progress"]]]);
  });

  it("keeps every menu hint short enough for one line", () => {
    for (const link of NAV.filter(isGroup).flatMap(groupLinks)) {
      expect(link.hint!.length, link.href).toBeLessThanOrEqual(42);
    }
  });

  it("gives every menu item an icon and a hint", () => {
    for (const link of [...NAV.filter(isGroup).flatMap(groupLinks), ...USER_MENU]) {
      expect(link.icon, link.href).toBeDefined();
      expect(link.hint, link.href).toBeTruthy();
    }
  });

  it("has a page for every link", () => {
    for (const { href } of headerLinks()) {
      const dir = path.join(process.cwd(), "src/app", href === "/" ? "" : href);
      expect(existsSync(path.join(dir, "page.tsx")), href).toBe(true);
    }
  });

  it("marks the most specific link active", () => {
    expect(activeHref("/")).toBe("/");
    expect(activeHref("/library/drill")).toBe("/library/drill");
    expect(activeHref("/library/abc")).toBe("/library");
    expect(activeHref("/mock/123")).toBe("/mock");
    expect(activeHref("/practice/attempts/1")).toBe("/practice");
    expect(activeHref("/nowhere")).toBeNull();
    expect(activeHref("/jobs/offers/practice/1")).toBe("/jobs/offers");
    expect(activeHref("/jobs/abc")).toBe("/jobs");
    // Imported is the second tab of Imports, with its own address.
    expect(activeHref("/sources")).toBe("/import");
    expect(activeHref("/sources/abc")).toBe("/import");
  });
});

// ── Mock planning ───────────────────────────────────────────────────────────

const cand = (id: string, category: PlanCandidate["category"], competencies: string[] = [], seenCount = 0): PlanCandidate => ({
  questionId: id,
  category,
  competencies,
  seenCount,
  rollingScore: null,
  dueAt: null,
});

describe("mock interview plan", () => {
  const pool = [
    cand("why", "motivation"),
    cand("b1", "behavioral", ["coaching"]),
    cand("b2", "behavioral", ["coaching"]),
    cand("b3", "behavioral", ["forecasting"]),
    cand("t1", "technical", ["discovery"]),
    cand("s1", "situational", ["hiring"]),
    cand("odd", "curveball"),
    cand("close", "closing"),
  ];

  it("opens with motivation, ends with the closing question and puts the curveball just before it", () => {
    const plan = planMock(pool, 6, NOW, () => 0);
    expect(plan).toHaveLength(6);
    expect(plan[0]).toBe("why");
    expect(plan.at(-1)).toBe("close");
    expect(plan.at(-2)).toBe("odd");
    expect(new Set(plan).size).toBe(6);
  });

  it("leaves the curveball out of a five-question mock", () => {
    const plan = planMock(pool, 5, NOW, () => 0);
    expect(plan).toHaveLength(5);
    expect(plan).not.toContain("odd");
  });

  it("spreads the core across competencies", () => {
    // Deterministic pseudo-random numbers, so the test is stable.
    let seed = 42;
    const rng = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
    const small = [cand("why", "motivation"), cand("close", "closing"), cand("b1", "behavioral", ["coaching"]), cand("b2", "behavioral", ["coaching"]), cand("b3", "behavioral", ["forecasting"])];
    const counts = { b2: 0, b3: 0 };
    for (let i = 0; i < 2000; i += 1) {
      const plan = planMock(small, 4, NOW, rng);
      if (plan.includes("b2")) counts.b2 += 1;
      if (plan.includes("b3")) counts.b3 += 1;
    }
    // Without spreading both would come up about two times in three; with it, the forecasting question wins clearly.
    expect(counts.b3).toBeGreaterThan(counts.b2 * 1.3);
  });

  it("fills missing kinds of question from the core and stops when the bank runs out", () => {
    const plan = planMock([cand("b1", "behavioral"), cand("b2", "behavioral"), cand("t1", "technical")], 6, NOW, () => 0.5);
    expect(plan.sort()).toEqual(["b1", "b2", "t1"]);
  });

  it("allows up to three follow-ups", () => {
    expect(followUpBudget(5)).toBe(3);
    expect(followUpBudget(8)).toBe(3);
  });
});

describe("mock interview AI helpers", () => {
  it("cleans follow-ups", () => {
    expect(cleanFollowUp(null)).toBeNull();
    expect(cleanFollowUp("  ok ")).toBeNull();
    expect(cleanFollowUp('"What was  your own part in that?"')).toBe("What was your own part in that?");
    expect(cleanFollowUp("x".repeat(400))?.length).toBe(300);
  });

  const req: DebriefRequest = {
    methodology: "classic",
    roleTitle: "SE Manager",
    company: "Fernbrook",
    competencies: ["Coaching", "Forecasting"],
    turns: [
      { attemptId: "a-1", question: "Why us?", answer: "Because…", isFollowUp: false, score: 70 },
      { attemptId: "a-2", question: "How do you coach?", answer: null, isFollowUp: false, score: null },
      { attemptId: "a-3", question: "What was your part?", answer: "I ran it.", isFollowUp: true, score: 55 },
    ],
  };

  it("labels turns by alias and marks follow-ups and skips", () => {
    const input = debriefInput(req);
    expect(input).toContain('<turn alias="A3" follow_up="true" score="55">');
    expect(input).toContain("Candidate: (skipped)");
    expect(input).toContain("Fernbrook");
  });

  it("maps aliases back to attempts and keeps only the role's competencies", () => {
    const out = resolveDebrief(
      {
        impression: " Solid. ",
        strengths: ["a", " ", "b"],
        fixes: ["1", "2", "3", "4"],
        competencies: [
          { name: "coaching", shown: "partial", answers: ["a3", "A9", "A3"], note: "Thin." },
          { name: "Invented", shown: "strong", answers: ["A1"], note: "x" },
        ],
      },
      req,
    );
    expect(out.impression).toBe("Solid.");
    expect(out.strengths).toEqual(["a", "b"]);
    expect(out.fixes).toHaveLength(3);
    expect(out.competencies).toEqual([
      { name: "Coaching", shown: "partial", attemptIds: ["a-3"], note: "Thin." },
      { name: "Forecasting", shown: "missing", attemptIds: [], note: "Not assessed." },
    ]);
  });
});

// ── Mock interview end to end ───────────────────────────────────────────────

interface FakeOpts {
  followUp?: string | null;
  followUpFails?: boolean;
  scoreFailsFor?: string;
}

function fakeClient(opts: FakeOpts = {}) {
  const systems: string[] = [];
  const parse = vi.fn(async (body: { system: { text: string }[]; messages: { content: string }[] }) => {
    const system = body.system[0]?.text ?? "";
    const input = body.messages[0]?.content ?? "";
    systems.push(system);
    const ok = (parsed_output: unknown) => ({ stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output });
    if (system.includes("Rubric: ")) {
      if (opts.scoreFailsFor && input.includes(opts.scoreFailsFor)) throw new Error("boom");
      const rubric = rubrics.find((r) => system.includes(`Rubric: ${r.id} v${r.version}.`))!;
      return ok({ dimensions: rubric.dimensions.map((d) => ({ key: d.key, score: 4, rationale: "Good.", fix: "More numbers." })), redFlags: [] });
    }
    if (system.includes("running a realistic mock interview")) {
      if (opts.followUpFails) throw new Anthropic_RateLimit();
      return ok({ followUp: opts.followUp ?? null, reason: "Probe the result." });
    }
    if (system.includes("debriefing a candidate")) {
      return ok({
        impression: "A2 was the strongest answer.",
        strengths: ["Clear headline in A1."],
        fixes: ["Quantify results.", "Shorter answers.", "Stronger close."],
        competencies: [{ name: "Coaching", shown: "strong", answers: ["A2"], note: "Good example." }],
      });
    }
    // Suggested answers.
    return ok({ sentences: [{ text: "I coached the team.", factRefs: [], gap: "Add a metric you verified.", framing: false, part: "headline" }] });
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse, systems };
}

/** Any non-AiError thrown by the SDK stand-in becomes an AiError("API_ERROR") in the client. */
class Anthropic_RateLimit extends Error {}

describe("mock interview", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let roleId: string;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    const { db } = ctx.database;
    const companyId = db.insert(companies).values({ name: "Fernbrook Analytics" }).returning({ id: companies.id }).get().id;
    roleId = db
      .insert(roles)
      .values({ companyId, title: "SE Manager", competencies: ["Coaching", "Forecasting"] })
      .returning({ id: roles.id })
      .get().id;
    const add = (text: string, category: "motivation" | "behavioral" | "closing", competencies: string[] = []) => {
      const id = db.insert(questions).values({ text, category, competencies }).returning({ id: questions.id }).get().id;
      db.insert(roleQuestionTargets).values({ roleId, questionId: id, relevance: 3, competencies }).run();
      return id;
    };
    add("Why Fernbrook?", "motivation");
    add("How do you coach a struggling engineer?", "behavioral", ["Coaching"]);
    add("How do you build a forecast?", "behavioral", ["Forecasting"]);
    add("Tell me about a hire that went wrong.", "behavioral", ["Coaching"]);
    add("What questions do you have for us?", "closing");
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("runs a whole interview: follow-up, skip, score, debrief", async () => {
    const { db } = ctx.database;
    const { client, systems } = fakeClient({ followUp: "What was your own part in that?" });
    const sessionId = startMock(db, { methodology: "classic", length: 5, targetRoleId: roleId }, { rng: () => 0, now: NOW });
    const mock = getMock(db, sessionId)!;
    expect(mock.plannedQuestions).toBe(5);
    expect(mock.maxFollowUps).toBe(3);
    expect(mock.role?.title).toBe("SE Manager");

    // Opener: answered, then a follow-up is asked.
    let turn = ensureMockTurn(db, sessionId);
    expect(turn.kind).toBe("turn");
    const openerId = turn.kind === "turn" ? turn.attemptId : "";
    expect(getAttemptView(db, openerId)?.question.text).toBe("Why Fernbrook?");
    expect(ensureMockTurn(db, sessionId)).toEqual(turn);
    expect(await submitMockAnswer(ctx, client, openerId, "Because your analytics platform fits my background.")).toEqual({ followUp: true });
    turn = ensureMockTurn(db, sessionId);
    const followId = turn.kind === "turn" ? turn.attemptId : "";
    const follow = db.select().from(attempts).where(eq(attempts.id, followId)).get()!;
    expect(follow.followUpOfAttemptId).toBe(openerId);
    expect(getAttemptView(db, followId)?.question.text).toBe("What was your own part in that?");
    // Follow-ups never reach the bank.
    expect(listQuestions(db).map((q) => q.text)).not.toContain("What was your own part in that?");
    // A follow-up's answer gets no follow-up of its own.
    expect(await submitMockAnswer(ctx, client, followId, "I led the whole evaluation myself.")).toEqual({ followUp: false });

    // Second question skipped; the rest answered. The follow-up budget runs out after three.
    turn = ensureMockTurn(db, sessionId);
    await skipMockTurn(ctx, turn.kind === "turn" ? turn.attemptId : "");
    let answered = 0;
    for (;;) {
      turn = ensureMockTurn(db, sessionId);
      if (turn.kind === "finished") break;
      await submitMockAnswer(ctx, client, turn.attemptId, `My answer number ${answered} with enough words.`);
      answered += 1;
      expect(answered).toBeLessThan(20);
    }
    const followUps = db.select().from(attempts).where(eq(attempts.sessionId, sessionId)).all().filter((a) => a.followUpOfAttemptId);
    expect(followUps).toHaveLength(3);
    // The closing question is never followed up.
    const turns = conversation(db, sessionId);
    const closingIndex = turns.findIndex((t) => t.category === "closing");
    expect(turns[closingIndex + 1]).toBeUndefined();
    expect(turns[1]?.isFollowUp).toBe(true);

    const outcome = await finishMock(ctx, client, rubrics, sessionId, { now: NOW });
    expect(outcome.failed).toBe(0);
    const done = getMock(db, sessionId)!;
    expect(done.endedAt).not.toBeNull();
    expect(done.debrief?.impression).toContain("A2");
    expect(done.debrief?.competencies.map((c) => c.name)).toEqual(["Coaching", "Forecasting"]);
    expect(done.debrief?.competencies[0]?.attemptIds).toEqual([turns[1]?.attemptId]);
    expect(done.turns.filter((t) => t.status === "scored")).toHaveLength(done.turns.length - 1);
    expect(done.debrief?.overall).toBeGreaterThan(0);
    // The follow-up was scored against the exchange it followed.
    expect(systems.some((s) => s.includes("debriefing a candidate"))).toBe(true);
    expect(listMocks(db)[0]).toMatchObject({ id: sessionId, overall: done.debrief?.overall });
    // A finished mock cannot be finished again.
    await expect(finishMock(ctx, client, rubrics, sessionId)).rejects.toMatchObject({ code: "MOCK_ENDED" });
  });

  it("carries on without a follow-up when Claude fails or there is no key", async () => {
    const { db } = ctx.database;
    const sessionId = startMock(db, { length: 5 }, { rng: () => 0 });
    const turn = ensureMockTurn(db, sessionId);
    const id = turn.kind === "turn" ? turn.attemptId : "";
    expect(await submitMockAnswer(ctx, fakeClient({ followUpFails: true }).client, id, "A perfectly fine answer here.")).toEqual({ followUp: false });
    const next = ensureMockTurn(db, sessionId);
    expect(next.kind === "turn" && next.attemptId !== id).toBe(true);
    const nextId = next.kind === "turn" ? next.attemptId : "";
    expect(await submitMockAnswer(ctx, null, nextId, "Another answer with words.")).toEqual({ followUp: false });
  });

  it("keeps the debrief open for answers whose scoring failed, and finishes on retry", async () => {
    const { db } = ctx.database;
    const sessionId = startMock(db, { length: 5, followUps: false }, { rng: () => 0 });
    const t1 = ensureMockTurn(db, sessionId);
    await submitMockAnswer(ctx, null, t1.kind === "turn" ? t1.attemptId : "", "FAILME answer with several words.");
    const t2 = ensureMockTurn(db, sessionId);
    await submitMockAnswer(ctx, null, t2.kind === "turn" ? t2.attemptId : "", "A good answer with several words.");
    // Ending early: the unanswered third question is dropped.
    ensureMockTurn(db, sessionId);
    const first = await finishMock(ctx, fakeClient({ scoreFailsFor: "FAILME" }).client, rubrics, sessionId);
    expect(first).toEqual({ scored: 1, failed: 1 });
    let mock = getMock(db, sessionId)!;
    expect(mock.endedAt).toBeNull();
    expect(mock.debrief?.unscored).toHaveLength(1);
    expect(mock.turns).toHaveLength(2);
    const retry = await finishMock(ctx, fakeClient().client, rubrics, sessionId);
    expect(retry).toEqual({ scored: 1, failed: 0 });
    mock = getMock(db, sessionId)!;
    expect(mock.endedAt).not.toBeNull();
    expect(mock.debrief?.unscored).toEqual([]);
  });

  it("refuses a debrief with nothing answered, and a mock with too few questions", async () => {
    const { db } = ctx.database;
    const sessionId = startMock(db, { length: 5 }, { rng: () => 0 });
    await expect(finishMock(ctx, fakeClient().client, rubrics, sessionId)).rejects.toMatchObject({ code: "NOTHING_ANSWERED" });
    db.delete(questions).run();
    expect(() => startMock(db, { length: 5 })).toThrow(expect.objectContaining({ code: "TOO_FEW_QUESTIONS" }));
  });

  it("transcribes a recorded mock answer through the shared recording route", async () => {
    const { db } = ctx.database;
    const sessionId = startMock(db, { length: 5 }, { rng: () => 0 });
    const turn = ensureMockTurn(db, sessionId);
    const id = turn.kind === "turn" ? turn.attemptId : "";
    const result = await attachRecording(ctx, dir, fakeTranscriber("so um I joined because of the product"), id, {
      audio: Buffer.from("FAKE-AUDIO"),
      mimeType: "audio/webm",
      fileName: "answer.webm",
      clientDurationSeconds: 30,
      captions: null,
    });
    expect(result.source).toBe("whisper");
    const summary = deliverySummary(conversation(db, sessionId));
    expect(summary).toMatchObject({ spokenAnswers: 1, transcribers: ["fake transcriber"] });
    expect(db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId)).get()?.mode).toBe("mock");
  });
});

function fakeTranscriber(text: string, opts: { timed?: boolean } = {}): SpeechTranscriber {
  return {
    name: "fake transcriber",
    async transcribe(audioPath) {
      expect(await fs.readFile(audioPath, "utf8")).toMatch(/^FAKE-AUDIO/);
      const words = text.split(" ").map((word, i) => ({ word, startMs: i * 400 + (i >= 10 ? 3000 : 0), endMs: i * 400 + 300 + (i >= 10 ? 3000 : 0) }));
      return {
        text,
        words: opts.timed === false ? [] : words,
        audioSeconds: 30,
        timing: opts.timed === false ? "none" : "word",
        delivery: { wordCount: words.length, durationSeconds: 30, wordsPerMinute: 120, hesitationCount: 1, phraseFillerCount: 0, fillersPerMinute: 2, longPauses: opts.timed === false ? null : 1 },
      };
    },
  };
}

// ── Recorded interview import ───────────────────────────────────────────────

describe("recorded interview import", () => {
  it("starts a new paragraph at each long silence", () => {
    const words = [
      { word: "Tell", startMs: 0, endMs: 200 },
      { word: "me", startMs: 250, endMs: 400 },
      { word: "more", startMs: 450, endMs: 600 },
      { word: "?", startMs: 600, endMs: 610 },
      { word: "Sure", startMs: 2500, endMs: 2800 },
      { word: ".", startMs: 2800, endMs: 2810 },
    ];
    expect(paragraphsFromWords(words, "fallback")).toBe("Tell me more?\n\nSure.");
    expect(paragraphsFromWords([], " plain text ")).toBe("plain text");
  });

  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const meta = { title: "Panel", company: "Fernbrook", role: "SE Manager", interviewDate: null, interviewers: ["Priya"], consentConfirmed: true as const };
  const speech =
    "So tell me about a time you coached someone through a hard quarter please and then Sure I had an engineer who was missing every demo deadline so I sat with them weekly";

  it("encrypts the audio, transcribes it locally and stores a transcript source for extraction", async () => {
    const { docId } = await importRecording(ctx, dir, fakeTranscriber(speech), {
      audio: Buffer.from("FAKE-AUDIO-RECORDING"),
      mimeType: "audio/mp4",
      fileName: "panel.m4a",
      meta,
    });
    const { db } = ctx.database;
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc).toMatchObject({ kind: "transcript", format: "audio", status: "pending", interviewerHints: ["Priya"] });
    expect(doc.parsedText).toContain("\n\n");
    const raw = await fs.readFile(ctx.files.pathFor(doc.fileId!));
    expect(raw.includes(Buffer.from("FAKE-AUDIO-RECORDING"))).toBe(false);
    expect(readdirSync(tempDir(dir))).toEqual([]);

    // Extraction is told the transcript has no speaker labels.
    const inputs: string[] = [];
    const parse = vi.fn(async (body: { messages: { content: string }[] }) => {
      inputs.push(body.messages[0]?.content ?? "");
      return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: { questions: [], interviewers: [] } };
    });
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
    expect(await runExtraction(ctx, client, docId)).toEqual({ ok: true, questionCount: 0 });
    expect(inputs[0]).toContain("Source format: recording");
    expect(inputs[0]).toContain("no speaker labels");
  });

  it("refuses without a local model, a non-audio file, or near-silence, and leaves no file behind", async () => {
    const input = { audio: Buffer.from("FAKE-AUDIO"), mimeType: "audio/mpeg", fileName: "a.mp3", meta };
    await expect(importRecording(ctx, dir, null, input)).rejects.toMatchObject({ code: "NO_TRANSCRIBER" });
    await expect(importRecording(ctx, dir, fakeTranscriber(speech), { ...input, mimeType: "text/plain", fileName: "a.sh" })).rejects.toMatchObject({
      code: "AUDIO_TYPE",
    });
    await expect(importRecording(ctx, dir, fakeTranscriber("hello there", { timed: false }), input)).rejects.toBeInstanceOf(RecordingImportError);
    expect(ctx.database.db.select().from(sourceDocuments).all()).toHaveLength(0);
    const filesDir = path.join(dir, "files");
    expect(existsSync(filesDir) ? readdirSync(filesDir) : []).toEqual([]);
  });
});

// ── Story map ───────────────────────────────────────────────────────────────

describe("story map", () => {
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

  it("maps competencies to stories only, and finds gaps and single points of failure", () => {
    const { db } = ctx.database;
    const roleId = db
      .insert(roles)
      .values({
        title: "SE Manager",
        competencies: ["Coaching", "Forecasting", "Hiring", "Pricing"],
        jdAnalysis: {
          summary: "",
          competencies: [
            { name: "Coaching", weight: 3, evidence: "" },
            { name: "Forecasting", weight: 2, evidence: "" },
            { name: "Hiring", weight: 3, evidence: "" },
            { name: "Pricing", weight: 1, evidence: "" },
          ],
        },
      })
      .returning({ id: roles.id })
      .get().id;
    const metric = addFact(db, { type: "metric", text: "Raised technical win rate from 31% to 44% at Halcyon." });
    const q = (text: string, competencies: string[]) => {
      const id = db.insert(questions).values({ text, category: "behavioral" }).returning({ id: questions.id }).get().id;
      db.insert(roleQuestionTargets).values({ roleId, questionId: id, relevance: 3, competencies }).run();
      return id;
    };
    const coach = q("How do you coach?", ["coaching"]);
    const fc = q("How do you forecast?", ["Forecasting"]);
    const other = q("Tell me about a failure.", []);
    q("How do you hire?", ["Hiring"]);
    const sentence = (factIds: string[]): CitedSentence[] => [{ text: "x", factIds, gap: null, framing: false }];
    const a1 = db.insert(answerLibrary).values({ questionId: coach, answer: sentence([metric]), status: "verified" }).returning({ id: answerLibrary.id }).get().id;
    const a2 = db.insert(answerLibrary).values({ questionId: fc, answer: sentence([metric]), methodology: "demo" }).returning({ id: answerLibrary.id }).get().id;
    // Cites the same fact but tells no story: it is not on the map.
    db.insert(answerLibrary).values({ questionId: other, answer: sentence([metric]) }).run();

    const win = createStory(db, { title: "Raised technical win rate", situation: "s", task: "t", action: "a", result: "31% to 44%", factIds: [metric] });
    linkAnswerToStory(db, a1, win);
    linkAnswerToStory(db, a2, win);
    // Tagged by hand with a competency, told to no question yet.
    createStory(db, { title: "Pricing pilot with finance", competencies: ["pricing"] });
    createStory(db, { title: "Something unrelated" });

    const map = storyMap(db, roleId)!;
    expect(map.stories.map((s) => s.title)).toEqual(["Raised technical win rate", "Pricing pilot with finance"]);
    expect(map.stories[0]).toMatchObject({ competencies: ["Coaching", "Forecasting"], health: { health: "complete" } });
    expect(map.stories[1]).toMatchObject({ competencies: ["Pricing"], health: { health: "thin" }, answers: [] });
    expect(map.unmatched).toBe(1);
    expect(map.answersWithoutStory).toBe(1);
    expect(map.gaps).toEqual(["Hiring"]);
    expect(map.competencies.find((c) => c.name === "Hiring")?.suggestedQuestions.map((s) => s.text)).toEqual(["How do you hire?"]);
    expect(map.singlePoints).toEqual([{ storyId: win, competencies: ["Coaching", "Forecasting"] }]);
    expect(storyMap(db, crypto.randomUUID())).toBeNull();
  });
});

// ── Company research ────────────────────────────────────────────────────────

describe("company research", () => {
  it("sends only the company name and role title", () => {
    expect(researchInput({ company: " Fernbrook ", roleTitle: "SE Manager" })).toBe("Company: Fernbrook\nRole the candidate is interviewing for: SE Manager");
    expect(researchInput({ company: "Fernbrook", roleTitle: null })).toBe("Company: Fernbrook");
  });

  it("lists cited sources first and drops duplicates and non-web links", () => {
    const out = mergeSources(
      [{ title: "News", url: "https://news.example/a" }],
      [
        { title: "News again", url: "https://news.example/a" },
        { title: "", url: "https://fernbrook.example/about" },
        { title: "Bad", url: "javascript:alert(1)" },
      ],
    );
    expect(out).toEqual([
      { title: "News", url: "https://news.example/a", cited: true },
      { title: "https://fernbrook.example/about", url: "https://fernbrook.example/about", cited: false },
    ]);
  });

  it("renders the Markdown subset as text and refuses unsafe links", () => {
    expect(parseBlocks("## What they do\nThey sell.\nMore.\n\n- one\n- two\n1. q\n### Sub")).toEqual([
      { kind: "h2", text: "What they do" },
      { kind: "p", text: "They sell. More." },
      { kind: "ul", items: ["one", "two"] },
      { kind: "ol", items: ["q"] },
      { kind: "h3", text: "Sub" },
    ]);
    const nodes = inline("see [x](javascript:alert(1)) and <b>raw</b> **bold**");
    expect(nodes).toContain("x");
    expect(nodes.some((n) => typeof n === "string" && n.includes("<b>raw</b>"))).toBe(true);
  });

  function searchSdk(responses: Partial<Anthropic.Beta.BetaMessage>[]) {
    const create = vi.fn(async () => {
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      return { model: "claude-opus-5-5", usage: { ...usage, server_tool_use: { web_search_requests: 2 } }, ...next };
    });
    return { client: new ClaudeClient({ sdk: { beta: { messages: { create } } } as unknown as Anthropic }), create };
  }

  it("resumes a paused search, keeps citations and counts searches", async () => {
    const { client, create } = searchSdk([
      {
        stop_reason: "pause_turn",
        content: [
          { type: "text", text: "## What they do\n", citations: null },
          {
            type: "web_search_tool_result",
            tool_use_id: "t1",
            content: [{ type: "web_search_result", title: "About", url: "https://fernbrook.example/about", encrypted_content: "", page_age: null }],
          },
        ] as Anthropic.Beta.BetaContentBlock[],
      },
      {
        stop_reason: "end_turn",
        content: [
          {
            type: "text",
            text: "They sell analytics.",
            citations: [{ type: "web_search_result_location", url: "https://fernbrook.example/about", title: "About", cited_text: "", encrypted_index: "" }],
          },
        ] as Anthropic.Beta.BetaContentBlock[],
      },
    ]);
    const out = await client.generateWithWebSearch({ feature: "research-company", system: "s", input: "Company: Fernbrook", maxSearches: 5 });
    expect(out).toMatchObject({ text: "## What they do\nThey sell analytics.", searchCount: 4 });
    expect(out.cited).toEqual([{ url: "https://fernbrook.example/about", title: "About" }]);
    expect(create).toHaveBeenCalledTimes(2);
    const second = create.mock.calls[1] as unknown as [{ messages: { role: string }[]; tools: { type: string; max_uses: number }[] }];
    expect(second[0].messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(second[0].tools[0]).toMatchObject({ type: "web_search_20260318", max_uses: 5 });
  });

  it("throws on a refusal or an empty answer", async () => {
    await expect(searchSdk([{ stop_reason: "refusal", content: [] }]).client.generateWithWebSearch({ feature: "research-company", system: "s", input: "i", maxSearches: 1 })).rejects.toMatchObject({
      code: "REFUSED",
    });
    await expect(searchSdk([{ stop_reason: "end_turn", content: [] }]).client.generateWithWebSearch({ feature: "research-company", system: "s", input: "i", maxSearches: 1 })).rejects.toBeInstanceOf(
      AiError,
    );
  });

  it("stores a brief with its sources, newest first", async () => {
    const { dir, cleanup } = makeTempDir();
    const runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    try {
      await runtime.setup(PASSPHRASE, FAST_KDF);
      const { db } = runtime.require().database;
      const companyId = addCompany(db, " Fernbrook Analytics ");
      expect(addCompany(db, "Fernbrook Analytics")).toBe(companyId);
      const { client, create } = searchSdk([
        {
          stop_reason: "end_turn",
          content: [
            { type: "text", text: "## What they do\nAnalytics.", citations: [{ type: "web_search_result_location", url: "https://f.example/", title: "F", cited_text: "", encrypted_index: "" }] },
          ] as Anthropic.Beta.BetaContentBlock[],
        },
      ]);
      await writeBrief(db, client, companyId, null);
      const sent = JSON.stringify((create.mock.calls[0] as unknown as [{ messages: unknown }])[0].messages);
      expect(sent).toBe(JSON.stringify([{ role: "user", content: "Company: Fernbrook Analytics" }]));
      const research = getCompanyResearch(db, companyId)!;
      expect(research.briefs[0]).toMatchObject({ markdown: "## What they do\nAnalytics.", searchCount: 2, sources: [{ url: "https://f.example/", cited: true }] });
      expect(listResearchCompanies(db)[0]?.lastBriefAt).not.toBeNull();
      expect(db.select().from(researchBriefs).all()).toHaveLength(1);
    } finally {
      runtime.lock();
      cleanup();
    }
  });
});
