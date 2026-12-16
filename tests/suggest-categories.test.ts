import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { cleanSuggestions, suggestCategories, suggestCategoriesInput, SUGGEST_CATEGORIES_BATCH } from "@/lib/ai/suggest-categories";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import { createJob, getJob } from "@/lib/services/jobs";
import { prepareReview, suggestCategoriesForQuestion, suggestReviewCategories } from "@/lib/services/review";
import { attachRoundTranscript } from "@/lib/services/round-prep";
import { listCategories } from "@/lib/services/work-categories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
type Body = { system: { text: string }[]; messages: { content: string }[] };

function fakeClient(answer: (body: Body) => unknown) {
  const bodies: Body[] = [];
  const parse = vi.fn(async (body: Body) => {
    bodies.push(body);
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: answer(body) };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), bodies, parse };
}

describe("Suggest question categories", () => {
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

  it("sends questions, a trimmed answer and the category list, and cleans what comes back", async () => {
    const input = suggestCategoriesInput([{ question: "How do you hire?", answer: "x".repeat(900) }], [{ name: "Hiring", description: "finding and closing people" }]);
    expect(input).toContain("- Hiring: finding and closing people");
    expect(input).toContain(`${"x".repeat(600)}…</answer>`);
    expect(input).not.toContain("x".repeat(601));
    expect(cleanSuggestions({ questions: [{ index: 0, categories: [" Hiring ", "Hiring", "Coaching", "Strategy", "Extra"] }, { index: 5, categories: ["Hiring"] }] }, 2)).toEqual([["Hiring", "Coaching", "Strategy"], []]);
  });

  it("splits a long list into calls of at most the batch size", async () => {
    const fake = fakeClient((body) => {
      const n = (body.messages[0]!.content.match(/<question index=/g) ?? []).length;
      return { questions: Array.from({ length: n }, (_, index) => ({ index, categories: ["Hiring"] })) };
    });
    const qs = Array.from({ length: SUGGEST_CATEGORIES_BATCH + 3 }, (_, i) => ({ question: `Question ${i}?` }));
    const out = await suggestCategories(fake.client, qs, [{ name: "Hiring", description: null }]);
    expect(fake.parse).toHaveBeenCalledTimes(2);
    expect(out).toHaveLength(qs.length);
    expect(out.every((names) => names[0] === "Hiring")).toBe(true);
  });

  async function waitingReview() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Panel", date: "2026-12-04", time: null, interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }], notes: null },
    });
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const docId = await attachRoundTranscript(ctx, roundId, {
      kind: "transcript",
      title: null,
      text: "Ana: How do you hire?\nMe: Two pods and a shared kit.\nAna: How do you coach new reps?\nMe: Weekly demos.",
      fileName: null,
      consentConfirmed: true,
    });
    const q = (question: string, answer: string) => ({ question, verbatim: question, answer, askedBy: "Ana Ruiz", category: "behavioral" as const, competencies: [], followUpOf: null, difficulty: 3 });
    db.update(sourceDocuments)
      .set({ status: "parsed", extraction: { questions: [q("How do you hire?", "Two pods and a shared kit."), q("How do you coach new reps?", "Weekly demos.")], interviewers: [{ name: "Ana Ruiz", title: null }] } })
      .where(eq(sourceDocuments.id, docId))
      .run();
    return docId;
  }

  it("adds suggestions to a waiting review and keeps what was on the screen", async () => {
    const { db } = ctx.database;
    const docId = await waitingReview();
    const list = listCategories(db);
    const hiring = list.find((c) => c.name === "Hiring")!;
    const coaching = list.find((c) => c.name === "Coaching")!;
    const fake = fakeClient(() => ({ questions: [{ index: 0, categories: ["Hiring"] }, { index: 1, categories: ["Coaching", "Onboarding design"] }] }));
    const touched = await suggestReviewCategories(db, fake.client, docId, [
      { include: false, text: "How do you hire fast?", category: "situational", askedBy: "Ana Ruiz", mergeInto: null, categories: [coaching.id] },
      { include: true, text: "How do you coach new reps?", category: "behavioral", askedBy: null, mergeInto: null, categories: [], combineWith: 0 },
    ]);
    expect(touched).toBe(2);
    // The edited wording went to Claude.
    expect(fake.bodies[0]!.messages[0]!.content).toContain("How do you hire fast?");
    const review = prepareReview(db, docId)!;
    expect(review[0]!.extracted).toMatchObject({ question: "How do you hire fast?", category: "situational", excluded: true, chosen: [coaching.id, hiring.id] });
    expect(review[0]!.suggestedCategories.map((c) => c.id)).toEqual([hiring.id]);
    expect(review[1]!.extracted).toMatchObject({ askedBy: null, combineWith: 0, chosen: [coaching.id] });
    expect(review[1]!.proposedCategories).toEqual(["Onboarding design"]);
  });

  it("suggests for one question being added, without saving anything", async () => {
    const { db } = ctx.database;
    const hiring = listCategories(db).find((c) => c.name === "Hiring")!;
    const fake = fakeClient(() => ({ questions: [{ index: 0, categories: ["hiring", "Team builder"] }] }));
    await expect(suggestCategoriesForQuestion(db, fake.client, { question: "How?" })).rejects.toThrow(/Type the question/);
    expect(await suggestCategoriesForQuestion(db, fake.client, { question: "How do you hire for a new region?" })).toEqual({ ids: [hiring.id], proposed: ["Team builder"] });
  });
});
