import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { synopsisInput } from "@/lib/ai/debrief-synopsis";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { askQuestions, companies, interviewRounds, roles, sourceDocuments } from "@/lib/db/schema";
import { callTiming, compareQuestions, readRoundOwnQuestions, couldHaveAskedFor, liveUse, markLiveUsed, questionMatchesFor, recordTranscriptAsks, setQuestionMatch } from "@/lib/services/after-call";
import { askedBackFor, saveAskedBack } from "@/lib/services/ask-library";
import type { RecapQuestion } from "@/lib/services/round-prep";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

const asked = (id: string, text: string): RecapQuestion => ({ questionId: id, text, category: "behavioral", askedBy: "Robin Hale", askedByRole: null, answer: null, attemptId: null, sourceDocId: null, best: null, sourceId: `s-${id}`, askedTogetherId: null });

describe("comparing likely questions with the ones asked", () => {
  const before = [
    { key: "a", question: "Tell me about a deal you lost.", questionId: "q1" },
    { key: "b", question: "How would you build the Solutions Engineering team here?", questionId: null },
    { key: "c", question: "Why this company?", questionId: null },
  ];

  it("matches the same bank question, the same wording and similar wording, and lists the rest as unexpected", () => {
    const cmp = compareQuestions(before, [asked("q1", "Walk me through a loss."), asked("q2", "How would you build the solutions engineering team?"), asked("q3", "What is your salary expectation?")]);
    expect(cmp.rows[0]?.asked.map((a) => [a.asked.questionId, a.level])).toEqual([["q1", "same"]]);
    expect(cmp.rows[1]?.asked[0]?.level).toBe("similar");
    expect(cmp.rows[2]?.asked).toEqual([]);
    expect(cmp.unexpected.map((q) => q.questionId)).toEqual(["q3"]);
    expect(cmp.cameUp).toBe(2);
  });

  it("lets the user's own pairing win in both directions", () => {
    const qs = [asked("q2", "How would you build the solutions engineering team?"), asked("q3", "What draws you to us?")];
    const cmp = compareQuestions(before, qs, [
      { askedId: "q2", before: null },
      { askedId: "q3", before: "why this company" },
    ]);
    expect(cmp.unexpected.map((q) => q.questionId)).toEqual(["q2"]);
    expect(cmp.rows[2]?.asked.map((a) => a.level)).toEqual(["attached"]);
  });
});

describe("debrief fill-in input", () => {
  it("tells Claude the booked length and the prepared questions", () => {
    const input = synopsisInput({ roundName: "Hiring manager", interviewers: [], documents: [{ title: "Call", text: "Hello." }], preparedQuestions: ["Where do deals stall?"], bookedMinutes: 45 });
    expect(input).toContain("booked for 45 minutes");
    expect(input).toContain("- Where do deals stall?");
  });
});

