import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { callsThatFit, lessonSuggestionsInput, MAX_SUGGESTION_CALLS, resolveLessonSuggestions } from "@/lib/ai/lesson-suggestions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, interviewRounds, lessonSuggestions, practiceSessions, questions, scoreReviews, sourceDocuments, type TranscriptSpeakers } from "@/lib/db/schema";
import { callAnswers } from "@/lib/ingest/call-answers";
import { countCall, countRule, keepsUms, measure, showsPattern } from "@/lib/lessons/counted";
import { loadRubrics } from "@/lib/rubrics";
import { addRound, createJob, getJob } from "@/lib/services/jobs";
import { jobLessons } from "@/lib/services/job-lessons";
import { callLessonScores, countingDoc, roundLessonCheck, scoreRoundLessons } from "@/lib/services/lesson-score";
import { addLesson, checkColumns, deleteLesson, isAiScored, isScored, listLessons, saveLessonCheck } from "@/lib/services/lessons";
import { addSuggestedLesson, dismissSuggestedLesson, findLessonsWithAi, matchSuggestedLesson, possibleLessons, reopenSuggestedLesson } from "@/lib/services/possible-lessons";
import { importSource } from "@/lib/services/sources";
import { DEFAULT_WORD_LISTS } from "@/lib/text/delivery-facts";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const plain = "the team agreed the plan with the buyer and we shipped it in the spring after a short review with their leads ";
const clean = (n: number) => plain.repeat(Math.ceil(n / 21)).trim().split(" ").slice(0, n).join(" ");
/** 110 words with fillers through them, and no figure. */
const messy = `So um uh yeah okay well the pilot was, um, run by the team. ${clean(80)} and um you know uh it went, um, you know, fine for all of them.`;

const call = (answers: string[]): TranscriptSpeakers => ({
  speakers: [
    { id: "s1", name: "You" },
    { id: "s2", name: "Mara Venn" },
  ],
  parts: answers.flatMap((text, i) => [
    { speaker: "s2", text: "And what happened after that?", startMs: i * 120_000 },
    { speaker: "s1", text, startMs: i * 120_000 + 5_000 },
  ]),
  labeledBy: "manual",
});
const MESSY = call([messy, messy, messy, messy]);
const counted = (s: TranscriptSpeakers) => countCall(callAnswers(s), s.parts, DEFAULT_WORD_LISTS);

describe("counting a lesson in a call", () => {
  it("rates fillers over the call, and won't call a transcript without um or uh kept", () => {
    const m = measure("fillers", 3, counted(MESSY));
    expect(m).toMatchObject({ kind: "call", applicable: 1, kept: 0 });
    expect(m.counted).toMatch(/a minute$/);
    expect(m.missed.length).toBeGreaterThan(0);
    expect(m.missed[0]?.at).toEqual({ ms: 5_000, exact: true });
    const tidy = call([clean(120), clean(120), clean(120)]);
    expect(keepsUms(tidy.parts)).toBe(false);
    expect(measure("fillers", 3, counted(tidy))).toMatchObject({ applicable: 0, kept: 0 });
    expect(measure("fillers", 3, counted(call([clean(120), clean(120), `um ${clean(120)}`])))).toMatchObject({ applicable: 1, kept: 1 });
    // Too little speech to rate.
    expect(measure("fillers", 3, counted(call([messy])))).toMatchObject({ applicable: 0, counted: "Too short" });
  });

  it("counts long answers, hedges and missing figures answer by answer", () => {
    const c = counted(call([clean(20), `${clean(110)} by 40 percent`, clean(110), "I think maybe it was probably just kind of fine for the team in the end, and that is where we left it for the rest of that spring."]));
    expect(measure("numbers", 1, c)).toMatchObject({ applicable: 2, kept: 1, summary: "1 of 2 longer answers had no figure in them." });
    expect(measure("hedges", 3, c)).toMatchObject({ applicable: 4, kept: 3 });
    expect(measure("length", 200, c).kept).toBe(4);
    expect(measure("length", 30, c).kept).toBeLessThan(4);
  });

  it("shows a pattern only when enough answers miss, and at least two", () => {
    expect(showsPattern("length", { applicable: 3, kept: 2 })).toBe(false);
    expect(showsPattern("length", { applicable: 8, kept: 6 })).toBe(true);
    expect(showsPattern("length", { applicable: 10, kept: 8 })).toBe(false);
    expect(showsPattern("fillers", { applicable: 1, kept: 0 })).toBe(true);
  });

  it("counts from the transcript that kept um and uh", () => {
    const long = { id: "meeting tool", speakers: call([clean(50), clean(50), clean(50), clean(50), clean(50)]) };
    const audio = { id: "recording", speakers: MESSY };
    expect(countingDoc([long, audio])?.id).toBe("recording");
    expect(countingDoc([{ id: "none", speakers: null }])).toBeNull();
  });

  it("saves a counted check with its rule written out, and refuses one with no number", () => {
    expect(checkColumns({ kind: "count", metric: "fillers", target: 3, keptWhen: "ignored", on: true })).toMatchObject({ checkKind: "count", keptWhen: countRule("fillers", 3), countMetric: "fillers", countTarget: 3, checkOn: true });
    expect(() => checkColumns({ kind: "count", metric: "fillers", on: true })).toThrow();
    expect(() => checkColumns({ kind: "count", metric: "length", target: 2, on: true })).toThrow();
    expect(checkColumns({ kind: "answer", keptWhen: "x", metric: "fillers", target: 3, on: true })).toMatchObject({ countMetric: null, countTarget: null });
  });
});

