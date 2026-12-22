import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { factsInput, resolvePairs } from "@/lib/ai/similar-facts";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, facts, questions, sourceDocuments, stories } from "@/lib/db/schema";
import { FactMatcher } from "@/lib/services/fact-dedupe";
import { addImportedFacts, flagSimilarFacts, flagSimilarFactsWithClaude, listSimilarPairs, resolveSimilarFact, SimilarFactError, similarToTyped } from "@/lib/services/fact-import";
import { addLesson, importLessons, listLessons, matchLesson } from "@/lib/services/lessons";
import { getAnswerImport, saveAnswerImport, storePlaybookDocument } from "@/lib/services/library";
import { addFact, listFacts, updateFact, verifyAllFrom, verifyFacts } from "@/lib/services/profile";
import { contentTokens, rankSimilar, textSimilarity, tokenSimilarity } from "@/lib/services/similar";
import { storeProfileDocument } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const FIXTURE = readFileSync("fixtures/playbook/fictional-playbook.html", "utf8");

describe("local similarity", () => {
  it("scores rewordings high and unrelated lines low", () => {
    expect(textSimilarity("Grew ARR 40% in 2022 at Northwind Ledger", "In 2022, grew Northwind Ledger's ARR by 40%")).toBeGreaterThanOrEqual(0.8);
    expect(textSimilarity("Grew ARR 40% in 2022", "Hired and onboarded 12 solutions engineers")).toBeLessThan(0.2);
  });

  it("raises a short line found whole inside a longer one", () => {
    const short = contentTokens("Cut churn 18% at Halcyon");
    const long = contentTokens("At Halcyon Freight, cut churn 18% in two quarters by rebuilding onboarding");
    expect(tokenSimilarity(short, long)).toBeCloseTo(0.85, 2);
  });

  it("ranks identical wording first as the same, ignoring case and punctuation", () => {
    const ranked = rankSimilar("Lead with the outcome.", ["lead with the OUTCOME", "Lead with the outcome, then the method", "Keep your figures steady"], (s) => s);
    expect(ranked.map((r) => r.level)).toEqual(["same", "similar"]);
    expect(ranked[0]?.score).toBe(1);
  });
});

