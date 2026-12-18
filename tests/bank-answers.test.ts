import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { aiAnswers, answerLibrary, claudeUsage, facts, questions, sourceDocuments } from "@/lib/db/schema";
import {
  aiAnswerReadiness,
  deleteAiAnswer,
  estimateAiAnswerCost,
  ownAnswerFor,
  questionAnswers,
  saveAiAnswerToLibrary,
  writeAiAnswers,
} from "@/lib/services/bank-answers";
import { createJob, getJob } from "@/lib/services/jobs";
import { LibraryError } from "@/lib/services/library";
import { addFact } from "@/lib/services/profile";
import { saveReview } from "@/lib/services/review";
import { attachRoundTranscript } from "@/lib/services/round-prep";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const TRANSCRIPT = `Ana: Tell me about a deal you turned around.
Me: At Halcyon Freight I cut dispute resolution time from 9 to 4 days.
Ben: Why do you want this role?
Me: I want to lead a larger team.`;

type Body = { system: { text: string }[]; messages: { content: string }[] };

function fakeClient(answer: (body: Body) => unknown) {
  const bodies: Body[] = [];
  const parse = vi.fn(async (body: Body) => {
    bodies.push(body);
    const out = answer(body);
    if (out instanceof Error) throw out;
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: out };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), bodies, parse };
}

const cited = { sentences: [{ text: "I cut dispute time from 9 to 4 days.", factRefs: ["F1"], gap: null, framing: false, part: null }, { text: "My team grew to 40.", factRefs: [], gap: "team size", framing: false, part: null }] };

