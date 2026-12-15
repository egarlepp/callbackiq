import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { MAX_POINTS, MAX_REFLECTIONS, MAX_TOPICS, MAX_TRANSCRIPT_CHARS, resolveSynopsis, synopsisInput } from "@/lib/ai/debrief-synopsis";
import { parseOutline } from "@/lib/debrief/outline";
import { prepQuestionsInput, resolvePrepQuestions } from "@/lib/ai/prep-questions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, interviewRounds, questions, questionSources, sourceDocuments } from "@/lib/db/schema";
import { createJob, deleteRound, getJob } from "@/lib/services/jobs";
import { addFact } from "@/lib/services/profile";
import { saveReview } from "@/lib/services/review";
import {
  acceptRoundPrepQuestions,
  attachRoundTranscript,
  draftRoundBestAnswers,
  roundRecaps,
  writeDebriefSynopsis,
  writeRoundPrepQuestions,
} from "@/lib/services/round-prep";
import { saveDebrief } from "@/lib/services/job-prep";
import { InterviewLinkError } from "@/lib/services/interview-link";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const TRANSCRIPT = `Ana: Tell me about a deal you turned around.
Me: At Halcyon Freight I cut dispute resolution time from 9 to 4 days.
Ben: Why do you want this role?
Me: I want to lead a larger team.`;

function fakeClient(...outputs: unknown[]) {
  const inputs: string[] = [];
  let i = 0;
  const parse = vi.fn(async (body: { messages: { content: string }[] }) => {
    inputs.push(body.messages[0]?.content ?? "");
    const out = outputs[Math.min(i, outputs.length - 1)];
    i += 1;
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: out };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), inputs };
}

describe("prep question suggestions", () => {
  it("drops repeats of what was asked, unknown categories become behavioral, and caps the list", () => {
    const out = resolvePrepQuestions(
      {
        questions: [
          { text: "Why do you want this role?", category: "motivation", why: "repeat" },
          { text: "How would you forecast a new region?", category: "technical", why: "They probed forecasting." },
          { text: "How would you forecast a new region", category: "technical", why: "dup" },
          { text: "Describe a hard hire.", category: "made-up", why: "Hiring manager next." },
          ...Array.from({ length: 10 }, (_, n) => ({ text: `Extra ${n}?`, category: "situational", why: "x" })),
        ],
      },
      ["Why do you want this role?"],
    );
    expect(out[0]).toEqual({ text: "How would you forecast a new region?", category: "technical", why: "They probed forecasting." });
    expect(out[1]).toMatchObject({ text: "Describe a hard hire.", category: "behavioral" });
    expect(out).toHaveLength(6);
  });

  it("sends questions and interviewer roles, never answers", () => {
    const input = prepQuestionsInput({ roundName: "Panel", interviewers: ["Ana Ruiz (Recruiter)"], asked: ["Why us?"], nextRound: "Final", jobBrief: null });
    expect(input).toContain("Ana Ruiz (Recruiter)");
    expect(input).toContain("- Why us?");
    expect(input).toContain("Next round booked: Final");
  });
});

