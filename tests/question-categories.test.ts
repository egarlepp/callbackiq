import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { ClaudeClient } from "@/lib/ai/client";
import type { ExtractionResult } from "@/lib/ai/extract-questions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { questions, sourceDocuments, workCategories } from "@/lib/db/schema";
import { addQuestion, bulkTagQuestions, listQuestions, setQuestionTags } from "@/lib/services/bank";
import { runExtraction } from "@/lib/services/extraction";
import { linkQuestions } from "@/lib/services/question-links";
import { prepareReview, saveReview } from "@/lib/services/review";
import { importSource } from "@/lib/services/sources";
import {
  addCategory,
  DEFAULT_CATEGORIES,
  deleteCategory,
  listCategories,
  listCategoriesWithCounts,
  matchCategory,
  mergeCategories,
  setCategoryArchived,
  sortSuggestions,
  updateCategory,
} from "@/lib/services/work-categories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };

function fakeClient(output: unknown) {
  const parse = vi.fn(async () => ({ stop_reason: "end_turn", parsed_output: output, model: "claude-opus-5-5", usage }));
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse };
}

const extraction: ExtractionResult = {
  interviewers: [{ name: "Priya Okafor", title: "VP Solutions" }],
  questions: [
    {
      question: "What do you look for in a new hire?",
      verbatim: "What do you look for in a new hire?",
      answer: "Curiosity first, then how they explain a hard idea.",
      askedBy: "Priya Okafor",
      category: "behavioral",
      competencies: ["hiring"],
      categories: ["hiring", "Player coach"],
      followUpOf: null,
      difficulty: 2,
      context: "",
    },
    {
      question: "How do you run a one-to-one when someone is missing their numbers?",
      verbatim: "How do you run a one-to-one with someone behind?",
      answer: "",
      askedBy: "Priya Okafor",
      category: "situational",
      competencies: [],
      categories: ["Coaching"],
      followUpOf: null,
      difficulty: 3,
      context: "",
    },
  ],
};

