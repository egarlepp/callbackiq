import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { AI_FEATURE_IDS } from "@/lib/ai/features";
import { lessonScoreInput, resolveDraftedChecks, resolveLessonScore, verifiedQuote, type ScoredLesson } from "@/lib/ai/lesson-score";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments, type TranscriptSpeakers } from "@/lib/db/schema";
import { callAnswers, formatDuration } from "@/lib/ingest/call-answers";
import { createJob, getJob } from "@/lib/services/jobs";
import { callLessonScores, draftMissingChecks, lessonsFollowed, LessonScoreError, lessonTrends, roundLessonCheck, scoreRoundLessons } from "@/lib/services/lesson-score";
import { addLesson, isScored, listLessons, saveLessonCheck } from "@/lib/services/lessons";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const LONG_ANSWER =
  "Back when I ran the east team in 2019 we had a lot of pilots that never ended. This year at Ostrava Labs I ran fourteen pilots and eleven closed, because we wrote the success criteria with the buyer before day one.";
const SHORT_ANSWER = "We scoped it to their sign-in flow and the two connectors they run today, and I built the first one myself in March so the team could see it work.";
const SPEAKERS: TranscriptSpeakers = {
  speakers: [
    { id: "s1", name: "You" },
    { id: "s2", name: "Mara Venn" },
  ],
  parts: [
    { speaker: "s2", text: "Thanks for joining. How do you make sure a pilot ends in a decision?", startMs: 0 },
    { speaker: "s1", text: LONG_ANSWER, startMs: 10_000 },
    { speaker: "s2", text: "And how technical do you get?", startMs: 130_000 },
    { speaker: "s1", text: "Quite.", startMs: 135_000 },
    { speaker: "s2", text: "Tell me more about the scope.", startMs: 137_000 },
    { speaker: "s1", text: SHORT_ANSWER, startMs: 140_000 },
  ],
  labeledBy: "manual",
};

const LESSONS: ScoredLesson[] = [
  { id: "a", title: "Keep answers to 60 to 90 seconds", text: "", kind: "answer", keptWhen: "The answer runs 60 to 90 seconds.", missedWhen: "It runs past 90 seconds.", appliesTo: "" },
  { id: "b", title: "Keep your figures steady", text: "", kind: "call", keptWhen: "Every figure is said the same way each time.", missedWhen: "", appliesTo: "" },
  { id: "c", title: "Use product specifics", text: "", kind: "answer", keptWhen: "Names the product.", missedWhen: "", appliesTo: "Technical questions" },
];

describe("the user's answers in a call", () => {
  it("joins their parts, measures them and skips one-word turns", () => {
    const { answers, exact } = callAnswers(SPEAKERS);
    expect(exact).toBe(true);
    expect(answers.map((a) => a.part)).toEqual([1, 5]);
    expect(answers[0]).toMatchObject({ startMs: 10_000, durationMs: 120_000 });
    expect(answers[0]?.prior).toContain("ends in a decision?");
    // The skipped "Quite." and the question before it are both what came before the next answer.
    expect(answers[1]?.prior).toBe("Tell me more about the scope.");
    expect(formatDuration(112_000)).toBe("1 min 52 s");
    expect(formatDuration(48_000)).toBe("48 s");
  });

  it("estimates times from the words when there is no recording", () => {
    const { answers, exact } = callAnswers({ ...SPEAKERS, parts: SPEAKERS.parts.map(({ startMs: _s, ...p }) => p) });
    expect(exact).toBe(false);
    expect(answers[0]?.durationMs).toBeGreaterThan(0);
  });
});

