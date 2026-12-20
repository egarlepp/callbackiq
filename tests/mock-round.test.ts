import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { debriefInput } from "@/lib/ai/mock-interview";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, hiringSteps } from "@/lib/db/schema";
import { loadRubrics } from "@/lib/rubrics";
import { listQuestions } from "@/lib/services/bank";
import { addStep } from "@/lib/services/hiring-process";
import { createJob } from "@/lib/services/jobs";
import { conversation, ensureMockTurn, finishMock, getMock, listMocks, roundContextLine, submitMockAnswer } from "@/lib/services/mock";
import {
  CLOSING_PROMPT,
  mainPartIndex,
  partOfQuestion,
  partPrompt,
  partTimes,
  planRound,
  roundsToMock,
  startRoundMock,
  turnBudgetSeconds,
} from "@/lib/services/mock-round";
import { addRoundLine, parseAgendaText, RoundRequirementsError, saveAgenda } from "@/lib/services/round-requirements";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const rubrics = loadRubrics();
const agenda = (text: string) => parseAgendaText(text);

describe("planning a round", () => {
  it("puts each question in its part, a part with none as one spoken turn, and ends on your questions", () => {
    const parts = planRound({
      agenda: agenda("Introductions | 5\nCase presentation | 25 | you present | 1\nQuestions | 15 | they push back"),
      questions: [
        { id: "q1", part: 2 },
        { id: "q2", part: null },
        { id: "q3", part: 2 },
      ],
      minutes: null,
    });
    expect(parts.map((p) => p.name)).toEqual(["Introductions", "Case presentation", "Questions", "Your questions"]);
    expect(parts[0]?.turns).toEqual([{ kind: "prompt", text: expect.stringContaining("Let's start with introductions."), category: "motivation" }]);
    // A question in no part goes to the main part.
    expect(parts[1]?.turns).toEqual([{ kind: "question", id: "q2" }]);
    expect(parts[2]?.turns).toEqual([
      { kind: "question", id: "q1" },
      { kind: "question", id: "q3" },
    ]);
    expect(parts[3]?.turns).toEqual([{ kind: "prompt", text: CLOSING_PROMPT, category: "closing" }]);
  });

  it("uses the round's own closing part instead of adding one, and shares out the round's minutes", () => {
    const parts = planRound({
      agenda: agenda("Walkthrough\nDeep dive\nYour questions | 10"),
      questions: [{ id: "q1", part: 1 }],
      minutes: 60,
    });
    expect(parts).toHaveLength(3);
    expect(parts[2]?.turns[0]).toMatchObject({ kind: "prompt", category: "closing" });
    expect(parts.map((p) => p.minutes)).toEqual([25, 25, 10]);
  });

  it("with no agenda is the questions, then your questions; with nothing at all it is empty", () => {
    const parts = planRound({ agenda: [], questions: [{ id: "a", part: null }], minutes: 30 });
    expect(parts.map((p) => [p.name, p.turns.length, p.minutes])).toEqual([
      ["Questions", 1, 30],
      ["Your questions", 1, null],
    ]);
    expect(planRound({ agenda: [], questions: [], minutes: null })).toEqual([]);
  });

  it("picks the main part by rank, then length, then the first open part", () => {
    expect(mainPartIndex(agenda("A | 5\nB | 30 | | 1\nC | 40"))).toBe(1);
    expect(mainPartIndex(agenda("A | 5\nB | 30\nC | 40"))).toBe(2);
    expect(mainPartIndex(agenda("Q&A\nDemo"))).toBe(1);
    expect(mainPartIndex([])).toBe(-1);
  });

  it("words a part's opening from its name, note and minutes", () => {
    expect(partPrompt({ name: "Demo", minutes: 20, note: "show the reporting flow" }, false)).toBe(
      "Let's move on to demo. Show the reporting flow. You have about 20 minutes. Go ahead whenever you're ready.",
    );
    expect(turnBudgetSeconds({ minutes: 10, questionIds: ["a", "b"] })).toBe(300);
    expect(turnBudgetSeconds({ minutes: null, questionIds: ["a"] })).toBeNull();
    expect(turnBudgetSeconds({ minutes: 1, questionIds: ["a", "b", "c", "d"] })).toBe(30);
  });
});

function fakeClient() {
  const inputs: { system: string; input: string }[] = [];
  const parse = vi.fn(async (body: { system: { text: string }[]; messages: { content: string }[] }) => {
    const system = body.system[0]?.text ?? "";
    const input = body.messages[0]?.content ?? "";
    inputs.push({ system, input });
    const ok = (parsed_output: unknown) => ({ stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output });
    if (system.includes("Rubric: ")) {
      const rubric = rubrics.find((r) => system.includes(`Rubric: ${r.id} v${r.version}.`))!;
      return ok({ dimensions: rubric.dimensions.map((d) => ({ key: d.key, score: 3, rationale: "Fine.", fix: "More numbers." })), redFlags: [] });
    }
    if (system.includes("running a realistic mock interview")) return ok({ followUp: null, reason: "Complete." });
    if (system.includes("debriefing a candidate")) {
      return ok({
        impression: "The presentation in A1 carried the round.",
        strengths: ["A clear recommendation in A1."],
        fixes: ["Lead with the number.", "Shorter answers.", "Ask sharper questions."],
        competencies: [{ name: "A clear recommendation backed by numbers", shown: "partial", answers: ["A1"], note: "Numbers came late." }],
      });
    }
    return ok({ sentences: [{ text: "I set the plan.", factRefs: [], gap: "Add a metric you verified.", framing: false, part: "headline" }] });
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), inputs };
}

