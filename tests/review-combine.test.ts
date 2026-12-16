import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, questions, questionSources, sourceDocuments } from "@/lib/db/schema";
import { createJob, getJob } from "@/lib/services/jobs";
import { combineTargets, joinCombined, saveReview } from "@/lib/services/review";
import { attachRoundTranscript } from "@/lib/services/round-prep";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TRANSCRIPT = `Ana: What's the largest team you've built?
Me: I built a solutions team from 8 to 60 at Kestrel Freight.
Ana: Did you say 60? How did you hire that fast?
Me: Yes. Two hiring pods and a shared interview kit.
Ana: And how did you keep quality up?
Me: A ramp plan with weekly demos.
Ana: Why this role?
Me: I want to build again.`;

const q = (question: string, answer: string, followUpOf: number | null) => ({
  question,
  verbatim: question,
  answer,
  askedBy: "Ana Ruiz",
  category: "behavioral" as const,
  competencies: [],
  followUpOf,
  difficulty: 3,
});

describe("combining follow-ups on transcript review", () => {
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

  async function parsedSource() {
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
            q("What's the largest team you've built?", "I built a solutions team from 8 to 60 at Kestrel Freight.", null),
            q("Did you say 60? How did you hire that fast?", "Yes. Two hiring pods and a shared interview kit.", 0),
            q("How did you keep quality up?", "A ramp plan with weekly demos.", 1),
            q("Why this role?", "I want to build again.", null),
          ],
          interviewers: [{ name: "Ana Ruiz", title: null }],
        },
      })
      .where(eq(sourceDocuments.id, docId))
      .run();
    return docId;
  }

  const keep = (text: string, combineWith: number | null = null) => ({ include: true, text, category: "behavioral" as const, askedBy: "Ana Ruiz", mergeInto: null, combineWith });

  it("saves a question and its follow-ups as one question with one answer, in order", async () => {
    const { db } = ctx.database;
    const docId = await parsedSource();
    const summary = saveReview(ctx, docId, [
      keep("What's the largest team you've built, and how did you scale it?"),
      keep("Did you say 60? How did you hire that fast?", 0),
      keep("How did you keep quality up?", 1),
      keep("Why this role?"),
    ]);
    expect(summary).toEqual({ created: 2, merged: 0, answers: 2, combined: 2 });
    const texts = db.select({ text: questions.text }).from(questions).all().map((r) => r.text).sort();
    expect(texts).toEqual(["What's the largest team you've built, and how did you scale it?", "Why this role?"]);

    const main = db.select().from(questions).where(eq(questions.text, "What's the largest team you've built, and how did you scale it?")).get()!;
    const answer = db.select().from(attempts).where(eq(attempts.questionId, main.id)).all();
    expect(answer).toHaveLength(1);
    expect(answer[0]!.transcript).toBe(
      "I built a solutions team from 8 to 60 at Kestrel Freight.\n\n(Follow-up: Did you say 60? How did you hire that fast?)\nYes. Two hiring pods and a shared interview kit.\n\n(Follow-up: How did you keep quality up?)\nA ramp plan with weekly demos.",
    );
    const sources = db.select().from(questionSources).where(eq(questionSources.questionId, main.id)).all();
    expect(sources).toHaveLength(1);
    expect(sources[0]!.verbatimSpan).toContain("How did you keep quality up?");
    expect(sources[0]!.followUpOfId).toBeNull();
  });

  it("keeps follow-ups separate unless asked, and points a separate follow-up at the combined question", async () => {
    const { db } = ctx.database;
    const docId = await parsedSource();
    saveReview(ctx, docId, [keep("What's the largest team you've built?"), keep("Did you say 60? How did you hire that fast?", 0), keep("How did you keep quality up?"), keep("Why this role?")]);
    const quality = db.select().from(questions).where(eq(questions.text, "How did you keep quality up?")).get()!;
    const main = db.select().from(questions).where(eq(questions.text, "What's the largest team you've built?")).get()!;
    const qualitySource = db.select().from(questionSources).where(eq(questionSources.questionId, quality.id)).get()!;
    const mainSource = db.select().from(questionSources).where(eq(questionSources.questionId, main.id)).get()!;
    // #3 followed #2, which now lives inside #1.
    expect(qualitySource.followUpOfId).toBe(mainSource.id);
  });

  it("refuses to combine into an unticked or later question", async () => {
    const docId = await parsedSource();
    expect(() =>
      saveReview(ctx, docId, [{ ...keep("What's the largest team you've built?"), include: false }, keep("Did you say 60?", 0), keep("Quality?"), keep("Why this role?")]),
    ).toThrow(/Tick #1/);
    expect(() => combineTargets([{ include: true, combineWith: 1 }, { include: true, combineWith: null }])).toThrow(/asked before it/);
  });

  it("joins parts with each follow-up's question in the answer, even when it went unanswered", () => {
    expect(
      joinCombined([
        { question: "A?", verbatim: "A?", answer: "", context: " " },
        { question: "B?", verbatim: "B?", answer: "Yes." },
        { question: "C?", verbatim: "", answer: "" },
      ]),
    ).toEqual({ verbatim: "A?\n…\nB?", answer: "(Follow-up: B?)\nYes.\n\n(Follow-up: C?)", context: null });
    expect(combineTargets([{ include: true, combineWith: null }, { include: false, combineWith: 0 }, { include: true, combineWith: 0 }])).toEqual(
      new Map([
        [0, 0],
        [2, 0],
      ]),
    );
  });
});