describe("what the model's lesson answer becomes", () => {
  const { answers } = callAnswers(SPEAKERS);
  const req = { lessons: LESSONS, answers };

  it("sends the lessons with their checks and the measured answers", () => {
    const input = lessonScoreInput({ ...req, exact: true, round: "Hiring manager" });
    expect(input).toContain("[L0] (each answer) Keep answers to 60 to 90 seconds");
    expect(input).toContain("[L1] (whole call) Keep your figures steady");
    expect(input).toContain("Applies to: Technical questions");
    expect(input).toContain("[A0] at 0:10, 2 min 00 s");
    expect(input).not.toContain("Mara Venn");
  });

  it("keeps a quote only when the transcript says it", () => {
    expect(verifiedQuote("“Back when I ran the East team in 2019”", LONG_ANSWER)).toBe("Back when I ran the East team in 2019");
    expect(verifiedQuote("I led a huge team for decades", LONG_ANSWER)).toBe("");
  });

  it("works the counts out in code, a miss winning over a keep", () => {
    const results = resolveLessonScore(
      {
        lessons: [
          { lesson: 0, kept: [0, 1, 9], missed: [{ answer: 0, quote: "", note: "Ran 2 min, 30 s over." }], best: 1, bestQuote: "I built the first one myself in March", verdict: "missed", summary: "One of two ran long." },
          { lesson: 1, kept: [], missed: [], best: -1, bestQuote: "", verdict: "kept", summary: "Fourteen and eleven were said once each." },
          { lesson: 7, kept: [0], missed: [], best: 0, bestQuote: "", verdict: "kept", summary: "Not a lesson." },
        ],
      },
      req,
    );
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ lessonId: "a", applicable: 2, kept: 1, best: { part: 5, quote: "I built the first one myself in March" } });
    expect(results[0]?.missed).toEqual([{ part: 1, quote: "", note: "Ran 2 min, 30 s over." }]);
    expect(results[1]).toMatchObject({ kind: "call", applicable: 1, kept: 1 });
    // The model skipped the third lesson: it did not come up, and is left out of the score.
    expect(results[2]).toMatchObject({ lessonId: "c", applicable: 0, kept: 0 });
    expect(lessonsFollowed(results)).toEqual({ percent: 75, counted: 2, fullyKept: 1, weakest: "Keep answers to 60 to 90 seconds" });
  });

  it("counts a whole-call lesson as missed when a slip is listed, whatever the verdict", () => {
    const [, call] = resolveLessonScore(
      { lessons: [{ lesson: 1, kept: [], missed: [{ answer: 0, quote: "fourteen pilots", note: "Said as fourteen here and about a dozen later." }], best: -1, bestQuote: "", verdict: "kept", summary: "" }] },
      req,
    );
    expect(call).toMatchObject({ applicable: 1, kept: 0 });
    expect(call?.missed[0]?.quote).toBe("fourteen pilots");
    expect(lessonsFollowed([]).percent).toBeNull();
  });

  it("turns a drafted check with nothing to judge by into a reminder", () => {
    const drafts = resolveDraftedChecks(
      {
        checks: [
          { lesson: 0, kind: "answer", keptWhen: " You open with this year's work. ", missedWhen: "", appliesTo: "Behavioral questions" },
          { lesson: 1, kind: "call", keptWhen: "", missedWhen: "", appliesTo: "x" },
          { lesson: 1, kind: "answer", keptWhen: "again", missedWhen: "", appliesTo: "" },
          { lesson: 5, kind: "answer", keptWhen: "nope", missedWhen: "", appliesTo: "" },
        ],
      },
      [{ id: "a" }, { id: "b" }],
    );
    expect(drafts).toEqual([
      { id: "a", kind: "answer", keptWhen: "You open with this year's work.", missedWhen: "", appliesTo: "Behavioral questions" },
      { id: "b", kind: "reminder", keptWhen: "", missedWhen: "", appliesTo: "x" },
    ]);
  });

  it("is listed with the other AI calls", () => {
    expect(AI_FEATURE_IDS).toEqual(expect.arrayContaining(["lesson-score", "lesson-checks"]));
    const security = readFileSync("SECURITY.md", "utf8");
    expect(security).toContain("| Lessons followed in a call |");
    expect(security).toContain("| Lesson check drafts |");
  });
});