describe("what the model's suggestions become", () => {
  const calls = [{ docId: "d1", round: "Screen", exact: true, answers: callAnswers(MESSY).answers }];
  const base = { title: "Answer the question asked.", detail: "", why: "", kind: "answer" as const, keptWhen: "k", missedWhen: "m" };

  it("keeps only findings that point at a real answer, with quotes that are there", () => {
    const out = resolveLessonSuggestions(
      {
        suggestions: [
          { ...base, evidence: [{ call: 0, answer: 1, quote: "the pilot was, um, run by the team", note: "n" }, { call: 0, answer: 2, quote: "I invented this sentence entirely", note: "n" }, { call: 4, answer: 0, quote: "", note: "" }] },
          { ...base, title: "Nothing behind it", evidence: [{ call: 0, answer: 99, quote: "", note: "" }] },
        ],
      },
      calls,
      "test",
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.title).toBe("Answer the question asked");
    expect(out[0]?.evidence.map((e) => [e.docId, e.part, e.quote])).toEqual([
      ["d1", 3, "the pilot was, um, run by the team"],
      ["d1", 5, ""],
    ]);
  });

  it("sends no speaker names, and only whole calls that fit", () => {
    const input = lessonSuggestionsInput(calls, ["Keep your figures steady"]);
    expect(input).toContain("- Keep your figures steady");
    expect(input).toContain("[C0 A0]");
    expect(input).not.toContain("Mara Venn");
    expect(callsThatFit(Array.from({ length: 9 }, () => calls[0]!))).toHaveLength(MAX_SUGGESTION_CALLS);
    const huge = { ...calls[0]!, answers: [{ ...calls[0]!.answers[0]!, text: "x".repeat(200_000) }] };
    expect(callsThatFit([huge])).toEqual([]);
  });

  it("is listed with what is sent to Claude", () => {
    expect(readFileSync("SECURITY.md", "utf8")).toContain("| Possible lessons from your calls |");
  });
});

