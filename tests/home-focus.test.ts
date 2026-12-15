import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, facts, practiceSessions, questions, questionSources, questionStats, roleQuestionTargets, roles, roundInterviewers } from "@/lib/db/schema";
import { addStep, listProcess } from "@/lib/services/hiring-process";
import { bankUpNext, focusJobs, focusQuestions, homeFocus, nextRoundOf, verifiedFactCounts } from "@/lib/services/home-focus";
import { addRound, createJob, listJobs } from "@/lib/services/jobs";
import { candidatesFor, ensureCurrentAttempt, startSession, startSessionSchema } from "@/lib/services/practice";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TODAY = "2026-12-14";
const NOW = new Date("2026-12-14T12:00:00");

describe("Home focus", () => {
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let cleanup: () => void;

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

  const job = (company: string, role = "Solutions Engineer") => createJob(ctx, { company, role });
  const companyOf = (roleId: string) => ctx.database.db.select({ id: roles.companyId }).from(roles).where(eq(roles.id, roleId)).get()?.id ?? null;
  const question = (text: string) => ctx.database.db.insert(questions).values({ text, category: "behavioral" }).returning({ id: questions.id }).get().id;
  const iv = (name: string, date: string, interviewers: string[] = []) => ({ name, date, time: "10:00", interviewers, notes: null });

  it("puts the job with the soonest interview first and leaves closed jobs out", async () => {
    const { db } = ctx.database;
    const later = await job("Fabrikam Orchard");
    const sooner = await job("Contoso Kites");
    const idle = await job("Tailspin Lanterns");
    const closed = await job("Wingtip Pottery");
    addRound(db, later, iv("Panel", "2026-12-20"));
    addRound(db, sooner, iv("Recruiter screen", "2026-12-16"));
    db.update(roles).set({ stage: "closed" }).where(eq(roles.id, closed)).run();
    const order = focusJobs(listJobs(db, TODAY)).map((j) => j.roleId);
    expect(order.slice(0, 2)).toEqual([sooner, later]);
    expect(order).toContain(idle);
    expect(order).not.toContain(closed);
  });

  it("reads the next round as booked, not booked yet, or not set", async () => {
    const { db } = ctx.database;
    const roleId = await job("Contoso Kites");
    expect(nextRoundOf(listProcess(db, roleId, TODAY))).toEqual({ state: "unset", number: 1 });

    addStep(db, roleId, { kind: "hiring-manager-screen", who: "Robin Vale", format: "video", minutes: 45 });
    const unbooked = nextRoundOf(listProcess(db, roleId, TODAY));
    expect(unbooked).toMatchObject({ state: "unbooked", number: 1, format: "Video", who: ["Robin Vale"], minutes: 45 });

    addRound(db, roleId, iv("Recruiter screen", "2026-12-10"));
    addRound(db, roleId, iv("Panel", "2026-12-18", ["Dana Ortiz"]));
    const booked = nextRoundOf(listProcess(db, roleId, TODAY));
    expect(booked).toMatchObject({ state: "booked", date: "2026-12-18", people: ["Dana Ortiz"] });
  });

  it("explains why each question is likely and never mixes in another company's questions", async () => {
    const { db } = ctx.database;
    const roleId = await job("Contoso Kites");
    const other = await job("Fabrikam Orchard");
    const earlierRound = addRound(db, roleId, iv("Recruiter screen", "2026-12-08"));
    const nextRound = addRound(db, roleId, iv("Panel", "2026-12-18", ["Dana Ortiz"]));
    const dana = db.select().from(roundInterviewers).where(eq(roundInterviewers.roundId, nextRound)).get()!.interviewerId;

    const byDana = question("Tell me about a deal you rescued.");
    const earlier = question("Why are you leaving your current team?");
    const jd = question("How do you run a technical discovery call?");
    const general = question("What is your biggest weakness?");
    const elsewhere = question("Why Fabrikam?");
    db.insert(questionSources).values([
      { questionId: byDana, roleId, interviewerId: dana },
      { questionId: earlier, roleId, roundId: earlierRound },
      { questionId: jd, roleId },
      { questionId: elsewhere, roleId: other },
    ]).run();
    db.insert(roleQuestionTargets).values({ roleId, questionId: jd, relevance: 3 }).run();

    const steps = listProcess(db, roleId, TODAY);
    const round = nextRoundOf(steps);
    const focus = { roleId, title: "Solutions Engineer", company: "Contoso Kites", companyId: companyOf(roleId), nextDate: "2026-12-18" };
    const { questions: picked, weakest } = focusQuestions(db, focus, steps, round, NOW, 10);
    expect(weakest).toBe(false);
    const why = new Map(picked.map((q) => [q.id, q.why]));
    expect(why.get(byDana)).toBe("Dana Ortiz asked this before");
    expect(why.get(earlier)).toMatch(/^Asked in round 1/);
    expect(why.get(jd)).toBe("Matches the job description");
    expect(why.get(general)).toBe("A common question for any job");
    expect(why.has(elsewhere)).toBe(false);
    // General questions only top the list up, after the job's own.
    expect(picked.at(-1)?.id).toBe(general);
    expect(picked[0]?.id).toBe(byDana);
  });

  it("falls back to the weakest scored answers when no round is set", async () => {
    const { db } = ctx.database;
    const roleId = await job("Contoso Kites");
    const strong = question("Walk me through your best demo.");
    const weak = question("Tell me about a time you lost a deal.");
    db.insert(questionSources).values([{ questionId: strong, roleId }, { questionId: weak, roleId }]).run();
    const sessionId = db.insert(practiceSessions).values({ mode: "practice" }).returning({ id: practiceSessions.id }).get().id;
    db.insert(attempts).values([
      { questionId: strong, sessionId, attemptNo: 1, status: "scored", overallScore: 88 },
      { questionId: weak, sessionId, attemptNo: 1, status: "scored", overallScore: 41 },
    ]).run();

    const steps = listProcess(db, roleId, TODAY);
    const focus = { roleId, title: "Solutions Engineer", company: "Contoso Kites", companyId: companyOf(roleId), nextDate: null };
    const out = focusQuestions(db, focus, steps, nextRoundOf(steps), NOW);
    expect(out.weakest).toBe(true);
    expect(out.questions[0]).toMatchObject({ id: weak, why: "Your last score was 41", lastScore: 41 });
  });

  it("counts only verified facts cited by the best saved answer", () => {
    const { db } = ctx.database;
    const q = question("Tell me about a launch you led.");
    const [ok, unverified] = db
      .insert(facts)
      .values([
        { type: "achievement", text: "Led the Harbor launch", verified: true },
        { type: "achievement", text: "Grew the pilot to nine teams", verified: false },
      ])
      .returning({ id: facts.id })
      .all();
    db.insert(answerLibrary)
      .values({ questionId: q, status: "verified", answer: [{ text: "I led it.", factIds: [ok!.id, unverified!.id], gap: null, framing: false }] })
      .run();
    expect(verifiedFactCounts(db, [q]).get(q)).toBe(1);
  });

  it("opens on the soonest job, switches with a picked job, and falls back to the whole bank with no job", async () => {
    const { db } = ctx.database;
    expect(homeFocus(db, listJobs(db, TODAY), undefined, TODAY, NOW).job).toBeNull();
    question("What is your biggest weakness?");
    expect(bankUpNext(db, NOW)[0]?.why).toBe("Never practiced yet");

    const a = await job("Contoso Kites");
    const b = await job("Fabrikam Orchard");
    addRound(db, b, iv("Panel", "2026-12-16"));
    expect(homeFocus(db, listJobs(db, TODAY), undefined, TODAY, NOW).job?.roleId).toBe(b);
    expect(homeFocus(db, listJobs(db, TODAY), a, TODAY, NOW).job?.roleId).toBe(a);
    expect(homeFocus(db, listJobs(db, TODAY), "not-a-job", TODAY, NOW).job?.roleId).toBe(b);
  });

  it("runs a drill on just the picked questions, then finishes", () => {
    const { db } = ctx.database;
    const one = question("Tell me about a deal you rescued.");
    const two = question("How do you handle a tough stakeholder?");
    question("What is your biggest weakness?");
    expect(startSessionSchema.safeParse({ filters: { questionIds: [] } }).success).toBe(false);
    expect(candidatesFor(db, { questionIds: [one, two] }, new Set()).map((c) => c.questionId).sort()).toEqual([one, two].sort());

    const sessionId = startSession(db, { filters: { questionIds: [one, two] } });
    const seen = new Set<string>();
    for (let i = 0; i < 2; i += 1) {
      const current = ensureCurrentAttempt(db, sessionId, { rng: () => 0 });
      expect(current.kind).toBe("attempt");
      if (current.kind !== "attempt") return;
      const row = db.select().from(attempts).where(eq(attempts.id, current.attemptId)).get()!;
      seen.add(row.questionId);
      db.update(attempts).set({ status: "skipped" }).where(eq(attempts.id, current.attemptId)).run();
      db.insert(questionStats).values({ questionId: row.questionId, seenCount: 1 }).onConflictDoNothing().run();
    }
    expect([...seen].sort()).toEqual([one, two].sort());
    expect(ensureCurrentAttempt(db, sessionId).kind).toBe("exhausted");
  });
});