describe("fact matching", () => {
  const m = () =>
    new FactMatcher([
      { id: "r1", type: "role", text: "Sales Manager at Halcyon Freight, 2016 to 2019." },
      { id: "m1", type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28% in two quarters.", verified: true },
    ]);

  it("does not flag a different role at the same employer", () => {
    expect(m().match({ type: "role", text: "Director of Sales at Halcyon Freight, 2019 to present.", keys: ["Director of Sales", "Halcyon Freight"] })).toBeNull();
  });

  it("flags the same claim filed under another type only when it is close", () => {
    expect(m().match({ type: "achievement", text: "Cut invoice disputes by 28% in two quarters at Halcyon Freight" })).toMatchObject({
      level: "similar",
      existing: { id: "m1", verified: true },
    });
    expect(m().match({ type: "achievement", text: "Led the Halcyon Freight carrier invoicing migration" })).toBeNull();
  });

  it("flags a changed number, so the user picks the right one", () => {
    expect(m().match({ type: "metric", text: "At Halcyon Freight, cut invoice disputes by 18% in two quarters." })).toMatchObject({ level: "similar" });
  });
});

describe("similar facts on import", () => {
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

  const doc = () =>
    storeProfileDocument(ctx, { kind: "cv", title: "Second CV", fileName: "cv.txt", original: Buffer.from("x"), text: "Fictional CV text for Sam Rivera, operations lead." });

  const importOne = async (text: string, type: "metric" | "role" = "metric") => {
    const docId = await doc();
    const r = ctx.database.db.transaction((tx) => addImportedFacts(tx, docId, [{ type, text, sourceQuote: text }]));
    ctx.database.db.update(sourceDocuments).set({ status: "parsed" }).where(eq(sourceDocuments.id, docId)).run();
    return { docId, r, id: listFacts(ctx.database.db).find((f) => f.sourceDocId === docId)?.id };
  };

  it("skips word-for-word repeats, flags similar ones, and holds them back from verifying", async () => {
    const { db } = ctx.database;
    const mine = addFact(db, { type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28% in two quarters." });
    const same = await importOne("At Halcyon Freight, cut invoice disputes by 28% in two quarters.");
    expect(same.r).toEqual({ added: 0, same: 1, similar: 0 });

    const near = await importOne("Cut invoice disputes 28% at Halcyon Freight within two quarters.");
    expect(near.r).toEqual({ added: 1, same: 0, similar: 1 });
    expect(listSimilarPairs(db)).toEqual([
      expect.objectContaining({ fact: expect.objectContaining({ id: near.id, verified: false }), similarTo: expect.objectContaining({ id: mine, verified: true }) }),
    ]);

    // Neither bulk verify nor "verify the rest" passes a flagged fact.
    expect(verifyFacts(db, [near.id!])).toBe(0);
    expect(verifyAllFrom(db, near.docId)).toBe(0);
    expect(db.select().from(sourceDocuments).where(eq(sourceDocuments.id, near.docId)).get()?.status).toBe("parsed");
  });

  it("keep mine: drops the new fact and closes its document", async () => {
    const { db } = ctx.database;
    const mine = addFact(db, { type: "metric", text: "Grew the Northwind Ledger SE team from 6 to 14." });
    const near = await importOne("Grew the SE team at Northwind Ledger from 6 to 14 engineers.");
    resolveSimilarFact(db, near.id!, "keep_existing");
    expect(listFacts(db).map((f) => f.id)).toEqual([mine]);
    expect(db.select().from(sourceDocuments).where(eq(sourceDocuments.id, near.docId)).get()?.status).toBe("reviewed");
    expect(() => resolveSimilarFact(db, near.id!, "keep_both")).toThrow(SimilarFactError);
  });

  it("use the new wording: the older fact keeps its id and verification, citing answers are flagged", async () => {
    const { db } = ctx.database;
    const mine = addFact(db, { type: "metric", text: "Grew the Northwind Ledger SE team from 6 to 14." });
    const q = db.insert(questions).values({ text: "Tell me about growing a team.", category: "behavioral" }).returning().get();
    db.insert(answerLibrary).values({ questionId: q.id, answer: [{ text: "I grew the team.", factIds: [mine], gap: null, framing: false }], status: "verified" }).run();
    const near = await importOne("Grew the SE team at Northwind Ledger from 6 to 14 engineers.");
    resolveSimilarFact(db, near.id!, "use_new");
    const after = listFacts(db);
    expect(after).toEqual([expect.objectContaining({ id: mine, text: "Grew the SE team at Northwind Ledger from 6 to 14 engineers.", verified: true, sourceDocId: near.docId })]);
    expect(db.select().from(answerLibrary).get()?.stale).toBe(true);
  });

  it("keep both: clears the flag for good, and verifying from the fact's card means the same", async () => {
    const { db } = ctx.database;
    addFact(db, { type: "metric", text: "Grew the Northwind Ledger SE team from 6 to 14." });
    const a = await importOne("Grew the SE team at Northwind Ledger from 6 to 14 engineers.");
    resolveSimilarFact(db, a.id!, "keep_both");
    expect(listSimilarPairs(db)).toEqual([]);
    expect(flagSimilarFacts(db)).toBe(0);
    expect(verifyFacts(db, [a.id!])).toBe(1);

    const b = await importOne("Grew Northwind Ledger's SE team from 6 to 14 people.");
    expect(listSimilarPairs(db)).toHaveLength(1);
    updateFact(db, b.id!, { text: "Grew Northwind Ledger's SE team from 6 to 14 people.", type: "metric", verified: true });
    expect(listSimilarPairs(db)).toEqual([]);
    expect(listFacts(db).find((f) => f.id === b.id)).toMatchObject({ verified: true, similarKept: true });
  });

  it("checks facts already saved, and moves citations to the fact kept", async () => {
    const { db } = ctx.database;
    // Two verified facts saved before this check existed, one cited by an answer and a story.
    const older = addFact(db, { type: "role", text: "Director of Sales at Halcyon Freight, 2019 to 2023 (Leeds)." });
    const newer = addFact(db, { type: "role", text: "Director of Sales, Halcyon Freight, 2019 to 2023." });
    addFact(db, { type: "skill", text: "Skill: Forecasting" });
    const q = db.insert(questions).values({ text: "Walk me through your career.", category: "behavioral" }).returning().get();
    db.insert(answerLibrary).values({ questionId: q.id, answer: [{ text: "I ran sales.", factIds: [newer], gap: null, framing: false }], status: "verified" }).run();
    db.insert(stories).values({ title: "Sales turnaround", situation: "s", task: "t", action: "a", result: "r", factIds: [newer, older] }).run();

    expect(flagSimilarFacts(db)).toBe(1);
    expect(flagSimilarFacts(db)).toBe(0);
    const [pair] = listSimilarPairs(db);
    expect(pair).toMatchObject({ fact: { id: newer, verified: true }, similarTo: { id: older, verified: true } });

    resolveSimilarFact(db, newer, "keep_existing");
    const entry = db.select().from(answerLibrary).get()!;
    expect(entry.answer[0]?.factIds).toEqual([older]);
    expect(entry.stale).toBe(false);
    expect(db.select().from(stories).get()?.factIds).toEqual([older]);
    expect(db.select().from(facts).all()).toHaveLength(2);
  });
});

describe("similar items on the playbook review", () => {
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

  const store = () => storePlaybookDocument(ctx, { title: "", fileName: "playbook.html" }, Buffer.from(FIXTURE, "utf8"));

  it("suggests bank questions worded like an imported one and files the answer under the one picked", async () => {
    const { db } = ctx.database;
    const bankQ = db.insert(questions).values({ text: "Could you tell me a bit about yourself?", category: "behavioral" }).returning().get();
    const docId = await store();
    const review = getAnswerImport(db, docId)!;
    const about = review.items.find((i) => i.question === "Tell me about yourself.")!;
    expect(about.matchedQuestion).toBeNull();
    expect(about.similarQuestions[0]).toMatchObject({ id: bankQ.id });

    const decisions = review.items.map((i) => ({
      index: i.index,
      include: i.index === about.index,
      target: i.index === about.index ? ("similar" as const) : ("new" as const),
      similarId: i.index === about.index ? bankQ.id : null,
      category: i.category,
      replace: false,
    }));
    expect(saveAnswerImport(db, docId, decisions)).toMatchObject({ saved: 2 });
    expect(db.select().from(questions).all()).toHaveLength(1);
    expect(db.select().from(answerLibrary).all().every((e) => e.questionId === bankQ.id)).toBe(true);
  });

  it("points out similar lessons and upgrades, and applies the choice made for each", async () => {
    const { db } = ctx.database;
    const kept = addLesson(db, { title: "Keep your figures steady before the panel.", text: "One figure per count." });
    const about = db.insert(questions).values({ text: "Tell me about yourself.", category: "behavioral", upgrade: { whatHappened: "x", stronger: "Lead with the team growth.", askedIn: [] } }).returning().get();
    const docId = await store();
    const review = getAnswerImport(db, docId)!;
    expect(review.extras?.lessons.map((l) => l.match?.id ?? null)).toEqual([null, kept]);
    expect(review.extras?.upgrades[0]).toMatchObject({ attachesTo: "Tell me about yourself.", existingUpgrade: "Lead with the team growth." });

    const decisions = review.items.map((i) => ({ index: i.index, include: false, target: "matched" as const, category: i.category, replace: false }));
    // Add the new lesson, put the playbook's version in place of the similar one, and leave both upgrades out.
    const result = saveAnswerImport(db, docId, decisions, { lessons: ["add", "replace"], upgrades: [], proof: [1] });
    expect(result).toMatchObject({ lessons: 2, upgrades: 0, facts: 1 });
    expect(listLessons(db).map((l) => [l.id === kept, l.title])).toEqual([
      [true, "Keep your figures steady."],
      [false, "Short demos beat long ones."],
    ]);
    expect(db.select().from(questions).where(eq(questions.id, about.id)).get()?.upgrade?.stronger).toBe("Lead with the team growth.");
    expect(listFacts(db).map((f) => f.text)).toEqual(["Recognition: Named field leader of the year at Orchard Robotics"]);
  });

  it("leaves a lesson like one you have out unless asked", () => {
    const { db } = ctx.database;
    addLesson(db, { title: "Lead with the outcome.", text: "" });
    expect(matchLesson(listLessons(db), { title: "Lead with the outcome, then the method.", text: "" })).toMatchObject({ level: "similar" });
    expect(importLessons(db, [{ title: "Lead with the outcome, then the method.", text: "" }], null)).toBe(0);
    expect(importLessons(db, [{ title: "Lead with the outcome, then the method.", text: "" }], null, ["add"])).toBe(1);
    expect(listLessons(db)).toHaveLength(2);
  });
});

describe("facts typed by hand and the Claude pass", () => {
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

  it("lists facts like the one being typed, closest first", () => {
    const { db } = ctx.database;
    const a = addFact(db, { type: "metric", text: "Grew the Northwind Ledger SE team from 6 to 14." });
    addFact(db, { type: "skill", text: "Skill: Forecasting" });
    expect(similarToTyped(db, { type: "metric", text: "Grew the SE team at Northwind Ledger from 6 to 14 engineers" })).toEqual([
      expect.objectContaining({ id: a, verified: true, level: "similar" }),
    ]);
    expect(similarToTyped(db, { type: "metric", text: "grew the northwind ledger se team from 6 to 14" })[0]).toMatchObject({ id: a, level: "same" });
    expect(similarToTyped(db, { type: "metric", text: "Cut onboarding time by half" })).toEqual([]);
  });

  it("maps Claude's references to facts, oldest first, dropping bad and repeated pairs", () => {
    const list = [
      { id: "a", type: "achievement", text: "Built the SE team from scratch" },
      { id: "b", type: "metric", text: "Hired the first fourteen solutions engineers" },
      { id: "c", type: "skill", text: "Skill: SQL" },
    ];
    expect(factsInput(list)).toContain("F2 [metric] Hired the first fourteen");
    expect(
      resolvePairs(list, {
        pairs: [
          { older: "F2", newer: "F1", reason: "Same team build." },
          { older: "F1", newer: "F2", reason: "Again." },
          { older: "F3", newer: "F3", reason: "Self." },
          { older: "F9", newer: "F1", reason: "Unknown." },
        ],
      }),
    ).toEqual([{ olderId: "a", newerId: "b", reason: "Same team build." }]);
  });

  it("flags what Claude calls a repeat with its reason, sending only type and text, and leaves kept facts alone", async () => {
    const { db } = ctx.database;
    const built = addFact(db, { type: "achievement", text: "Built the Northwind SE team from scratch." });
    const hired = addFact(db, { type: "metric", text: "Hired the first fourteen solutions engineers at Northwind." });
    const parse = vi.fn(async (_body: unknown) => ({
      stop_reason: "end_turn",
      model: "claude-opus-5-5",
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 },
      parsed_output: { pairs: [{ older: "F1", newer: "F2", reason: "Same team build, told two ways." }] },
    }));
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });

    expect(await flagSimilarFactsWithClaude(db, client)).toBe(1);
    const sent = JSON.stringify(parse.mock.calls[0]?.[0]);
    expect(sent).toContain("F1 [achievement] Built the Northwind SE team");
    expect(listSimilarPairs(db)).toEqual([
      expect.objectContaining({ fact: expect.objectContaining({ id: hired }), similarTo: expect.objectContaining({ id: built }), score: null, note: "Same team build, told two ways." }),
    ]);

    resolveSimilarFact(db, hired, "keep_both");
    expect(await flagSimilarFactsWithClaude(db, client)).toBe(0);
    expect(listFacts(db).find((f) => f.id === hired)).toMatchObject({ similarKept: true, similarNote: null });
  });
});