describe("an interview round's transcript", () => {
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

  async function roundWithReviewedTranscript() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: {
        name: "Panel",
        date: "2026-12-04",
        time: null,
        interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }, { name: "Ben Ko", role: "Hiring manager" }],
        notes: null,
      },
    });
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const docId = await attachRoundTranscript(ctx, roundId, { kind: "transcript", title: null, text: TRANSCRIPT, fileName: null, consentConfirmed: true });
    // Stand in for extraction (a Claude call) with what it would store.
    db.update(sourceDocuments)
      .set({
        status: "parsed",
        extraction: {
          questions: [
            { question: "Tell me about a deal you turned around.", verbatim: "Tell me about a deal you turned around.", answer: "At Halcyon Freight I cut dispute resolution time from 9 to 4 days.", askedBy: "Ana Ruiz", category: "behavioral", competencies: [], followUpOf: null, difficulty: 3 },
            { question: "Why do you want this role?", verbatim: "Why do you want this role?", answer: "I want to lead a larger team.", askedBy: "Ben Ko", category: "motivation", competencies: [], followUpOf: null, difficulty: 2 },
          ],
          interviewers: [
            { name: "Ana Ruiz", title: null },
            { name: "Ben Ko", title: null },
          ],
        },
      })
      .where(eq(sourceDocuments.id, docId))
      .run();
    saveReview(ctx, docId, [
      { include: true, text: "Tell me about a deal you turned around.", category: "behavioral", askedBy: "Ana Ruiz", mergeInto: null },
      { include: true, text: "Why do you want this role?", category: "motivation", askedBy: "Ben Ko", mergeInto: null },
    ]);
    return { roleId, roundId, docId };
  }

  it("files the transcript under the round, and shows each question with who asked it, their role and your answer", async () => {
    const { db } = ctx.database;
    const { roleId, roundId, docId } = await roundWithReviewedTranscript();
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc).toMatchObject({ roundId, roleId, interviewDate: "2026-12-04", title: "Panel transcript" });
    expect(doc.interviewerHints).toEqual(["Ana Ruiz", "Ben Ko"]);

    const recap = roundRecaps(db, [roundId]).get(roundId)!;
    expect(recap.sources).toEqual([{ id: docId, title: "Panel transcript", kind: "transcript", status: "reviewed" }]);
    expect(recap.questions.map((q) => [q.text, q.askedBy, q.askedByRole, q.answer, q.best])).toEqual([
      ["Tell me about a deal you turned around.", "Ana Ruiz", "Recruiter", "At Halcyon Freight I cut dispute resolution time from 9 to 4 days.", null],
      ["Why do you want this role?", "Ben Ko", "Hiring manager", "I want to lead a larger team.", null],
    ]);
    expect(getJob(db, roleId)!.questionCount).toBe(2);
  });

  it("refuses a round that belongs to another job", async () => {
    const { roundId } = await roundWithReviewedTranscript();
    const other = await createJob(ctx, { company: "Other Co", role: "Director" });
    await expect(
      importSource(ctx, { title: "x", kind: "notes", text: TRANSCRIPT, fileName: null, roleId: other, roundId, interviewDate: null, interviewers: [], consentConfirmed: true }),
    ).rejects.toBeInstanceOf(InterviewLinkError);
  });

  it("drafts best answers from verified facts only, once per question", async () => {
    const { db } = ctx.database;
    const { roundId } = await roundWithReviewedTranscript();
    addFact(db, { type: "metric", text: "At Halcyon Freight, cut dispute resolution time from 9 to 4 days." });
    const { client, inputs } = fakeClient({
      sentences: [{ text: "I cut dispute resolution time from 9 to 4 days at Halcyon Freight.", factRefs: ["F1"], gap: null, framing: false, part: null }],
    });
    expect(await draftRoundBestAnswers(db, client, roundId)).toEqual({ drafted: 2, failed: 0, remaining: 0 });
    expect(inputs).toHaveLength(2);
    expect(db.select().from(answerLibrary).all().every((e) => e.status === "draft" && e.origin === "attempt" && e.promotedFromAttemptId)).toBe(true);
    expect(roundRecaps(db, [roundId]).get(roundId)!.questions.every((q) => q.best?.status === "draft")).toBe(true);

    // A second run has nothing left to draft and makes no calls.
    expect(await draftRoundBestAnswers(db, client, roundId)).toEqual({ drafted: 0, failed: 0, remaining: 0 });
    expect(inputs).toHaveLength(2);
  });

  it("suggests prep questions, and adds only the ticked ones to the bank tagged with the job", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await roundWithReviewedTranscript();
    const { client, inputs } = fakeClient({
      questions: [
        { text: "How would you forecast a new region?", category: "technical", why: "Ana probed forecasting." },
        { text: "How do you coach a struggling engineer?", category: "behavioral", why: "Hiring manager next." },
      ],
    });
    expect(await writeRoundPrepQuestions(db, client, roundId)).toBe(2);
    expect(inputs[0]).toContain("Ana Ruiz (Recruiter)");
    expect(inputs[0]).not.toContain("9 to 4 days");
    expect(getJob(db, roleId)!.rounds[0]!.prepQuestions).toHaveLength(2);

    expect(acceptRoundPrepQuestions(db, roundId, [1, 7, 1])).toBe(1);
    const added = db.select().from(questions).where(eq(questions.text, "How do you coach a struggling engineer?")).get()!;
    expect(added.isSynthetic).toBe(true);
    expect(db.select().from(questionSources).where(eq(questionSources.questionId, added.id)).get()).toMatchObject({ roleId, sourceDocId: null });
    expect(db.select().from(questions).where(eq(questions.text, "How would you forecast a new region?")).get()).toBeUndefined();
    expect(db.select().from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()!.prepQuestions).toBeNull();
  });

  it("keeps the transcript when its round is deleted", async () => {
    const { db } = ctx.database;
    const { roundId, docId } = await roundWithReviewedTranscript();
    deleteRound(db, roundId);
    expect(db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!.roundId).toBeNull();
  });
  it("fills in the debrief from the round's transcript as a draft that does not count as a debrief until saved", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await roundWithReviewedTranscript();
    const { client, inputs } = fakeClient({
      topics: [
        { heading: "Turning around a deal:", points: ["- Cut dispute time from 9 to 4 days", ""] },
        { heading: "Why this role", points: ["Wants to lead a larger team"] },
      ],
      wentWell: ["Clear numbers on the dispute-time result; they followed up on it"],
      improve: ["1. No salary range ready; have one for the next round"],
      nextSteps: " Final round next week ",
    });
    expect(await writeDebriefSynopsis(db, client, roundId)).toBe(2);
    expect(inputs[0]).toContain("Ana Ruiz (Recruiter)");
    expect(inputs[0]).toContain("Halcyon Freight");

    let round = getJob(db, roleId)!.rounds[0]!;
    expect(round.debriefDraft).toEqual({
      topics: "## Turning around a deal\n- Cut dispute time from 9 to 4 days\n\n## Why this role\n- Wants to lead a larger team",
      wentWell: "- Clear numbers on the dispute-time result; they followed up on it",
      improve: "- No salary range ready; have one for the next round",
      nextSteps: "Final round next week",
    });
    expect(round.debrief).toBeNull();
    expect(round.debriefedAt).toBeNull();

    await saveDebrief(ctx, roundId, { rating: 4, topics: round.debriefDraft!.topics, wentWell: "", improve: "", nextSteps: "Final round next week" });
    round = getJob(db, roleId)!.rounds[0]!;
    expect(round.debriefDraft).toBeNull();
    expect(round.debrief?.topics).toContain("Turning around a deal");
  });

  it("will not fill in a debrief without a transcript", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", round: { name: "Screen", date: "2026-12-01", time: null, interviewers: [], notes: null } });
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const { client } = fakeClient({ topics: [], nextSteps: "" });
    await expect(writeDebriefSynopsis(db, client, roundId)).rejects.toMatchObject({ code: "NO_TRANSCRIPT" });
  });
});

