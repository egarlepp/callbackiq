import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { loadConfig } from "@/lib/config";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { aiAnswers, attempts, companies, interviewRounds, practiceSessions, questions, questionSources, roles } from "@/lib/db/schema";
import { addQuestion, listQuestions, parseAskedInFilter, roundNumberLabel, roundNumberMatches } from "@/lib/services/bank";
import { questionAnswers } from "@/lib/services/bank-answers";
import { listPracticeSessions } from "@/lib/services/practice";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("asked-in filter values", () => {
  it("reads round numbers written #n, caps them at 7+, and passes round kinds through", () => {
    expect(parseAskedInFilter("#3")).toEqual({ roundNumber: 3 });
    expect(parseAskedInFilter("#9")).toEqual({ roundNumber: 7 });
    expect(parseAskedInFilter("#0")).toEqual({});
    expect(parseAskedInFilter("Recruiter screen")).toEqual({ askedIn: "Recruiter screen" });
    expect(parseAskedInFilter(undefined)).toEqual({});
    expect(roundNumberLabel(7)).toBe("Round 7+");
    expect(roundNumberLabel(2)).toBe("Round 2");
    expect(roundNumberMatches(9, 7)).toBe(true);
    expect(roundNumberMatches(6, 7)).toBe(false);
    expect(roundNumberMatches(2, 2)).toBe(true);
  });
});

describe("question bank: add one question, round filter, search", () => {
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

  function job() {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Fernbrook Logistics" }).returning().get();
    return db.insert(roles).values({ companyId: co.id, title: "Head of Solutions", regions: ["EMEA"] }).returning().get();
  }

  it("adds a question with a job and a written answer, without counting as a practice session", () => {
    const { db } = ctx.database;
    const role = job();
    const r = addQuestion(db, { text: "  How do you run a pilot readout? ", category: "technical", theme: "Pilots", roleId: role.id, answer: "I open with the success criteria we agreed.", answerKind: "prep" });
    expect(r).toMatchObject({ merged: false, answerSaved: true });
    const q = db.select().from(questions).where(eq(questions.id, r.questionId)).get()!;
    expect(q).toMatchObject({ text: "How do you run a pilot readout?", category: "technical", theme: "Pilots", regions: ["EMEA"] });
    expect(listQuestions(db, { roleId: role.id }).map((x) => x.id)).toEqual([r.questionId]);
    const mine = questionAnswers(db).get(r.questionId)!.mine;
    expect(mine).toEqual([expect.objectContaining({ kind: "written", text: "I open with the success criteria we agreed." })]);
    expect(listPracticeSessions(db)).toEqual([]);
  });

  it("keeps an interview answer in an import session and adds no answer when it is blank", () => {
    const { db } = ctx.database;
    const said = addQuestion(db, { text: "Why are you looking now?", category: "motivation", answer: "The team I built is in good hands.", answerKind: "interview" });
    expect(questionAnswers(db).get(said.questionId)!.mine[0]!.kind).toBe("interview");
    expect(db.select().from(practiceSessions).all().map((s) => s.mode)).toEqual(["import"]);
    const bare = addQuestion(db, { text: "What is your biggest weakness?", category: "behavioral", answer: "   " });
    expect(bare.answerSaved).toBe(false);
    expect(db.select().from(attempts).where(eq(attempts.questionId, bare.questionId)).all()).toEqual([]);
  });

  it("files a repeat under the question already in the bank instead of adding a second", () => {
    const { db } = ctx.database;
    const role = job();
    const existing = db.insert(questions).values({ text: "Tell me about a lost deal.", category: "behavioral" }).returning().get();
    const r = addQuestion(db, { text: "Tell me about a deal you lost.", category: "closing", roleId: role.id, answer: "We lost on price.", mergeInto: existing.id });
    expect(r).toMatchObject({ questionId: existing.id, merged: true, answerSaved: true });
    expect(db.select().from(questions).all()).toHaveLength(1);
    expect(db.select().from(questions).where(eq(questions.id, existing.id)).get()).toMatchObject({ text: "Tell me about a lost deal.", category: "behavioral" });
    expect(db.select().from(questionSources).where(eq(questionSources.questionId, existing.id)).all()).toHaveLength(1);
  });

  it("refuses a too-short question and an unknown job", () => {
    const { db } = ctx.database;
    expect(() => addQuestion(db, { text: "Hi", category: "behavioral" })).toThrow(/at least 5/);
    expect(() => addQuestion(db, { text: "Why this company?", category: "motivation", roleId: "missing" })).toThrow(/no longer in the app/);
    expect(db.select().from(questions).all()).toEqual([]);
  });

  it("filters by interview round number, with 7+ for later rounds", () => {
    const { db } = ctx.database;
    const role = job();
    const ids: string[] = [];
    for (let i = 1; i <= 8; i++) {
      const round = db.insert(interviewRounds).values({ roleId: role.id, name: `Step ${i}`, date: `2026-11-${String(i).padStart(2, "0")}` }).returning().get();
      const q = db.insert(questions).values({ text: `Question number ${i}?`, category: "behavioral" }).returning().get();
      db.insert(questionSources).values({ questionId: q.id, roleId: role.id, roundId: round.id }).run();
      ids.push(q.id);
    }
    expect(listQuestions(db, { roundNumber: 2 }).map((q) => q.id)).toEqual([ids[1]]);
    expect(listQuestions(db, { roundNumber: 7 }).map((q) => q.id)).toEqual([ids[6], ids[7]]);
  });

  it("searches your own answers and AI answers as well as best answers", () => {
    const { db } = ctx.database;
    const spoken = addQuestion(db, { text: "Tell me about a hard renewal.", category: "behavioral", answer: "The Quillmark renewal came down to one champion.", answerKind: "interview" }).questionId;
    const ai = db.insert(questions).values({ text: "How do you price a pilot?", category: "technical" }).returning().get();
    db.insert(aiAnswers).values({ questionId: ai.id, methodology: "classic", answer: [{ text: "I anchor on the Ostrava benchmark.", factIds: [], gap: null, framing: false }], factCount: 0 }).run();
    db.insert(questions).values({ text: "Unrelated question?", category: "closing" }).run();
    expect(listQuestions(db, { search: "quillmark" }).map((q) => q.id)).toEqual([spoken]);
    expect(listQuestions(db, { search: "ostrava" }).map((q) => q.id)).toEqual([ai.id]);
  });
});
