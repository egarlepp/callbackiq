import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { questions } from "@/lib/db/schema";
import { categorizeQuestionsWithAi } from "@/lib/services/ai-categories";
import { addCategory, addQuestionCategoryIds, categoriesByQuestion, listCategories } from "@/lib/services/work-categories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
type Body = { messages: { content: string }[] };

function fakeClient(pick: (question: string) => string[]) {
  const parse = vi.fn(async (body: Body) => {
    const content = body.messages[0]!.content;
    const items = [...content.matchAll(/<question index="(\d+)">\n([^\n<]+)/g)].map((m) => ({ index: Number(m[1]), categories: pick(m[2]!) }));
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: { questions: items } };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse };
}

describe("Categorize with AI (Question bank)", () => {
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

  const addQ = (text: string) => ctx.database.db.insert(questions).values({ text, category: "behavioral" }).returning({ id: questions.id }).get().id;
  const names = (id: string) => {
    const byId = new Map(listCategories(ctx.database.db, { includeArchived: true }).map((c) => [c.id, c.name]));
    return (categoriesByQuestion(ctx.database.db).get(id) ?? []).map((c) => byId.get(c)).sort();
  };

  it("adds categories from the list, skips questions that have one, and never removes any", async () => {
    const db = ctx.database.db;
    const hiring = addCategory(db, { name: "Hiring" });
    addCategory(db, { name: "Coaching" });
    const a = addQ("How do you hire senior engineers?");
    const b = addQ("How do you coach a struggling rep?");
    addQuestionCategoryIds(db, b, [hiring]);
    const fake = fakeClient((q) => (q.includes("hire") ? ["hiring", "Coaching"] : ["Coaching"]));

    const out = await categorizeQuestionsWithAi(db, fake.client, [a, b]);
    expect(out).toMatchObject({ tagged: 1, skipped: 1, untouched: 0 });
    expect(names(a)).toEqual(["Coaching", "Hiring"]);
    expect(names(b)).toEqual(["Hiring"]);

    const again = await categorizeQuestionsWithAi(db, fake.client, [b], { onlyUncategorized: false });
    expect(again.tagged).toBe(1);
    expect(names(b)).toEqual(["Coaching", "Hiring"]);
  });

  it("only names new categories unless allowed, and then adds one when nothing fits", async () => {
    const db = ctx.database.db;
    addCategory(db, { name: "Hiring" });
    const q = addQ("Tell me about a pricing negotiation.");
    const fake = fakeClient(() => ["Deal strategy"]);

    const off = await categorizeQuestionsWithAi(db, fake.client, [q]);
    expect(off).toMatchObject({ tagged: 0, untouched: 1, proposed: ["Deal strategy"], newCategories: [] });
    expect(names(q)).toEqual([]);

    const on = await categorizeQuestionsWithAi(db, fake.client, [q], { allowNew: true });
    expect(on).toMatchObject({ tagged: 1, newCategories: ["Deal strategy"] });
    expect(names(q)).toEqual(["Deal strategy"]);
  });

  it("sends nothing when every picked question already has a category", async () => {
    const db = ctx.database.db;
    const hiring = addCategory(db, { name: "Hiring" });
    const q = addQ("Who was your best hire?");
    addQuestionCategoryIds(db, q, [hiring]);
    const fake = fakeClient(() => ["Hiring"]);
    const out = await categorizeQuestionsWithAi(db, fake.client, [q, "missing-id"]);
    expect(out).toMatchObject({ tagged: 0, skipped: 1 });
    expect(fake.parse).not.toHaveBeenCalled();
  });
});
