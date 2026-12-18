import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewRounds, lessons, sourceDocuments, type TranscriptSpeakers } from "@/lib/db/schema";
import { cellFor, debriefPoints, type FocusCandidate, meanPercent, pickFocus, pointKey } from "@/lib/jobs/job-lessons";
import { listProcess } from "@/lib/services/hiring-process";
import { addLessonFromDebrief, checkJobRounds, jobLessons, keepDebriefPointForJob, matchDebriefPoint, reopenDebriefPoint } from "@/lib/services/job-lessons";
import { createJob, getJob } from "@/lib/services/jobs";
import { addLesson, saveLessonCheck } from "@/lib/services/lessons";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

describe("a lesson's cell for a round", () => {
  it("reads kept, partly, missed and didn't come up from the check", () => {
    const open = { upcoming: false, reminder: false };
    expect(cellFor({ applicable: 2, kept: 2 }, open)).toBe("kept");
    expect(cellFor({ applicable: 3, kept: 1 }, open)).toBe("partial");
    expect(cellFor({ applicable: 2, kept: 0 }, open)).toBe("missed");
    expect(cellFor({ applicable: 0, kept: 0 }, open)).toBe("none");
    expect(cellFor(undefined, open)).toBe("unchecked");
    expect(cellFor(undefined, { upcoming: true, reminder: false })).toBe("upcoming");
    expect(cellFor({ applicable: 1, kept: 0 }, { upcoming: false, reminder: true })).toBe("reminder");
  });

  it("averages only the rounds a lesson came up in", () => {
    expect(meanPercent([1, 0.5])).toBe(75);
    expect(meanPercent([])).toBeNull();
  });
});

describe("the lessons to focus on before the next round", () => {
  const miss = (roundName: string, order: number, rate: number) => ({ roundName, order, rate, finding: rate < 1 ? { part: 1, quote: "", note: `Slipped in ${roundName}` } : null });

  it("puts lessons missed in more rounds and in the latest round first", () => {
    const candidates: FocusCandidate[] = [
      { lessonId: "kept", rounds: [miss("Screen", 0, 1), miss("Hiring manager", 1, 1)], fromDebrief: false },
      { lessonId: "twice", rounds: [miss("Screen", 0, 0.5), miss("Hiring manager", 1, 0)], fromDebrief: false },
      { lessonId: "early", rounds: [miss("Screen", 0, 0)], fromDebrief: false },
      { lessonId: "latest", rounds: [miss("Hiring manager", 1, 0.5)], fromDebrief: false },
    ];
    const picks = pickFocus(candidates);
    expect(picks.map((p) => p.lessonId)).toEqual(["twice", "latest", "early"]);
    expect(picks[0]).toMatchObject({ missedIn: ["Screen", "Hiring manager"], evidence: { roundName: "Hiring manager" } });
  });

  it("offers a lesson from this job's debrief until a checked call keeps it", () => {
    const fresh: FocusCandidate = { lessonId: "debrief", rounds: [], fromDebrief: true };
    expect(pickFocus([fresh]).map((p) => p.lessonId)).toEqual(["debrief"]);
    expect(pickFocus([{ ...fresh, rounds: [miss("Case study", 2, 1)] }])).toEqual([]);
  });

  it("stops at three", () => {
    const many = ["a", "b", "c", "d"].map((id, i) => ({ lessonId: id, rounds: [miss("Screen", 0, i / 10)], fromDebrief: false }));
    expect(pickFocus(many)).toHaveLength(3);
  });
});

describe("a debrief's do-better points", () => {
  it("splits bullets and numbered lines and drops duplicates", () => {
    expect(debriefPoints("- Pause before the numbers\n2. Name the product\n* pause before the numbers!\n\n")).toEqual(["Pause before the numbers", "Name the product"]);
    expect(debriefPoints("One paragraph with no line breaks.")).toEqual(["One paragraph with no line breaks."]);
    expect(debriefPoints(null)).toEqual([]);
    expect(pointKey("Pause, before the numbers!")).toBe("pause before the numbers");
  });
});