describe("question categories", () => {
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

  const idOf = (name: string) => {
    const c = matchCategory(listCategories(ctx.database.db, { includeArchived: true }), name);
    if (!c) throw new Error(`no category ${name}`);
    return c.id;
  };

  it("starts a vault with the default list once, and never brings deleted ones back", () => {
    const db = ctx.database.db;
    const first = listCategories(db);
    expect(first.map((c) => c.name).sort()).toEqual(DEFAULT_CATEGORIES.map((c) => c.name).sort());
    for (const c of first) deleteCategory(db, c.id);
    expect(listCategories(db)).toEqual([]);
  });

  it("adds without duplicates, renames with a clash check, archives and restores", () => {
    const db = ctx.database.db;
    const id = addCategory(db, { name: "  Forecasting  ", color: "green", description: "Calling the number" });
    expect(addCategory(db, { name: "forecasting" })).toBe(id);
    expect(() => updateCategory(db, id, { name: "hiring" })).toThrow(/already a category called "Hiring"/);
    updateCategory(db, id, { name: "Forecasting and pipeline", color: null });
    setCategoryArchived(db, id, true);
    expect(listCategories(db).some((c) => c.id === id)).toBe(false);
    expect(listCategories(db, { includeArchived: true }).find((c) => c.id === id)?.archived).toBe(true);
    // Typing an archived name again brings it back rather than making a second one.
    expect(addCategory(db, { name: "Forecasting and pipeline" })).toBe(id);
    expect(listCategories(db).find((c) => c.id === id)?.name).toBe("Forecasting and pipeline");
  });

  it("sorts Claude's suggestions into listed categories (by name or alias) and new proposals", () => {
    const db = ctx.database.db;
    const keep = idOf("Mentoring");
    const gone = addCategory(db, { name: "Developing people" });
    mergeCategories(db, keep, [gone]);
    const list = listCategories(db);
    const { known, proposed } = sortSuggestions(list, ["developing people", "HIRING", "Player coach", "player coach", "Strategy"]);
    expect(known.map((c) => c.name)).toEqual(["Mentoring", "Hiring"]);
    expect(proposed).toEqual(["Player coach"]);
  });

  it("sends the list to Claude and files reviewed questions with the ticked categories, adding a ticked new one", async () => {
    const db = ctx.database.db;
    const docId = await importSource(ctx, {
      title: "Fictional round with Brightwater",
      kind: "transcript",
      text: "Priya: What do you look for in a new hire?\nYou: Curiosity first.",
      fileName: "round.md",
      company: "Brightwater Analytics",
      role: "SE Manager",
      interviewDate: "2026-11-02",
      interviewers: ["Priya Okafor"],
      consentConfirmed: true,
    });
    const { client, parse } = fakeClient(extraction);
    expect(await runExtraction(ctx, client, docId)).toMatchObject({ ok: true });
    const sent = JSON.stringify(parse.mock.calls[0]);
    expect(sent).toContain("question categories");
    expect(sent).toContain("Hiring: Finding, interviewing");

    const review = prepareReview(db, docId);
    expect(review?.[0]?.suggestedCategories.map((c) => c.name)).toEqual(["Hiring"]);
    expect(review?.[0]?.proposedCategories).toEqual(["Player coach"]);
    expect(review?.[1]?.suggestedCategories.map((c) => c.name)).toEqual(["Coaching"]);

    saveReview(ctx, docId, [
      { include: true, text: "What do you look for in a new hire?", category: "behavioral", askedBy: "Priya Okafor", mergeInto: null, categories: [idOf("Hiring"), "new:Player coach"] },
      { include: true, text: "How do you run a one-to-one when someone is missing their numbers?", category: "situational", askedBy: "Priya Okafor", mergeInto: null },
    ]);
    const bank = listQuestions(db);
    expect(bank.find((q) => q.text.startsWith("What do you look for"))?.categories.map((c) => c.name)).toEqual(["Hiring", "Player coach"]);
    // Nothing ticked: no categories, even though Claude suggested one.
    expect(bank.find((q) => q.text.startsWith("How do you run"))?.categories).toEqual([]);
    expect(listCategories(db).some((c) => c.name === "Player coach")).toBe(true);
    expect(db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()?.status).toBe("reviewed");
  });

  it("reads old stored extractions that have no categories", async () => {
    const db = ctx.database.db;
    const docId = await importSource(ctx, {
      title: "Older import",
      kind: "notes",
      text: "Priya asked what I look for when I hire someone new.",
      fileName: "notes.md",
      interviewDate: "2026-11-01",
      consentConfirmed: true,
    });
    const old = { ...extraction, questions: extraction.questions.map(({ categories: _c, ...q }) => q) };
    db.update(sourceDocuments).set({ extraction: old as never, status: "parsed" }).where(eq(sourceDocuments.id, docId)).run();
    const review = prepareReview(db, docId);
    expect(review?.map((r) => [r.suggestedCategories, r.proposedCategories])).toEqual([
      [[], []],
      [[], []],
    ]);
  });

  it("tags from the bank row, in bulk (add, remove, replace), on Add a question, and filters by category", () => {
    const db = ctx.database.db;
    const a = addQuestion(db, { text: "Walk me through how you hire for a new territory.", category: "behavioral", categories: [idOf("Hiring"), "new:Territory planning"] }).questionId;
    const b = addQuestion(db, { text: "How do you coach an engineer who freezes in demos?", category: "situational" }).questionId;
    const names = (id: string) => listQuestions(db, { questionId: id })[0]?.categories.map((c) => c.name);
    expect(names(a)).toEqual(["Hiring", "Territory planning"]);

    setQuestionTags(db, b, { theme: "", askedIn: [], categories: [idOf("Coaching"), idOf("Demo capability")] });
    expect(names(b)).toEqual(["Coaching", "Demo capability"]);
    // Leaving categories out keeps them.
    setQuestionTags(db, b, { theme: "People", askedIn: [] });
    expect(names(b)).toEqual(["Coaching", "Demo capability"]);

    expect(bulkTagQuestions(db, { questionIds: [a, b], themeMode: "keep", roundsMode: "keep", categoriesMode: "add", categories: [idOf("Strategy")] })).toBe(2);
    expect(names(a)).toEqual(["Hiring", "Strategy", "Territory planning"]);
    bulkTagQuestions(db, { questionIds: [a, b], themeMode: "keep", roundsMode: "keep", categoriesMode: "remove", categories: [idOf("Strategy"), idOf("Hiring")] });
    expect(names(a)).toEqual(["Territory planning"]);
    expect(names(b)).toEqual(["Coaching", "Demo capability"]);
    bulkTagQuestions(db, { questionIds: [b], themeMode: "keep", roundsMode: "keep", categoriesMode: "replace", categories: ["new:Mentoring"] });
    expect(names(b)).toEqual(["Mentoring"]);
    expect(() => bulkTagQuestions(db, { questionIds: [a], themeMode: "keep", roundsMode: "keep", categoriesMode: "add", categories: [] })).toThrow();

    expect(listQuestions(db, { categoryId: idOf("Mentoring") }).map((q) => q.id)).toEqual([b]);
    expect(listQuestions(db, { categoryId: "none" })).toEqual([]);
    const counts = new Map(listCategoriesWithCounts(db).map((c) => [c.name, c.questions]));
    expect(counts.get("Mentoring")).toBe(1);
    expect(counts.get("Territory planning")).toBe(1);
    expect(counts.get("Hiring")).toBe(0);
  });

  it("merges categories onto one, moving questions without doubling them, and keeps them when questions are linked", () => {
    const db = ctx.database.db;
    const a = addQuestion(db, { text: "How do you grow your engineers' careers?", category: "behavioral", categories: [idOf("Mentoring"), "new:Developing people"] }).questionId;
    const b = addQuestion(db, { text: "How do you develop the people on your team?", category: "behavioral", categories: ["new:Developing people"] }).questionId;
    expect(mergeCategories(db, idOf("Mentoring"), [idOf("Developing people")])).toBe(1);
    expect(listQuestions(db, { questionId: a })[0]?.categories.map((c) => c.name)).toEqual(["Mentoring"]);
    expect(listQuestions(db, { questionId: b })[0]?.categories.map((c) => c.name)).toEqual(["Mentoring"]);
    expect(db.select().from(workCategories).all().find((c) => c.name === "Mentoring")?.aliases).toEqual(["Developing people"]);

    const c = addQuestion(db, { text: "Tell me about someone you promoted.", category: "behavioral", categories: [idOf("Hiring")] }).questionId;
    linkQuestions(db, { mainId: a, otherIds: [c] });
    expect(listQuestions(db, { questionId: a })[0]?.categories.map((x) => x.name)).toEqual(["Hiring", "Mentoring"]);
    // Deleting a question takes its category links with it.
    db.delete(questions).where(eq(questions.id, b)).run();
    expect(listCategoriesWithCounts(db).find((x) => x.name === "Mentoring")?.questions).toBe(1);
  });
});