describe("debrief synopsis", () => {
  it("groups by topic and keeps it tight: caps topics, points and length", () => {
    const out = resolveSynopsis({
      topics: Array.from({ length: 11 }, (_, n) => ({
        heading: `## Topic ${n}`,
        points: Array.from({ length: 6 }, (_, k) => `${k + 1}. Point ${k} ${"x".repeat(n === 0 && k === 0 ? 300 : 3)}`),
      })),
      wentWell: ["a", "b", "c", "d", "e", ""],
      improve: [],
      nextSteps: "",
    });
    const sections = parseOutline(out.topics);
    expect(sections).toHaveLength(MAX_TOPICS);
    expect(sections[0]!.heading).toBe("Topic 0");
    expect(sections[0]!.points).toHaveLength(MAX_POINTS);
    expect(sections[0]!.points[0]!.length).toBeLessThanOrEqual(160);
    expect(sections[1]!.points[0]).toBe("Point 0 xxx");
    expect(out.wentWell?.split("\n")).toHaveLength(MAX_REFLECTIONS);
    expect(out.improve).toBe("");
  });

  it("cuts very long transcripts and says so", () => {
    const input = synopsisInput({ roundName: "Panel", interviewers: [], documents: [{ title: "A", text: "y".repeat(MAX_TRANSCRIPT_CHARS + 10) }, { title: "B", text: "zzz" }] });
    expect(input).toContain("cut short");
    expect(input).not.toContain("zzz");
    expect(input).toContain("Interviewers: not recorded");
  });
});