describe("Question bank answers", () => {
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

  // The job brief lists every question asked in the job's interviews, so match on the question block itself.
  const askedIn = (input: string) => input.split("</question>")[0] ?? "";

  async function bankFromTranscript() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Panel", date: "2026-12-04", time: null, interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }], notes: null },
    });
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const docId = await attachRoundTranscript(ctx, roundId, { kind: "transcript", title: null, text: TRANSCRIPT, fileName: null, consentConfirmed: true });
    db.update(sourceDocuments)
      .set({
        status: "parsed",
        extraction: {
          questions: [
            { question: "Tell me about a deal you turned around.", verbatim: "Tell me about a deal you turned around.", answer: "At Halcyon Freight I cut dispute resolution time from 9 to 4 days.", askedBy: "Ana Ruiz", category: "behavioral", competencies: [], followUpOf: null, difficulty: 3 },
            { question: "Why do you want this role?", verbatim: "Why do you want this role?", answer: "", askedBy: "Ana Ruiz", category: "motivation", competencies: [], followUpOf: null, difficulty: 2 },
          ],
          interviewers: [{ name: "Ana Ruiz", title: null }],
        },
      })
      .where(eq(sourceDocuments.id, docId))
      .run();
    saveReview(ctx, docId, [
      { include: true, text: "Tell me about a deal you turned around.", category: "behavioral", askedBy: "Ana Ruiz", mergeInto: null },
      { include: true, text: "Why do you want this role?", category: "motivation", askedBy: "Ana Ruiz", mergeInto: null },
    ]);
    const ids = Object.fromEntries(db.select({ id: questions.id, text: questions.text }).from(questions).all().map((q) => [q.text, q.id]));
    const verified = addFact(db, { type: "metric", text: "Cut dispute resolution time from 9 to 4 days at Halcyon Freight" });
    // As a CV import leaves it: not verified.
    db.insert(facts).values({ type: "achievement", text: "UNVERIFIED-CV-LINE led a team of 40", verified: false }).run();
    return { roleId, docId, deal: ids["Tell me about a deal you turned around."]!, why: ids["Why do you want this role?"]!, verified };
  }

  it("lists your interview answers with the transcript they came from", async () => {
    const { db } = ctx.database;
    const { deal, why, docId } = await bankFromTranscript();
    const map = questionAnswers(db);
    expect(map.get(deal)?.mine).toEqual([expect.objectContaining({ kind: "interview", sourceDocId: docId, sourceTitle: "Panel transcript", text: "At Halcyon Freight I cut dispute resolution time from 9 to 4 days." })]);
    // An empty answer in the transcript is not shown as an answer.
    expect(map.get(why)?.mine ?? []).toEqual([]);
    expect(ownAnswerFor(map.get(deal)!.mine)?.kind).toBe("interview");
  });

  it("writes AI answers from verified facts only, with your answer and the job brief, and keeps unsupported claims as gaps", async () => {
    const { db } = ctx.database;
    const { deal, why, roleId, verified } = await bankFromTranscript();
    const fake = fakeClient(() => cited);
    const r = await writeAiAnswers(db, fake.client, [deal, why, "no-such-question"], { methodology: "classic" });
    expect(r).toMatchObject({ written: 2, failed: 0, skipped: 1, gaps: 2 });

    const system = fake.bodies[0]!.system[0]!.text;
    expect(system).toContain("Cut dispute resolution time");
    expect(system).not.toContain("UNVERIFIED-CV-LINE");
    const dealInput = fake.bodies.map((b) => b.messages[0]!.content).find((c) => askedIn(c).includes("deal you turned around"))!;
    expect(dealInput).toContain("At Halcyon Freight I cut dispute resolution time");
    expect(dealInput).toContain("<job_context>");
    const whyInput = fake.bodies.map((b) => b.messages[0]!.content).find((c) => askedIn(c).includes("Why do you want"))!;
    expect(whyInput).toContain("No answer yet");

    const row = db.select().from(aiAnswers).where(eq(aiAnswers.questionId, deal)).get()!;
    expect(row).toMatchObject({ methodology: "classic", roleId, factCount: 1, model: "claude-opus-5-5" });
    expect(row.basedOnAttemptId).not.toBeNull();
    expect(row.answer[0]).toMatchObject({ factIds: [verified], gap: null });
    expect(row.answer[1]).toMatchObject({ factIds: [], gap: "team size" });
    expect(aiAnswerReadiness(db)).toMatchObject({ verifiedFacts: 1, unverifiedFacts: 1, answered: { classic: expect.arrayContaining([deal, why]), demo: [] } });
  });

  it("skips questions that already have one when asked, replaces them otherwise, and counts failures", async () => {
    const { db } = ctx.database;
    const { deal, why } = await bankFromTranscript();
    await writeAiAnswers(db, fakeClient(() => cited).client, [deal]);
    const skip = fakeClient(() => cited);
    expect(await writeAiAnswers(db, skip.client, [deal, why], { skipExisting: true })).toMatchObject({ written: 1, skipped: 1 });
    expect(skip.parse).toHaveBeenCalledTimes(1);

    const again = fakeClient((b) => (askedIn(b.messages[0]!.content).includes("deal") ? { sentences: [{ text: "Here's how.", factRefs: [], gap: null, framing: true, part: null }] } : new Error("boom")));
    expect(await writeAiAnswers(db, again.client, [deal, why])).toMatchObject({ written: 1, failed: 1 });
    expect(db.select().from(aiAnswers).where(eq(aiAnswers.questionId, deal)).get()!.answer.map((s) => s.text)).toEqual(["Here's how."]);
    // Demo answers sit beside classic ones.
    await writeAiAnswers(db, fakeClient(() => cited).client, [deal], { methodology: "demo" });
    expect(questionAnswers(db).get(deal)?.ai.map((a) => a.methodology)).toEqual(["classic", "demo"]);
  });

  it("saves an AI answer to My best answers as a draft, never over a verified one, and deletes it", async () => {
    const { db } = ctx.database;
    const { deal } = await bankFromTranscript();
    await writeAiAnswers(db, fakeClient(() => cited).client, [deal]);
    const ai = questionAnswers(db).get(deal)!.ai[0]!;
    const entryId = saveAiAnswerToLibrary(db, ai.id);
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, entryId)).get()).toMatchObject({ status: "draft", origin: "ai", questionId: deal });
    expect(questionAnswers(db).get(deal)?.best).toEqual([expect.objectContaining({ id: entryId, origin: "ai", gaps: 1 })]);

    db.update(answerLibrary).set({ status: "verified" }).where(eq(answerLibrary.id, entryId)).run();
    expect(() => saveAiAnswerToLibrary(db, ai.id)).toThrow(LibraryError);

    expect(deleteAiAnswer(db, ai.id)).toBe(true);
    expect(questionAnswers(db).get(deal)?.ai).toEqual([]);
    // The best answer stays.
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, entryId)).get()?.status).toBe("verified");
  });

  it("estimates the cost per answer from recent runs, else from typical tokens", () => {
    const { db } = ctx.database;
    const guess = estimateAiAnswerCost(db, "claude-opus-5-5", 4000)!;
    expect(guess.basis).toBe("guess");
    // 2,500 input tokens at $4/M plus 3,000 output at $20/M.
    expect(guess.perQuestionUsd).toBeCloseTo(0.07, 3);
    expect(estimateAiAnswerCost(db, "unknown-model", 0)).toBeNull();

    for (const cost of [0.05, 0.07, 0.09]) {
      db.insert(claudeUsage).values({ feature: "bank-answer", model: "claude-opus-5-5", status: "ok", costUsd: cost, priceVersion: "x" }).run();
    }
    db.insert(claudeUsage).values({ feature: "score-answer", model: "claude-opus-5-5", status: "ok", costUsd: 5, priceVersion: "x" }).run();
    const measured = estimateAiAnswerCost(db, "claude-opus-5-5", 4000)!;
    expect(measured.basis).toBe("measured");
    expect(measured.perQuestionUsd).toBeCloseTo(0.07, 5);
  });
});
