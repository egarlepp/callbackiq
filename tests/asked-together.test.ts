import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { askedTogether, questions, questionSources, sourceDocuments } from "@/lib/db/schema";
import { createJob, getJob } from "@/lib/services/jobs";
import { saveReview } from "@/lib/services/review";
import { attachRoundTranscript, roundRecaps } from "@/lib/services/round-prep";
import { linkQuestions } from "@/lib/services/question-links";
import { questionAnswers } from "@/lib/services/bank-answers";
import {
  acceptSuggestion,
  askedTogetherByQuestion,
  dismissSuggestion,
  linkAskedTogether,
  togetherChoices,
  togetherSuggestions,
  unlinkAskedTogether,
} from "@/lib/services/asked-together";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TRANSCRIPT = `Ana: How did you scale the team? And when scaling that quickly, what were you looking for, and what worried you day to day?
Me: The hiring bar changed most. I hired for discovery skills, and ramp time worried me, so every hire shadowed two deals first.
Ana: Why this role?
Me: I want to build again.`;

const SCALE = "How did you scale the team?";
const LOOKING = "When scaling that quickly, what were you looking for, and what worried you day to day?";
const WHY = "Why this role?";

const q = (question: string, answer: string) => ({ question, verbatim: question, answer, askedBy: "Ana Ruiz", category: "behavioral" as const, competencies: [], followUpOf: null, difficulty: 3 });
const keep = (text: string) => ({ include: true, text, category: "behavioral" as const, askedBy: "Ana Ruiz", mergeInto: null, combineWith: null });