describe("a full mock of one round", () => {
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

  async function setup() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Northwind Ledger", role: "Director of Solutions Engineering" });
    const stepId = addStep(db, roleId, { kind: "case-study", name: "Case study", who: "VP of Sales" });
    saveAgenda(db, stepId, agenda("Presentation | 20 | you present | 1\nQuestions | 10 | they push back"));
    addRoundLine(db, stepId, "questions", "Why mid-market now?", "Questions");
    addRoundLine(db, stepId, "questions", "What would you cut from the plan?", "Questions");
    return { db, roleId, stepId };
  }

  it("runs the round's parts in order, scores only the questions and debriefs on what the round judges", async () => {
    const { db, roleId, stepId } = await setup();
    expect(roundsToMock(db).map((r) => [r.name, r.parts, r.questions])).toEqual([["Case study", 2, 2]]);
    const sessionId = startRoundMock(db, { stepId });
    // The round's questions reach the bank, marked as expected; the spoken prompts do not.
    const bank = listQuestions(db).map((q) => q.text);
    expect(bank).toEqual(expect.arrayContaining(["Why mid-market now?", "What would you cut from the plan?"]));
    expect(bank.some((t) => t.startsWith("Let's start with presentation"))).toBe(false);

    const mock = getMock(db, sessionId)!;
    const round = mock.plan.round!;
    expect(mock.role?.id).toBe(roleId);
    expect(round.parts.map((p) => [p.name, p.questionIds.length, p.minutes])).toEqual([
      ["Presentation", 1, 20],
      ["Questions", 2, 10],
      ["Your questions", 1, null],
    ]);
    expect(round.judged.length).toBeGreaterThan(0);
    expect(round.promptIds).toHaveLength(2);
    expect(mock.plannedQuestions).toBe(4);
    expect(partOfQuestion(mock.plan, round.parts[1]!.questionIds[0]!)).toMatchObject({ index: 1, budgetSeconds: 300 });

    const { client, inputs } = fakeClient();
    for (let i = 0; ; i += 1) {
      const turn = ensureMockTurn(db, sessionId);
      if (turn.kind === "finished") break;
      db.update(attempts).set({ durationSeconds: 60 * (i + 1) }).where(eq(attempts.id, turn.attemptId)).run();
      await submitMockAnswer(ctx, client, turn.attemptId, `My answer for turn ${i} with plenty of words.`);
      expect(i).toBeLessThan(10);
    }
    // The follow-up call is told which round this is and what it judges.
    const followUp = inputs.find((x) => x.system.includes("running a realistic mock interview"))!;
    expect(followUp.input).toContain('mock of one round: "Case study"');
    expect(followUp.input).toContain("It is with: VP of Sales.");
    expect(followUp.input).toContain("What this round judges:");

    const outcome = await finishMock(ctx, client, rubrics, sessionId);
    expect(outcome).toEqual({ scored: 2, failed: 0 });
    const done = getMock(db, sessionId)!;
    expect(done.endedAt).not.toBeNull();
    const scored = done.turns.filter((t) => t.status === "scored").map((t) => t.question);
    expect(scored).toEqual(["Why mid-market now?", "What would you cut from the plan?"]);
    expect(done.debrief?.competencies.map((c) => c.name)).toEqual(round.judged);
    const debriefCall = inputs.find((x) => x.system.includes("debriefing a candidate"))!;
    expect(debriefCall.input).toContain("Competencies (what this round judges");
    expect(partTimes(done.plan, done.turns).map((p) => [p.name, p.spokenSeconds, p.answered, p.turns])).toEqual([
      ["Presentation", 60, 1, 1],
      ["Questions", 120 + 180, 2, 2],
      ["Your questions", 240, 1, 1],
    ]);
    expect(listMocks(db)[0]).toMatchObject({ id: sessionId, round: "Case study" });
    expect(conversation(db, sessionId).at(-1)?.question).toBe(CLOSING_PROMPT);
  });

  it("refuses a round with nothing to rehearse, and leaves finished rounds off the list", async () => {
    const { db, roleId, stepId } = await setup();
    const empty = addStep(db, roleId, { kind: "recruiter-screen" });
    expect(() => startRoundMock(db, { stepId: empty })).toThrow(RoundRequirementsError);
    db.update(hiringSteps).set({ status: "done" }).where(eq(hiringSteps.id, stepId)).run();
    expect(roundsToMock(db)).toEqual([]);
  });

  it("keeps a bank mock's debrief input unchanged", () => {
    const base = {
      methodology: "classic" as const,
      roleTitle: "SE Manager",
      company: null,
      competencies: ["Coaching", "Forecasting"],
      turns: [{ attemptId: "a", question: "Q?", answer: "A.", isFollowUp: false, score: 50 }],
    };
    expect(debriefInput(base)).toContain("Competencies: Coaching, Forecasting");
    expect(debriefInput(base)).not.toContain("<round>");
    expect(roundContextLine({ questionIds: [], maxFollowUps: 0 })).toBeNull();
  });
});
