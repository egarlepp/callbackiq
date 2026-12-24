import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { practiceSessions, questions, type MockPressure } from "@/lib/db/schema";
import { loadRubrics } from "@/lib/rubrics";
import {
  considerCutIn,
  conversation,
  cutInPlan,
  ensureMockTurn,
  finishMock,
  getMock,
  startMock,
  submitMockAnswer,
  timeCutInLine,
  upcomingQuestion,
} from "@/lib/services/mock";
import { interviewerStyle } from "@/lib/services/mock-style";
import { getInterviewerVoice, readingVoice, setInterviewerVoice } from "@/lib/services/settings";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

const LONG = Array.from({ length: 12 }, () => "we looked at the renewal numbers").join(" ");

interface Seen {
  system: string;
  user: string;
}

describe("a mock under pressure", () => {
  let tmp: ReturnType<typeof makeTempDir>;
  let ctx: UnlockedContext;
  let seen: Seen[];
  let failInterrupt = false;

  /** Pushes back on everything, always cuts in, scores 70, and writes a debrief. */
  const client = () => {
    const parse = vi.fn(async (body: { system: unknown; messages: unknown }) => {
      const system = JSON.stringify(body.system);
      const user = JSON.stringify(body.messages);
      seen.push({ system, user });
      if (system.includes("tough but fair") && failInterrupt) throw new Error("offline");
      const reply = system.includes("tough but fair")
        ? { interrupt: "Let me stop you. What was the number?", reason: "Slow start." }
        : system.includes("running a realistic mock interview")
          ? { followUp: `Pushback number ${seen.length}?`, reason: "Vague." }
          : { impression: "Clear.", strengths: ["Calm"], fixes: ["Shorter"], competencies: [], underPressure: "Held up well." };
      return { stop_reason: "end_turn", model: "test", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 }, parsed_output: reply };
    });
    return new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
  };

  beforeEach(async () => {
    tmp = makeTempDir();
    seen = [];
    failInterrupt = false;
    const runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    for (const text of ["Why this role?", "Tell me about a hard renewal.", "How do you coach?", "How do you forecast?", "What did you miss last year?"])
      ctx.database.db.insert(questions).values({ text, category: "behavioral" }).run();
  });
  afterEach(() => tmp.cleanup());

  const begin = (pressure: MockPressure) => {
    const { db } = ctx.database;
    const id = startMock(db, { length: 5, pressure });
    const turn = ensureMockTurn(db, id);
    if (turn.kind === "finished") throw new Error("no turn");
    return { db, id, attemptId: turn.attemptId };
  };
  const nextAttempt = (id: string) => {
    const turn = ensureMockTurn(ctx.database.db, id);
    if (turn.kind === "finished") throw new Error("finished");
    return turn.attemptId;
  };

  it("pushes back twice on one answer when probing, once when standard", async () => {
    for (const [pressure, expected] of [["standard", 1], ["probing", 2]] as const) {
      const { db, id, attemptId } = begin(pressure);
      const c = client();
      const asked: boolean[] = [];
      let at = attemptId;
      for (let i = 0; i < 3; i++) {
        asked.push((await submitMockAnswer(ctx, c, at, `Answer number ${i} here.`)).followUp);
        at = nextAttempt(id);
      }
      const onFirst = conversation(db, id).filter((t) => t.followUpOf === attemptId);
      expect(onFirst).toHaveLength(expected);
      expect(asked.slice(0, expected).every(Boolean)).toBe(true);
      expect(asked[expected]).toBe(false);
    }
  });

  it("shows the second pushback what was already said on the topic", async () => {
    const { id, attemptId } = begin("probing");
    const c = client();
    await submitMockAnswer(ctx, c, attemptId, "First answer about renewals.");
    await submitMockAnswer(ctx, c, nextAttempt(id), "Second answer with detail.");
    expect(seen[1]?.user).toContain("First answer about renewals.");
  });

  it("waits 12 seconds at most for a follow-up, without a second try, and counts the slow ones", async () => {
    const { db, id, attemptId } = begin("probing");
    const real = Date.now;
    const parse = vi.fn(async (_body: unknown, _opts: unknown) => {
      const late = real() + 12_000;
      vi.spyOn(Date, "now").mockReturnValue(late);
      throw new Error("timed out");
    });
    try {
      const slow = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
      expect(await submitMockAnswer(ctx, slow, attemptId, "A fine answer here.")).toEqual({ followUp: false });
    } finally {
      vi.restoreAllMocks();
    }
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0]?.[1]).toEqual({ timeout: 12_000, maxRetries: 0 });
    expect(getMock(db, id)?.plan.slowReplies).toBe(1);
  });

  it("plans when a tough interviewer may cut in, and only a tough one", () => {
    const probing = begin("probing");
    expect(cutInPlan(probing.db, probing.attemptId, 90)).toBeNull();
    const tough = begin("tough");
    expect(cutInPlan(tough.db, tough.attemptId, 90)).toEqual({ checkAtSeconds: 36, time: { atSeconds: 105, line: timeCutInLine(tough.attemptId) } });
    // Too short an answer to judge halfway; only running over counts.
    expect(cutInPlan(tough.db, tough.attemptId, 30)?.checkAtSeconds).toBeNull();
    expect(upcomingQuestion(tough.db, tough.id)).toBeTruthy();
  });

  it("turns the interviewer's words into the follow-up, and leaves that answer unscored", async () => {
    const { db, id, attemptId } = begin("tough");
    const c = client();
    const line = await considerCutIn(ctx, c, attemptId, LONG, { seconds: 40, limitSeconds: 90 });
    expect(line).toBe("Let me stop you. What was the number?");
    // Offered but not said: nothing is used up.
    expect(getMock(db, id)?.plan.cutIns).toMatchObject([{ used: false }]);

    await submitMockAnswer(ctx, c, attemptId, LONG, { cutIn: { reason: "ai", atSeconds: 41.6 } });
    const turns = conversation(db, id);
    expect(turns[0]).toMatchObject({ cutShort: "ai" });
    expect(turns[1]).toMatchObject({ question: line, followUpOf: attemptId, status: "pending" });
    expect(getMock(db, id)?.plan.cutIns).toMatchObject([{ used: true, atSeconds: 42 }]);

    const calls = seen.length;
    await finishMock(ctx, c, loadRubrics(), id);
    const mock = getMock(db, id);
    expect(mock?.debrief?.underPressure).toBe("Held up well.");
    expect(mock?.turns[0]?.status).toBe("answered");
    // The only call is the debrief: the stopped answer was not sent for scoring.
    expect(seen.length - calls).toBe(1);
    expect(seen.at(-1)?.user).toContain("cut_short");
  });

  it("cuts in on time with a fixed line and no AI call, and stops after its budget", async () => {
    const { db, id, attemptId } = begin("tough");
    let at = attemptId;
    for (let i = 0; i < 2; i++) {
      await submitMockAnswer(ctx, null, at, LONG, { cutIn: { reason: "time", atSeconds: 106 } });
      const followUp = nextAttempt(id);
      expect(conversation(db, id).find((t) => t.attemptId === followUp)?.question).toBe(timeCutInLine(at));
      // An answer to an interruption is never interrupted.
      expect(cutInPlan(db, followUp, 90)).toBeNull();
      await submitMockAnswer(ctx, null, followUp, "The number was ten.");
      at = nextAttempt(id);
    }
    expect(cutInPlan(db, at, 90)).toBeNull();
    expect(seen).toHaveLength(0);
  });

  it("ignores a cut-in the interview never offered", async () => {
    const { db, id, attemptId } = begin("standard");
    await submitMockAnswer(ctx, null, attemptId, "A fine answer here.", { cutIn: { reason: "ai", atSeconds: 10 } });
    expect(conversation(db, id).filter((t) => t.isFollowUp)).toHaveLength(0);
  });

  it("lets the candidate talk when little was heard or the AI fails", async () => {
    const { db, id, attemptId } = begin("tough");
    const timing = { seconds: 40, limitSeconds: 90 };
    expect(await considerCutIn(ctx, client(), attemptId, "um, so", timing)).toBeNull();
    expect(seen).toHaveLength(0);
    failInterrupt = true;
    expect(await considerCutIn(ctx, client(), attemptId, LONG, timing)).toBeNull();
    expect(getMock(db, id)?.plan.cutIns ?? []).toEqual([]);
  });

  it("maps the picked style, and falls back to questions only", () => {
    expect(interviewerStyle("tough")).toEqual({ followUps: true, pressure: "tough" });
    expect(interviewerStyle("none")).toEqual({ followUps: false, pressure: "standard" });
    expect(interviewerStyle("")).toEqual({ followUps: false, pressure: "standard" });
    const { db } = ctx.database;
    const id = startMock(db, { length: 5, ...interviewerStyle("none") });
    expect(db.select({ plan: practiceSessions.plan }).from(practiceSessions).where(eq(practiceSessions.id, id)).get()?.plan?.maxFollowUps).toBe(0);
  });

  it("reads with the browser until the natural voice is downloaded, and keeps the pick", async () => {
    const { db } = ctx.database;
    expect(getInterviewerVoice(db)).toEqual({ source: "natural", voice: 7 });
    expect(await readingVoice(db, tmp.dir)).toBe("browser");
    expect(setInterviewerVoice(db, { source: "natural", voice: "2" })).toEqual({ source: "natural", voice: 2 });
    expect(getInterviewerVoice(db).voice).toBe(2);
    expect(() => setInterviewerVoice(db, { source: "natural", voice: 99 })).toThrow();
  });
});