describe("checking a call against the lessons", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("scores only lessons with scoring on, stores the result and shows it across calls", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Hiring manager", date: "2026-12-04", time: "14:00", interviewers: [], notes: null },
    });
    const roundId = getJob(db, roleId)?.rounds[0]?.id ?? "";
    const docId = await importSource(ctx, { title: "HM call", kind: "transcript", text: SPEAKERS.parts.map((p) => p.text).join(" "), fileName: null, interviewDate: null, consentConfirmed: true, roleId, roundId });

    const length = addLesson(db, { title: "Keep answers to 60 to 90 seconds" });
    const belief = addLesson(db, { title: "Short demos beat long ones" });
    const draft = addLesson(db, { title: "Lead with recent work" });
    expect(() => saveLessonCheck(db, length, { kind: "answer", on: true })).toThrow();
    saveLessonCheck(db, length, { kind: "answer", missedWhen: "It runs past 90 seconds.", on: true });
    saveLessonCheck(db, belief, { kind: "reminder", keptWhen: "ignored", on: true });
    expect(listLessons(db).map(isScored)).toEqual([true, false, false]);
    expect(listLessons(db)[1]).toMatchObject({ checkKind: "reminder", keptWhen: "", checkOn: false });

    let sent = "";
    const client = {
      async generateStructured(req: { input: string; feature: string }) {
        if (req.feature === "lesson-checks") {
          sent = req.input;
          return { data: { checks: [{ lesson: 0, kind: "answer", keptWhen: "You open with this year's work.", missedWhen: "", appliesTo: "" }] }, model: "test" };
        }
        expect(req.feature).toBe("lesson-score");
        sent = req.input;
        return {
          data: { lessons: [{ lesson: 0, kept: [1], missed: [{ answer: 0, quote: "Back when I ran the east team in 2019", note: "Ran 2 min." }], best: 1, bestQuote: "", verdict: "missed", summary: "One of two ran long." }] },
          model: "test-model",
        };
      },
    } as unknown as ClaudeClient;

    await expect(scoreRoundLessons(db, client, roundId)).rejects.toMatchObject({ code: "NO_TRANSCRIPT" });
    expect(roundLessonCheck(db, roundId)).toMatchObject({ scoredLessons: 1, lessons: 3, hasTranscript: true, docId: null, check: null });

    db.update(sourceDocuments).set({ speakers: SPEAKERS }).where(eq(sourceDocuments.id, docId)).run();
    expect(await scoreRoundLessons(db, client, roundId)).toMatchObject({ percent: 50, counted: 1, fullyKept: 0 });
    expect(sent).toContain("Keep answers to 60 to 90 seconds");
    expect(sent).not.toContain("Short demos beat long ones");
    expect(sent).not.toContain("Lead with recent work");

    const view = roundLessonCheck(db, roundId);
    expect(view).toMatchObject({ outdated: false, lessonsChanged: false, followed: { percent: 50 } });
    expect(view.check).toMatchObject({ docId, answers: 2, model: "test-model" });
    expect(view.check?.results[0]?.missed[0]).toMatchObject({ part: 1, quote: "Back when I ran the east team in 2019" });

    const calls = callLessonScores(db);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ roundId, round: "Hiring manager", company: "Larkspur Data", followed: { percent: 50 } });
    expect(callLessonScores(db, "another-job")).toEqual([]);
    expect(lessonTrends(calls).get(length)).toEqual({ calls: 1, missedIn: 1, percent: 50 });

    // A drafted check arrives switched off, and only for lessons without one.
    expect(await draftMissingChecks(db, client)).toBe(1);
    expect(sent).toContain("Lead with recent work");
    expect(sent).not.toContain("Keep answers");
    expect(listLessons(db).find((l) => l.id === draft)).toMatchObject({ checkKind: "answer", checkOn: false, keptWhen: "You open with this year's work." });
    expect(roundLessonCheck(db, roundId).lessonsChanged).toBe(false);

    // Turning it on changes what a call is scored against; editing the transcript makes the check out of date.
    saveLessonCheck(db, draft, { kind: "answer", keptWhen: "You open with this year's work.", on: true });
    expect(roundLessonCheck(db, roundId).lessonsChanged).toBe(true);
    db.update(sourceDocuments).set({ speakers: { ...SPEAKERS, parts: SPEAKERS.parts.slice(0, 4) } }).where(eq(sourceDocuments.id, docId)).run();
    expect(roundLessonCheck(db, roundId).outdated).toBe(true);
  });

  it("refuses a call with no scored lessons or no answers", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", round: { name: "Screen", date: "2026-12-04", time: null, interviewers: [], notes: null } });
    const roundId = getJob(db, roleId)?.rounds[0]?.id ?? "";
    const docId = await importSource(ctx, { title: "Screen", kind: "transcript", text: "Hello there. Thanks.", fileName: null, interviewDate: null, consentConfirmed: true, roleId, roundId });
    db.update(sourceDocuments).set({ speakers: SPEAKERS }).where(eq(sourceDocuments.id, docId)).run();
    const client = {} as ClaudeClient;
    await expect(scoreRoundLessons(db, client, roundId)).rejects.toBeInstanceOf(LessonScoreError);
    await expect(scoreRoundLessons(db, client, roundId)).rejects.toMatchObject({ code: "NO_LESSONS" });
    saveLessonCheck(db, addLesson(db, { title: "Keep your figures steady" }), { kind: "call", keptWhen: "Figures match.", on: true });
    db.update(sourceDocuments).set({ speakers: { ...SPEAKERS, parts: SPEAKERS.parts.filter((p) => p.speaker === "s2") } }).where(eq(sourceDocuments.id, docId)).run();
    await expect(scoreRoundLessons(db, client, roundId)).rejects.toMatchObject({ code: "NO_ANSWERS" });
  });
});