describe("after the call", () => {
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

  function seed() {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Northwind Ledger" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Director of Solutions Engineering" }).returning().get();
    const round = db
      .insert(interviewRounds)
      .values({ roleId: job.id, name: "Hiring manager", date: "2026-12-01", durationMinutes: 45, askQuestions: ["Where do security reviews stall most?", "What would make my first 90 days a success?"] })
      .returning()
      .get();
    return { job, round };
  }

  const extraction = {
    candidateQuestions: [
      { question: "Where do security reviews tend to stall?", answer: "Mostly with the regional IT leads.", answeredBy: "Robin Hale" },
      { question: "How big is the team today?", answer: "Six engineers.", answeredBy: null },
    ],
    couldHaveAsked: [
      { question: "What is behind the move to a pilot-first motion?", why: "Robin said pilots were new this year." },
      { question: "How big is the team right now today?", why: "Already asked." },
    ],
  };

  it("files the questions asked in the transcript under the prepared ones they match", () => {
    const { db } = ctx.database;
    const { round } = seed();
    expect(recordTranscriptAsks(db, round.id, extraction)).toBe(2);
    const rows = askedBackFor(db, round.id, ["Where do security reviews stall most?", "What would make my first 90 days a success?"]);
    expect(rows.map((r) => [r.question, r.asked, r.prepared, r.fromTranscript])).toEqual([
      ["Where do security reviews stall most?", true, true, true],
      ["What would make my first 90 days a success?", false, true, false],
      ["How big is the team today?", true, false, true],
    ]);
    expect(rows[0]?.askedAs).toBe("Where do security reviews tend to stall?");
    expect(rows[0]?.answer).toBe("Mostly with the regional IT leads.");
    expect(couldHaveAskedFor(db, round.id).map((c) => c.question)).toEqual(["What is behind the move to a pilot-first motion?"]);
  });

  it("keeps what the user wrote when the transcript is extracted again", () => {
    const { db } = ctx.database;
    const { job, round } = seed();
    recordTranscriptAsks(db, round.id, extraction);
    saveAskedBack(db, job.id, round.id, [
      { question: "Where do security reviews stall most?", asked: true, answer: "Legal, and it takes six weeks." },
      { question: "How big is the team today?", asked: true, answer: "Six engineers." },
    ]);
    recordTranscriptAsks(db, round.id, { candidateQuestions: [extraction.candidateQuestions[0]!], couldHaveAsked: [] });
    const rows = askedBackFor(db, round.id, ["Where do security reviews stall most?"]);
    expect(rows.map((r) => [r.question, r.answer])).toEqual([["Where do security reviews stall most?", "Legal, and it takes six weeks."]]);
    expect(couldHaveAskedFor(db, round.id)).toEqual([]);
  });

  it("marks a could-have-asked question that is already in the library", () => {
    const { db } = ctx.database;
    const { round } = seed();
    recordTranscriptAsks(db, round.id, extraction);
    db.insert(askQuestions).values({ text: "What is behind the move to a pilot-first motion?" }).run();
    expect(couldHaveAskedFor(db, round.id)[0]?.inLibrary).toBe(true);
  });

  it("reads the user's own questions from an interview's transcript on request", async () => {
    const { db } = ctx.database;
    const { job, round } = seed();
    const inputs: string[] = [];
    const parse = vi.fn(async (body: { messages: { content: string }[] }) => {
      inputs.push(body.messages[0]?.content ?? "");
      return { stop_reason: "end_turn", model: "claude-opus-5-5", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: extraction };
    });
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
    await expect(readRoundOwnQuestions(db, client, round.id)).rejects.toThrow(/Attach/);
    db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title: "Call", roleId: job.id, roundId: round.id, consentConfirmed: true, parsedText: "Robin Hale: Any questions?" }).run();
    expect(await readRoundOwnQuestions(db, client, round.id)).toBe(2);
    expect(inputs[0]).toContain("- Where do security reviews stall most?");
    expect(inputs[0]).toContain("Robin Hale: Any questions?");
    expect(askedBackFor(db, round.id, []).map((r) => r.question)).toContain("How big is the team today?");
  });

  it("stores and forgets a pairing, and refuses another job's interview", () => {
    const { db } = ctx.database;
    const { job, round } = seed();
    setQuestionMatch(db, job.id, round.id, "q9", "Why this company?");
    expect(questionMatchesFor(db, round.id)).toEqual([{ askedId: "q9", before: "why this company" }]);
    setQuestionMatch(db, job.id, round.id, "q9", null);
    expect(questionMatchesFor(db, round.id)).toEqual([{ askedId: "q9", before: null }]);
    setQuestionMatch(db, job.id, round.id, "q9", undefined);
    expect(questionMatchesFor(db, round.id)).toEqual([]);
    expect(() => setQuestionMatch(db, "nope", round.id, "q9", null)).toThrow();
  });

  it("records the first start of the Live timer only", () => {
    const { db } = ctx.database;
    const { job, round } = seed();
    expect(liveUse(db, round.id).used).toBe(false);
    markLiveUsed(db, job.id, round.id, new Date("2026-12-01T14:00:00Z"));
    markLiveUsed(db, job.id, round.id, new Date("2026-12-01T15:00:00Z"));
    expect(liveUse(db, round.id).startedAt?.toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });

  it("measures the call against its booked length", () => {
    const { db } = ctx.database;
    const { job, round } = seed();
    expect(callTiming(db, round.id)).toBeNull();
    db.insert(sourceDocuments)
      .values({
        kind: "transcript",
        format: "pasted",
        title: "Call",
        roleId: job.id,
        roundId: round.id,
        consentConfirmed: true,
        parsedText: "x",
        speakers: {
          labeledBy: "manual",
          speakers: [{ id: "s1", name: "You" }],
          parts: [
            { speaker: "s1", text: "Hello.", startMs: 0 },
            { speaker: "s1", text: "Goodbye.", startMs: 57 * 60_000 },
          ],
        },
      })
      .run();
    const t = callTiming(db, round.id);
    expect(t).toMatchObject({ actualMinutes: 57, exact: true, overMinutes: 12 });
    expect(t?.call?.minutes).toBe(45);
  });
});