describe("a job's Lessons tab", () => {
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

  it("turns debrief points into lessons, matches them or keeps them for the job", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Northwind Legal",
      role: "Solutions Engineer",
      round: { name: "Hiring manager", date: "2026-12-04", time: "14:00", interviewers: [], notes: null },
    });
    const roundId = getJob(db, roleId)?.rounds[0]?.id ?? "";
    db.update(interviewRounds)
      .set({ debrief: { rating: 3, topics: "", wentWell: "", improve: "- Pause before the numbers\n- Name the product\n- Ask about their timeline\n- Keep answers short", nextSteps: "" } })
      .where(eq(interviewRounds.id, roundId))
      .run();
    const existing = addLesson(db, { title: "Keep answers short" });
    const other = addLesson(db, { title: "Lead with recent work" });
    const process = () => listProcess(db, roleId, "2026-12-18");

    const view = jobLessons(db, process());
    // "Keep answers short" is already a lesson word for word, so it never waits in the inbox.
    expect(view.inbox.map((p) => p.text)).toEqual(["Pause before the numbers", "Name the product", "Ask about their timeline"]);
    const [pause, product, timeline] = view.inbox;

    const id = addLessonFromDebrief(db, roleId, roundId, pause?.key ?? "");
    expect(db.select().from(lessons).where(eq(lessons.id, id)).get()).toMatchObject({ title: "Pause before the numbers", sourceRoundId: roundId });
    matchDebriefPoint(db, roleId, roundId, product?.key ?? "", other);
    keepDebriefPointForJob(db, roleId, roundId, timeline?.key ?? "");

    const after = jobLessons(db, process());
    expect(after.inbox).toEqual([]);
    expect(after.jobOnly.map((p) => p.text)).toEqual(["Ask about their timeline"]);
    const learned = after.lessons.find((l) => l.id === id);
    expect(learned).toMatchObject({ learnedHere: true, source: "Hiring manager debrief" });
    expect(after.lessons.find((l) => l.id === existing)?.learnedHere).toBe(false);

    reopenDebriefPoint(db, roleId, roundId, timeline?.key ?? "");
    expect(jobLessons(db, process()).inbox.map((p) => p.text)).toEqual(["Ask about their timeline"]);

    expect(() => keepDebriefPointForJob(db, roleId, roundId, "not a point")).toThrow("no longer in the debrief");
    const otherJob = await createJob(ctx, { company: "Ostrava Labs", role: "SE", round: null });
    expect(() => keepDebriefPointForJob(db, otherJob, roundId, timeline?.key ?? "")).toThrow("not part of this job");
  });

  it("checks no round that has no labeled transcript, and never calls Claude for it", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Northwind Legal", role: "Solutions Engineer", round: { name: "Screen", date: "2026-12-04", time: null, interviewers: [], notes: null } });
    addLesson(db, { title: "Name the product" });
    let calls = 0;
    const client = {
      async generateStructured() {
        calls++;
        throw new Error("not expected");
      },
    } as unknown as ClaudeClient;
    const process = listProcess(db, roleId, "2026-12-18");
    expect(jobLessons(db, process).rounds.every((r) => !r.needsCheck)).toBe(true);
    await expect(checkJobRounds(db, client, process)).resolves.toMatchObject({ checked: 0, failed: 0 });
    expect(calls).toBe(0);
  });

  it("Check all rounds checks a round once, then skips it until its transcript or the lessons change", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Northwind Legal", role: "Solutions Engineer", round: { name: "Hiring manager", date: "2026-12-04", time: "14:00", interviewers: [], notes: null } });
    const roundId = getJob(db, roleId)?.rounds[0]?.id ?? "";
    const answer = "We scoped the pilot to their intake flow and I built the first connector myself so the team could see it work in a week.";
    const speakers: TranscriptSpeakers = {
      speakers: [
        { id: "s1", name: "You" },
        { id: "s2", name: "Dana Whitfield" },
      ],
      parts: [
        { speaker: "s2", text: "How did you scope the pilot?", startMs: 0 },
        { speaker: "s1", text: answer, startMs: 5_000 },
      ],
      labeledBy: "manual",
    };
    const docId = await importSource(ctx, { title: "HM call", kind: "transcript", text: `How did you scope the pilot? ${answer}`, fileName: null, interviewDate: null, consentConfirmed: true, roleId, roundId });
    db.update(sourceDocuments).set({ speakers }).where(eq(sourceDocuments.id, docId)).run();
    const lesson = addLesson(db, { title: "Name the product" });
    saveLessonCheck(db, lesson, { kind: "answer", keptWhen: "Names the product.", on: true });
    let calls = 0;
    const client = {
      async generateStructured() {
        calls++;
        return { data: { lessons: [{ lesson: 0, kept: [], missed: [{ answer: 0, quote: "", note: "No product named." }], best: null, bestQuote: "", verdict: "missed", summary: "" }] }, model: "test" };
      },
    } as unknown as ClaudeClient;
    const process = () => listProcess(db, roleId, "2026-12-18");

    expect(jobLessons(db, process()).rounds[0]).toMatchObject({ done: true, needsCheck: true, checked: false });
    expect(await checkJobRounds(db, client, process())).toMatchObject({ checked: 1, skipped: 0 });
    const view = jobLessons(db, process());
    expect(view.rounds[0]).toMatchObject({ checked: true, needsCheck: false, percent: 0 });
    expect(view.lessons[0]?.cells[0]?.cell).toBe("missed");
    expect(view.metrics).toMatchObject({ followed: 0, checkedRounds: 1, missedMost: { title: "Name the product", rounds: 1 } });

    expect(await checkJobRounds(db, client, process())).toMatchObject({ checked: 0, skipped: 1 });
    expect(calls).toBe(1);

    saveLessonCheck(db, lesson, { kind: "answer", keptWhen: "Names the product by name.", on: true });
    expect(jobLessons(db, process()).rounds[0]).toMatchObject({ stale: true, needsCheck: true });
    expect(await checkJobRounds(db, client, process())).toMatchObject({ checked: 1 });
    expect(calls).toBe(2);
  });
});
