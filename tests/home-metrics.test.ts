import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, interviewers, questions, questionStats } from "@/lib/db/schema";
import { localIsoDate } from "@/lib/jobs/calendar";
import { availableViews, defaultView } from "@/lib/services/home-metrics";
import { saveAskQuestions } from "@/lib/services/interview-page";
import { addRound, createJob } from "@/lib/services/jobs";
import { hasMomentum, momentumSummary } from "@/lib/services/momentum";
import { startSession } from "@/lib/services/practice";
import { readinessSummary } from "@/lib/services/readiness";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic companies, people and questions only.

describe("which Home number views show", () => {
  it("leaves out empty views and leads with Readiness only when an interview is within a week", () => {
    expect(availableViews({ nextInterviewInDays: null, hasJobs: false, hasMomentum: false })).toEqual([]);
    expect(defaultView({ nextInterviewInDays: null, hasJobs: false, hasMomentum: false })).toBeNull();
    expect(availableViews({ nextInterviewInDays: 3, hasJobs: true, hasMomentum: true })).toEqual(["readiness", "pipeline", "momentum"]);
    expect(defaultView({ nextInterviewInDays: 3, hasJobs: true, hasMomentum: true })).toBe("readiness");
    expect(defaultView({ nextInterviewInDays: 7, hasJobs: true, hasMomentum: false })).toBe("readiness");
    expect(defaultView({ nextInterviewInDays: 12, hasJobs: true, hasMomentum: true })).toBe("momentum");
    expect(defaultView({ nextInterviewInDays: 12, hasJobs: true, hasMomentum: false })).toBe("readiness");
    expect(defaultView({ nextInterviewInDays: null, hasJobs: true, hasMomentum: false })).toBe("pipeline");
    expect(availableViews({ nextInterviewInDays: null, hasJobs: true, hasMomentum: true })).toEqual(["pipeline", "momentum"]);
  });
});

describe("readiness and momentum", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  const NOW = new Date(2026, 11, 14, 10, 0);
  const TODAY = localIsoDate(NOW);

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

  it("has no readiness without a booked interview", () => {
    expect(readinessSummary(ctx.database.db, TODAY, NOW)).toEqual({ interviews: [], average: null, weakest: null });
  });

  it("scores the next interviews on their prep material and names the next gap", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", stage: "screen" });
    const panel = addRound(db, roleId, {
      name: "Panel",
      date: "2026-12-16",
      time: "09:30",
      interviewers: [{ name: "Avery Quinn", role: "Hiring manager" }, "Rowan Pike"],
      notes: null,
    });
    addRound(db, roleId, { name: "Final", date: "2026-12-28", time: null, interviewers: [], notes: null });
    // One of the two people has a profile; two questions to ask.
    db.update(interviewers)
      .set({ profile: { headline: "Director, Field Engineering", roles: [], education: [], summary: "Synthetic." } })
      .where(eq(interviewers.name, "Avery Quinn"))
      .run();
    saveAskQuestions(db, roleId, panel, "What does success look like?\nHow is the team set up?");

    const r = readinessSummary(db, TODAY, NOW);
    expect(r.interviews.map((i) => [i.event.name, i.inDays])).toEqual([
      ["Panel", 2],
      ["Final", 14],
    ]);
    const first = r.interviews[0];
    expect(first?.checks.map((c) => [c.key, c.value, c.label])).toEqual([
      ["sheet", 0, "No cheat sheet"],
      ["people", 0.5, "Interviewers 1 of 2"],
      ["practiced", 0, "No likely questions yet"],
      ["ask", 1, "2 to ask"],
      ["cv", 0, "No CV picked"],
    ]);
    expect(first?.percent).toBe(30);
    expect(first?.next).toMatchObject({ key: "sheet", todo: "Build the cheat sheet" });
    // The final has nobody named and nothing to ask.
    expect(r.interviews[1]?.percent).toBe(0);
    expect(r.average).toBe(15);
    expect(r.weakest).toBe("sheet");
  });

  it("has no momentum on an empty vault", () => {
    const m = momentumSummary(ctx.database.db, NOW);
    expect(hasMomentum(m)).toBe(false);
    expect(m).toMatchObject({ repsThisWeek: 0, streak: 0, score: null, scoreChange: null, bank: { total: 0 } });
    expect(m.repsByDay).toHaveLength(14);
  });

  it("counts practice by day, the streak, the score trend, the bank and best answers", () => {
    const { db } = ctx.database;
    const q = (text: string) => db.insert(questions).values({ text, category: "behavioral" }).returning({ id: questions.id }).get().id;
    const [a, b, c] = [q("Tell me about a deal you turned around."), q("Why this team?"), q("Walk me through a demo you ran.")];
    const sessionId = startSession(db, {});
    const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000);
    const answer = (questionId: string, daysAgo: number, score: number | null, session: string | null = sessionId) =>
      db
        .insert(attempts)
        .values({ questionId, sessionId: session, attemptNo: 1, status: score === null ? "pending" : "scored", overallScore: score, createdAt: at(daysAgo) })
        .run();
    answer(a, 0, 80);
    answer(b, 1, 70);
    answer(a, 2, null);
    answer(b, 9, 60);
    answer(a, 40, 50);
    answer(c, 1, 90, null); // Imported from a transcript: not practice.
    db.insert(questionStats).values({ questionId: a, seenCount: 3, rollingScore: 80, dueAt: new Date(NOW.getTime() + 86_400_000) }).run();
    db.insert(questionStats).values({ questionId: b, seenCount: 2, rollingScore: 70, dueAt: at(1) }).run();
    db.insert(answerLibrary).values({ questionId: a, answer: [], status: "verified", verifiedAt: at(2) }).run();
    db.insert(answerLibrary).values({ questionId: b, answer: [], status: "draft" }).run();

    const m = momentumSummary(db, NOW);
    expect(hasMomentum(m)).toBe(true);
    expect(m.repsThisWeek).toBe(3);
    expect(m.repsLastWeek).toBe(1);
    expect(m.repsByDay.slice(-3)).toEqual([1, 1, 1]);
    expect(m.streak).toBe(3);
    // Week windows: 50 six weeks back, 60 last week, 75 this week.
    expect(m.score).toBe(75);
    expect(m.scoreChange).toBe(25);
    expect(m.bank).toEqual({ total: 3, practiced: 1, due: 1, never: 1 });
    expect(m.best).toEqual({ verified: 1, drafts: 1, verifiedThisWeek: 1 });
  });
});