describe("questions asked together", () => {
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

  /** Imports the transcript with the shared answer filed under the second question only, as an import often does. */
  async function imported() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Hiring manager", date: "2026-12-04", time: null, interviewers: [{ name: "Ana Ruiz", role: "Hiring manager" }], notes: null },
    });
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const docId = await attachRoundTranscript(ctx, roundId, { kind: "transcript", title: null, text: TRANSCRIPT, fileName: null, consentConfirmed: true });
    db.update(sourceDocuments)
      .set({
        status: "parsed",
        extraction: {
          questions: [q(SCALE, ""), q(LOOKING, "The hiring bar changed most. I hired for discovery skills, and ramp time worried me."), q(WHY, "I want to build again.")],
          interviewers: [{ name: "Ana Ruiz", title: null }],
        },
      })
      .where(eq(sourceDocuments.id, docId))
      .run();
    saveReview(ctx, docId, [keep(SCALE), keep(LOOKING), keep(WHY)]);
    const id = (text: string) => db.select().from(questions).where(eq(questions.text, text)).get()!.id;
    return { roleId, roundId, docId, scale: id(SCALE), looking: id(LOOKING), why: id(WHY) };
  }

  it("records the order each question was asked in on import, and lists the interview's questions in that order", async () => {
    const { db } = ctx.database;
    const { scale, looking, why, roundId } = await imported();
    const order = (id: string) => db.select().from(questionSources).where(eq(questionSources.questionId, id)).get()!.askedOrder;
    expect([order(scale), order(looking), order(why)]).toEqual([1, 2, 3]);
    // Saved out of order (same moment), the list still follows the recorded order.
    db.update(questionSources).set({ createdAt: new Date(0) }).where(eq(questionSources.questionId, why)).run();
    expect(roundRecaps(db, [roundId]).get(roundId)!.questions.map((x) => x.questionId)).toEqual([scale, looking, why]);
  });

  it("suggests the unanswered question with the answered one after it", async () => {
    const { db } = ctx.database;
    const { scale, looking, roundId } = await imported();
    const s = togetherSuggestions(db);
    expect([...s.keys()]).toEqual([scale]);
    expect(s.get(scale)).toMatchObject({ withQuestionId: looking, key: `round:${roundId}`, label: "Round 1 · Hiring manager" });
  });

  it("links askings in one interview and shows the one answer on each question, without moving it", async () => {
    const { db } = ctx.database;
    const { scale, looking, why, roundId } = await imported();
    const choices = togetherChoices(db);
    expect(choices.keys[scale]).toEqual([`round:${roundId}`]);
    expect(choices.labels[`round:${roundId}`]).toBe("Round 1 · Hiring manager");

    const groupId = linkAskedTogether(db, { questionIds: [scale, looking], key: `round:${roundId}` });
    const groups = askedTogetherByQuestion(db);
    expect(groups.get(scale)).toHaveLength(1);
    const g = groups.get(scale)![0]!;
    expect(g.id).toBe(groupId);
    expect(g.questions.map((x) => x.id)).toEqual([scale, looking]);
    expect(g.answers).toHaveLength(1);
    expect(g.answers[0]!.questionId).toBe(looking);
    expect(groups.get(looking)![0]!.id).toBe(groupId);
    expect(groups.has(why)).toBe(false);
    // Each question stays its own; the answer is still saved under the one it came with.
    expect(questionAnswers(db).get(scale)?.mine ?? []).toHaveLength(0);
    expect(questionAnswers(db).get(looking)!.mine).toHaveLength(1);
    // Once linked, it is no longer a suggestion.
    expect(togetherSuggestions(db).size).toBe(0);
    // The interview's question list carries the group.
    const recap = roundRecaps(db, [roundId]).get(roundId)!;
    expect(recap.questions.find((x) => x.questionId === scale)?.askedTogetherId).toBe(groupId);
  });

  it("joins a third question into the existing group and unlinks back to nothing", async () => {
    const { db } = ctx.database;
    const { scale, looking, why, roundId } = await imported();
    const first = linkAskedTogether(db, { questionIds: [scale, looking], key: `round:${roundId}` });
    const second = linkAskedTogether(db, { questionIds: [looking, why], key: `round:${roundId}` });
    expect(second).toBe(first);
    expect(askedTogetherByQuestion(db).get(scale)![0]!.questions).toHaveLength(3);

    unlinkAskedTogether(db, why, first);
    expect(askedTogetherByQuestion(db).get(scale)![0]!.questions).toHaveLength(2);
    unlinkAskedTogether(db, scale, first);
    expect(askedTogetherByQuestion(db).size).toBe(0);
    expect(db.select().from(askedTogether).all()).toHaveLength(0);
    expect(db.select().from(questionSources).all().every((s) => s.askedTogetherId === null)).toBe(true);
  });

  it("refuses an interview a question was not asked in", async () => {
    const { db } = ctx.database;
    const { scale } = await imported();
    const other = db.insert(questions).values({ text: "What is your management style?", category: "behavioral" }).returning({ id: questions.id }).get().id;
    expect(() => linkAskedTogether(db, { questionIds: [scale, other], key: "round:nope" })).toThrow(/asked in that interview/);
    expect(() => linkAskedTogether(db, { questionIds: [scale], key: "round:nope" })).toThrow(/at least two/);
  });

  it("accepts or dismisses a suggestion", async () => {
    const { db } = ctx.database;
    const { scale, looking } = await imported();
    const s = togetherSuggestions(db).get(scale)!;
    dismissSuggestion(db, s.sourceId);
    expect(togetherSuggestions(db).size).toBe(0);

    acceptSuggestion(db, s.sourceId, s.withSourceId);
    const g = askedTogetherByQuestion(db).get(scale)![0]!;
    expect(g.questions.map((x) => x.id).sort()).toEqual([scale, looking].sort());
    // Accepting clears the earlier "not together".
    expect(db.select().from(questionSources).where(eq(questionSources.id, s.sourceId)).get()!.notTogether).toBe(false);
  });

  it("drops a group that linking two wordings as one question leaves with one question", async () => {
    const { db } = ctx.database;
    const { scale, looking, roundId } = await imported();
    linkAskedTogether(db, { questionIds: [scale, looking], key: `round:${roundId}` });
    linkQuestions(db, { mainId: looking, otherIds: [scale] });
    expect(askedTogetherByQuestion(db).size).toBe(0);
  });
});
