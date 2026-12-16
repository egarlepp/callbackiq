import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { loadConfig } from "@/lib/config";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { aiAnswers, attempts, companies, questions, questionSources, roles } from "@/lib/db/schema";
import { addQuestion, listQuestions } from "@/lib/services/bank";
import { questionAnswers } from "@/lib/services/bank-answers";
import { findSimilar } from "@/lib/services/dedup";
import { addWordings, bankCandidates, deleteWording, linkQuestions, makeWordingMain, unlinkWording } from "@/lib/services/question-links";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("questions that ask the same thing", () => {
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

  const sentence = (text: string) => [{ text, factIds: [], gap: null, framing: false }];

  it("adds a question with other wordings, lists them under it and searches them", () => {
    const { db } = ctx.database;
    const r = addQuestion(db, {
      text: "Tell me about a deal you lost.",
      category: "behavioral",
      wordings: ["What deal got away from you?", " ", "Tell me about a deal you lost.", "Describe a loss and what you changed."],
    });
    expect(r.wordingsAdded).toBe(2);
    const bank = listQuestions(db);
    expect(bank).toHaveLength(1);
    expect(bank[0]!.wordings.map((w) => w.text)).toEqual(["What deal got away from you?", "Describe a loss and what you changed."]);
    expect(listQuestions(db, { search: "got away" }).map((q) => q.id)).toEqual([r.questionId]);
    // A look-alike of a wording is matched to the main question, once.
    const similar = findSimilar("Which deal got away from you?", bankCandidates(db));
    expect(similar.map((s) => s.id)).toEqual([r.questionId]);
    expect(() => addWordings(db, r.questionId, ["Hi"])).toThrow(/at least 5/);
    expect(addWordings(db, r.questionId, ["what deal got  away from you?"])).toBe(0);
  });

  it("links questions into one: askings and answers move, a second best-method answer stays behind", () => {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Fernbrook Logistics" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Head of Solutions" }).returning().get();
    const main = addQuestion(db, { text: "Why are you leaving your role?", category: "motivation", answer: "The team is in good hands." }).questionId;
    const other = addQuestion(db, { text: "What is pushing you to look outside?", category: "motivation", theme: "Motivation", roleId: job.id, answer: "I want a bigger build." }).questionId;
    const third = addQuestion(db, { text: "Why now?", category: "closing", wordings: ["Why move at this point?"] }).questionId;
    db.update(questions).set({ askedIn: ["Recruiter screen"], regions: ["EMEA"] }).where(eq(questions.id, other)).run();
    db.insert(aiAnswers).values({ questionId: main, methodology: "classic", answer: sentence("Main AI answer."), factCount: 0 }).run();
    db.insert(aiAnswers).values({ questionId: other, methodology: "classic", answer: sentence("Other classic."), factCount: 0 }).run();
    db.insert(aiAnswers).values({ questionId: other, methodology: "demo", answer: sentence("Other demo."), factCount: 0 }).run();

    expect(linkQuestions(db, { mainId: main, otherIds: [other, third, main, "missing"] })).toBe(2);

    const bank = listQuestions(db);
    expect(bank.map((q) => q.id)).toEqual([main]);
    expect(bank[0]!).toMatchObject({ theme: "Motivation", askedIn: ["Recruiter screen"], regions: ["EMEA"], category: "motivation" });
    expect(bank[0]!.wordings.map((w) => w.text).sort()).toEqual(["What is pushing you to look outside?", "Why move at this point?", "Why now?"]);
    expect(bank[0]!.jobs.map((j) => j.roleId)).toEqual([job.id]);
    expect(db.select().from(questionSources).where(eq(questionSources.questionId, other)).all()).toEqual([]);
    expect(db.select().from(attempts).where(eq(attempts.questionId, main)).all()).toHaveLength(2);
    const answers = questionAnswers(db).get(main)!;
    expect(answers.mine).toHaveLength(2);
    expect(answers.ai.map((a) => [a.methodology, a.answer[0]!.text])).toEqual([
      ["classic", "Main AI answer."],
      ["demo", "Other demo."],
    ]);
    // The classic AI answer the main question had no room for stays with the linked wording.
    expect(db.select().from(aiAnswers).where(eq(aiAnswers.questionId, other)).all().map((a) => a.methodology)).toEqual(["classic"]);

    unlinkWording(db, other);
    expect(listQuestions(db).map((q) => q.id).sort()).toEqual([main, other].sort());
    expect(questionAnswers(db).get(other)?.mine ?? []).toEqual([]);
    expect(() => unlinkWording(db, other)).toThrow(/no longer linked/);
  });

  it("refuses a link without a main bank question or without others", () => {
    const { db } = ctx.database;
    const a = addQuestion(db, { text: "How do you coach a new SE?", category: "behavioral", wordings: ["How do you ramp a new hire?"] }).questionId;
    const wording = listQuestions(db)[0]!.wordings[0]!.id;
    expect(() => linkQuestions(db, { mainId: wording, otherIds: [a] })).toThrow(/main one/);
    expect(() => linkQuestions(db, { mainId: a, otherIds: [a] })).toThrow(/at least two/);
    expect(() => linkQuestions(db, { mainId: a, otherIds: [wording] })).toThrow(/at least two/);
  });

  it("makes a wording the main one and deletes a wording without touching the question", () => {
    const { db } = ctx.database;
    const id = addQuestion(db, { text: "Walk me through your background.", category: "behavioral", answer: "I started as an SE.", wordings: ["Tell me about yourself.", "Give me your story."] }).questionId;
    const [first, second] = listQuestions(db)[0]!.wordings;
    makeWordingMain(db, first!.id);
    let q = listQuestions(db)[0]!;
    expect(q).toMatchObject({ id, text: "Tell me about yourself." });
    expect(q.wordings.map((w) => w.text)).toEqual(["Walk me through your background.", "Give me your story."]);
    expect(questionAnswers(db).get(id)!.mine).toHaveLength(1);
    deleteWording(db, second!.id);
    deleteWording(db, id);
    q = listQuestions(db)[0]!;
    expect(q.wordings.map((w) => w.text)).toEqual(["Walk me through your background."]);
  });
});
