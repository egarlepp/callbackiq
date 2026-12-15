import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import {
  cleanExtractOptions,
  DEFAULT_EXTRACT_OPTIONS,
  EXTRACT_OPTION_FIELD,
  EXTRACT_OPTIONS_SHOWN_FIELD,
  extractOptionsFromForm,
  pickedOptions,
} from "@/lib/ingest/extract-options";
import { followUpSummary, hasFollowUps, runFollowUps, saveExtractPicks, withReviewPicks } from "@/lib/services/extract-follow-ups";
import { createJob, getJob } from "@/lib/services/jobs";
import { saveReview } from "@/lib/services/review";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const TRANSCRIPT = `Ana: Tell me about a deal you turned around.
Me: At Kestrel Freight I cut dispute resolution time from 9 to 4 days.
Ben: Why do you want this role?
Me: I want to lead a larger team.`;

const DEBRIEF = {
  topics: [{ heading: "Turning around a deal", points: ["Cut dispute time from 9 to 4 days"] }],
  wentWell: ["Clear numbers on the result"],
  improve: [],
  nextSteps: "Final round next week",
};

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

function form(entries: [string, string][]): FormData {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
}

describe("the 'Also do' picks on a form", () => {
  it("reads nothing when the list was not on the form, so a missing list never means nothing ticked", () => {
    expect(extractOptionsFromForm(form([[EXTRACT_OPTION_FIELD, "debrief"]]))).toBeNull();
    expect(extractOptionsFromForm(form([[EXTRACT_OPTIONS_SHOWN_FIELD, "1"]]))).toEqual([]);
  });

  it("keeps known steps only, once each, in the list's order", () => {
    const f = form([
      [EXTRACT_OPTIONS_SHOWN_FIELD, "1"],
      [EXTRACT_OPTION_FIELD, "bestAnswers"],
      [EXTRACT_OPTION_FIELD, "made-up"],
      [EXTRACT_OPTION_FIELD, "debrief"],
      [EXTRACT_OPTION_FIELD, "bestAnswers"],
    ]);
    expect(extractOptionsFromForm(f)).toEqual(["debrief", "bestAnswers"]);
    expect(cleanExtractOptions([1, null, "thankYou"])).toEqual(["thankYou"]);
  });

  it("starts from the saved picks, or the debrief draft alone", () => {
    expect(pickedOptions(null)).toEqual(DEFAULT_EXTRACT_OPTIONS);
    expect(pickedOptions({ picks: [], results: [] })).toEqual([]);
  });

  it("lets the review form change only the steps that run when the review is saved", () => {
    expect(withReviewPicks(["debrief", "prepQuestions"], ["bestAnswers", "thankYou"])).toEqual(["debrief", "bestAnswers"]);
    expect(withReviewPicks(["thankYou", "bestAnswers"], [])).toEqual(["thankYou"]);
  });
});