describe("possible lessons", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  const rubrics = loadRubrics();
  const view = () => possibleLessons(ctx.database.db, rubrics);
  const keys = () => view().suggested.map((s) => s.key);

  beforeEach(async () => {
    const t = makeTempDir();
    cleanup = t.cleanup;
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: t.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  async function setup(speakers: TranscriptSpeakers[]) {
    const { db } = ctx.database;
    const round = (i: number) => ({ name: `Round ${i + 1}`, date: `2026-12-0${i + 1}`, time: null, interviewers: [], notes: null });
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", round: round(0) });
    for (let i = 1; i < speakers.length; i++) addRound(db, roleId, round(i));
    const rounds = [...(getJob(db, roleId)?.rounds ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    const docs: string[] = [];
    for (const [i, s] of speakers.entries()) {
      const docId = await importSource(ctx, { title: `Call ${i + 1}`, kind: "transcript", text: `Call ${i + 1}. ${s.parts.map((p) => p.text).join(" ")}`, fileName: null, interviewDate: null, consentConfirmed: true, roleId, roundId: rounds[i]!.id });
      db.update(sourceDocuments).set({ speakers: s }).where(eq(sourceDocuments.id, docId)).run();
      docs.push(docId);
    }
    return { db, roleId, rounds: rounds.map((r) => r.id), docs };
  }

  it("suggests a pattern seen in two calls, and keeps one seen once apart", async () => {
    await setup([MESSY, call([clean(60), clean(60), clean(60), `um ${clean(130)} in 2024 for 12 teams`])]);
    expect(keys()).not.toContain("count:fillers");
    expect(view().once.map((s) => s.key)).toContain("count:fillers");
  });

  it("adds a counted lesson that scores every labeled call with no AI", async () => {
    const { db, roleId, rounds } = await setup([MESSY, MESSY]);
    const s = view().suggested.find((x) => x.key === "count:fillers");
    expect(s).toMatchObject({ source: "counted", seen: "2 of 2 calls", seenIn: 2 });
    expect(s?.calls).toHaveLength(2);

    const id = addSuggestedLesson(db, rubrics, "count:fillers", 4);
    const lesson = listLessons(db).find((l) => l.id === id)!;
    expect(lesson).toMatchObject({ checkKind: "count", countMetric: "fillers", countTarget: 4, checkOn: true });
    expect([isScored(lesson), isAiScored(lesson)]).toEqual([true, false]);
    expect(keys()).not.toContain("count:fillers");
    expect(view().known.find((k) => k.lesson.id === id)?.item.why).toContain("the target is 4");

    expect(callLessonScores(db)).toHaveLength(2);
    expect(roundLessonCheck(db, rounds[0]!)).toMatchObject({ scoredLessons: 1, aiLessons: 0, aiChecked: false, followed: { percent: 0 }, check: { model: null } });
    // Nothing for the model to do, so no AI check is offered or run.
    await expect(scoreRoundLessons(db, {} as ClaudeClient, rounds[0]!)).rejects.toMatchObject({ code: "NO_LESSONS" });
    expect(jobLessons(db, []).rounds).toEqual([]);
    expect(roleId).toBeTruthy();

    // Loosening the limit rescores every call at once; deleting the lesson opens the pattern again.
    saveLessonCheck(db, id, { kind: "count", metric: "fillers", target: 20, on: true });
    expect(roundLessonCheck(db, rounds[0]!).followed?.percent).toBe(100);
    deleteLesson(db, id);
    expect(keys()).toContain("count:fillers");
  });

  it("shows counted and AI-judged lessons side by side, and only the judged ones go to the model", async () => {
    const { db, rounds } = await setup([MESSY]);
    const ai = addLesson(db, { title: "Name the product" });
    saveLessonCheck(db, ai, { kind: "answer", keptWhen: "Names it.", on: true });
    const count = addLesson(db, { title: "Fewer fillers" });
    saveLessonCheck(db, count, { kind: "count", metric: "fillers", target: 3, on: true });
    expect(roundLessonCheck(db, rounds[0]!)).toMatchObject({ aiChecked: false, aiLessons: 1, check: { model: null } });
    let sent = "";
    const client = {
      async generateStructured(req: { input: string }) {
        sent = req.input;
        return { data: { lessons: [{ lesson: 0, kept: [0, 1, 2, 3], missed: [], best: 0, bestQuote: "", verdict: "kept", summary: "" }] }, model: "m" };
      },
    } as unknown as ClaudeClient;
    expect(await scoreRoundLessons(db, client, rounds[0]!)).toMatchObject({ percent: 50, counted: 2 });
    expect(sent).not.toContain("Fewer fillers");
    const v = roundLessonCheck(db, rounds[0]!);
    expect(v).toMatchObject({ aiChecked: true, lessonsChanged: false });
    expect(v.check?.results.map((r) => r.lessonId)).toEqual([ai, count]);
  });

  it("remembers dismissed and same-as, and brings a dismissed one back only when clearly worse", async () => {
    const { db } = await setup([MESSY, MESSY]);
    dismissSuggestedLesson(db, rubrics, "count:fillers");
    expect(keys()).not.toContain("count:fillers");
    expect(view().dismissed.map((s) => s.key)).toEqual(["count:fillers"]);
    const row = db.select().from(lessonSuggestions).get()!;
    db.update(lessonSuggestions).set({ level: (row.level ?? 0) / 2 }).run();
    expect(keys()).toContain("count:fillers");
    dismissSuggestedLesson(db, rubrics, "count:fillers");
    reopenSuggestedLesson(db, rubrics, "count:fillers");
    expect(keys()).toContain("count:fillers");

    const id = addLesson(db, { title: "Slow down" });
    matchSuggestedLesson(db, rubrics, "count:fillers", id);
    expect(view().known).toMatchObject([{ lesson: { id }, guess: false }, ...view().known.slice(1)]);
    expect(() => matchSuggestedLesson(db, rubrics, "count:nothing", id)).toThrow();
  });

  it("takes a lesson worded like the count as covering it, until told otherwise", async () => {
    const { db } = await setup([MESSY, MESSY]);
    const id = addLesson(db, { title: "Cut the filler words" });
    expect(view().known.find((k) => k.item.key === "count:fillers")).toMatchObject({ lesson: { id }, guess: true });
    reopenSuggestedLesson(db, rubrics, "count:fillers");
    expect(keys()).toContain("count:fillers");
  });

  it("suggests a rubric part that scores low in two calls, using the user's own score where they changed it", async () => {
    const { db, docs } = await setup([call([clean(30)]), call([clean(30)])]);
    const rubric = rubrics.find((r) => r.id === "behavioral")!;
    const questionId = db.insert(questions).values({ text: "Tell me about a pilot.", category: "behavioral" }).returning({ id: questions.id }).get().id;
    const ids = docs.flatMap((sourceDocId) => {
      const sessionId = db.insert(practiceSessions).values({ mode: "import", filters: { sourceDocId } }).returning({ id: practiceSessions.id }).get().id;
      return [1, 2].map(
        (attemptNo) =>
          db
            .insert(attempts)
            .values({ questionId, sessionId, attemptNo, transcript: "x", transcriptSource: "imported", rubricId: rubric.id, rubricVersion: rubric.version, status: "scored", dimensionScores: [{ key: "impact", score: 2, rationale: "" }, { key: "delivery", score: 1, rationale: "" }] })
            .returning({ id: attempts.id })
            .get().id,
      );
    });
    expect(view().suggested.find((s) => s.source === "scores")).toMatchObject({ key: "score:impact", seen: "2 of 2 calls", check: { kind: "answer" } });
    expect(keys()).not.toContain("score:delivery");
    const id = addSuggestedLesson(db, rubrics, "score:impact");
    expect(listLessons(db).find((l) => l.id === id)).toMatchObject({ checkKind: "answer", checkOn: false });
    deleteLesson(db, id);
    // The user raised both scores in one call: only one weak call is left.
    for (const attemptId of ids.slice(0, 2)) db.insert(scoreReviews).values({ attemptId, methodology: "classic", rubricId: rubric.id, rubricVersion: rubric.version, claudeScores: { impact: 2 }, scores: { impact: 5 }, notes: {} }).run();
    expect(keys()).not.toContain("score:impact");
    expect(view().once.map((s) => s.key)).toContain("score:impact");
  });

  it("lists undecided debrief points", async () => {
    const { db, rounds, roleId } = await setup([call([clean(30)])]);
    db.update(interviewRounds).set({ debrief: { rating: 3, topics: "", wentWell: "", improve: "- Pause before giving numbers", nextSteps: "" } }).where(eq(interviewRounds.id, rounds[0]!)).run();
    expect(view().suggested).toMatchObject([{ source: "debrief", title: "Pause before giving numbers", point: { roleId, roundId: rounds[0] } }]);
  });

  it("stores what the model finds, replaces only undecided findings and never repeats a decided one", async () => {
    const { db } = await setup([MESSY, MESSY]);
    const find = (...titles: string[]) =>
      ({
        async generateStructured(req: { input: string }) {
          sent = req.input;
          return { data: { suggestions: titles.map((title) => ({ title, detail: "", why: "w", kind: "answer", keptWhen: "k", missedWhen: "", evidence: [{ call: 0, answer: 0, quote: "", note: "n" }, { call: 1, answer: 0, quote: "", note: "n" }] })) }, model: "m" };
        },
      }) as unknown as ClaudeClient;
    let sent = "";
    addLesson(db, { title: "Keep your figures steady" });
    expect(await findLessonsWithAi(db, find("Answer what was asked", "Close with a question", "Keep your figures steady"))).toEqual({ found: 2, calls: 2 });
    expect(sent).toContain("- Keep your figures steady");
    const ai = () => view().suggested.filter((s) => s.source === "ai").map((s) => s.title);
    expect(ai()).toEqual(["Answer what was asked", "Close with a question"]);
    const [first] = view().suggested.filter((s) => s.source === "ai");
    dismissSuggestedLesson(db, rubrics, first!.key);
    expect(await findLessonsWithAi(db, find("Answer what was asked", "Name the outcome"))).toEqual({ found: 1, calls: 2 });
    expect(sent).toContain("- Answer what was asked");
    expect(ai()).toEqual(["Name the outcome"]);
    expect(view().dismissed.map((s) => s.title)).toEqual(["Answer what was asked"]);
    reopenSuggestedLesson(db, rubrics, first!.key);
    expect(ai()).toContain("Answer what was asked");
  });

  it("asks for a labeled call before sending anything", async () => {
    await expect(findLessonsWithAi(ctx.database.db, {} as ClaudeClient)).rejects.toThrow(/Label who said what/);
    expect(view()).toEqual({ calls: 0, suggested: [], once: [], known: [], dismissed: [] });
  });
});