describe("steps picked with question extraction", () => {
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

  async function panelRound() {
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
    return { roleId, roundId: getJob(ctx.database.db, roleId)!.rounds[0]!.id };
  }

  function planOf(docId: string) {
    return ctx.database.db.select({ plan: sourceDocuments.extractPlan }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!.plan;
  }

  /** Stands in for extraction (a Claude call) and the review, as the round-prep tests do. */
  function extractedAndReviewed(docId: string) {
    const { db } = ctx.database;
    db.update(sourceDocuments)
      .set({
        status: "parsed",
        extraction: {
          questions: [
            { question: "Tell me about a deal you turned around.", verbatim: "Tell me about a deal you turned around.", answer: "At Kestrel Freight I cut dispute resolution time from 9 to 4 days.", askedBy: "Ana Ruiz", category: "behavioral", competencies: [], followUpOf: null, difficulty: 3 },
          ],
          interviewers: [{ name: "Ana Ruiz", title: null }],
        },
      })
      .where(eq(sourceDocuments.id, docId))
      .run();
    saveReview(ctx, docId, [{ include: true, text: "Tell me about a deal you turned around.", category: "behavioral", askedBy: "Ana Ruiz", mergeInto: null }]);
  }

  it("keeps the Import page's picks only when the source is tied to an interview, and runs nothing at import", async () => {
    const { roleId, roundId } = await panelRound();
    const base = { kind: "transcript" as const, text: TRANSCRIPT, fileName: null, interviewDate: null, consentConfirmed: true as const };
    const tied = await importSource(ctx, { ...base, title: "Panel", roleId, roundId, extractPicks: ["debrief", "bestAnswers"] });
    const loose = await importSource(ctx, { ...base, title: "Loose notes", roleId: null, roundId: null, extractPicks: ["debrief"] });
    const unpicked = await importSource(ctx, { ...base, title: "Panel again", roleId, roundId });

    expect(planOf(tied)).toEqual({ picks: ["debrief", "bestAnswers"], results: [] });
    expect(planOf(loose)).toBeNull();
    expect(planOf(unpicked)).toBeNull();
    expect(getJob(ctx.database.db, roleId)!.rounds[0]!.debriefDraft).toBeNull();
  });

  it("does nothing for a source with no interview, even when asked", async () => {
    const id = await importSource(ctx, { title: "Loose", kind: "notes", text: TRANSCRIPT, fileName: null, interviewDate: null, consentConfirmed: true });
    saveExtractPicks(ctx.database.db, id, ["debrief"]);
    expect(planOf(id)).toBeNull();
    expect(hasFollowUps(ctx.database.db, id, "extract")).toBe(false);
    const { client, inputs } = fakeClient(DEBRIEF);
    expect(await runFollowUps(ctx.database.db, client, id, "extract")).toEqual([]);
    expect(inputs).toHaveLength(0);
  });

  it("drafts the debrief before the thank-you notes, so the notes are drafted from it", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await panelRound();
    const docId = await importSource(ctx, { title: "Panel", kind: "transcript", text: TRANSCRIPT, fileName: null, roleId, roundId, interviewDate: null, consentConfirmed: true });
    saveExtractPicks(db, docId, ["thankYou", "debrief", "prepQuestions"]);
    expect(hasFollowUps(db, docId, "extract")).toBe(true);

    const { client, inputs } = fakeClient(DEBRIEF, {
      drafts: [
        { to: "Ana Ruiz", subject: "Thank you", body: "Hi Ana, thank you." },
        { to: "Ben Ko", subject: "Thank you", body: "Hi Ben, thank you." },
      ],
    });
    const done = await runFollowUps(db, client, docId, "extract", new Date(1_000));
    expect(done.map((r) => [r.option, r.ok])).toEqual([
      ["debrief", true],
      ["thankYou", true],
    ]);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).toContain("Turning around a deal");
    expect(followUpSummary(done)).toBe("Debrief summary draft done; Thank-you note drafts done");

    const round = getJob(db, roleId)!.rounds[0]!;
    expect(round.debriefDraft?.topics).toContain("Turning around a deal");
    expect(round.debrief).toBeNull();
    // The prep questions wait for the review.
    expect(planOf(docId)).toMatchObject({ picks: ["debrief", "thankYou", "prepQuestions"] }); // stored in the list's order
    expect(planOf(docId)!.results.map((r) => r.option)).toEqual(["debrief", "thankYou"]);
  });

  it("records a step that can't run with the app's own message, and the next steps still run later", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await panelRound();
    const docId = await importSource(ctx, { title: "Panel", kind: "transcript", text: TRANSCRIPT, fileName: null, roleId, roundId, interviewDate: null, consentConfirmed: true });
    saveExtractPicks(db, docId, ["thankYou", "prepQuestions"]);

    const none = fakeClient({ drafts: [] });
    const failed = await runFollowUps(db, none.client, docId, "extract");
    expect(failed).toEqual([{ option: "thankYou", ok: false, detail: expect.stringContaining("debrief first"), at: expect.any(Number) }]);
    expect(none.inputs).toHaveLength(0);

    extractedAndReviewed(docId);
    // The review form keeps the thank-you pick and adds best answers.
    saveExtractPicks(db, docId, withReviewPicks(planOf(docId)!.picks, ["prepQuestions"]));
    const { client } = fakeClient({ questions: [{ text: "How would you forecast a new region?", category: "technical", why: "Ana probed forecasting." }] });
    const later = await runFollowUps(db, client, docId, "review");
    expect(later.map((r) => [r.option, r.ok, r.detail])).toEqual([["prepQuestions", true, "1 question suggested on the interview's page."]]);
    expect(getJob(db, roleId)!.rounds[0]!.prepQuestions).toHaveLength(1);

    // Both outcomes are kept for the source page.
    expect(planOf(docId)!.results.map((r) => [r.option, r.ok])).toEqual([
      ["thankYou", false],
      ["prepQuestions", true],
    ]);
  });
});
