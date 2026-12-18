import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewRounds, questions } from "@/lib/db/schema";
import { homeFocus } from "@/lib/services/home-focus";
import { homeLoop, type LoopInputs, type LoopScope } from "@/lib/services/home-loop";
import { crossLoop, jobLoop, jobLoops, loopBase, generalLoop } from "@/lib/services/job-loops";
import { dueAcrossJobs } from "@/lib/services/home-due";
import { homeAgenda } from "@/lib/services/agenda";
import { addRound, createJob, listJobs } from "@/lib/services/jobs";
import { questionProgress } from "@/lib/services/overview";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TODAY = "2026-12-14";
const NOW = new Date("2026-12-14T12:00:00");

describe("Home loop", () => {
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

  const iv = (name: string, date: string, time = "10:00") => ({
    name,
    date,
    time,
    interviewers: ["Dana Ortiz"],
    notes: null,
  });

  function loop(extra: Partial<LoopInputs> = {}, scope: LoopScope = "general", picked?: string) {
    const { db } = ctx.database;
    const focus = homeFocus(db, listJobs(db, TODAY), picked, TODAY, NOW);
    return homeLoop(
      db,
      {
        focus,
        progress: questionProgress(db, NOW),
        hasLinkedIn: false,
        facts: { verified: 0, total: 0 },
        curveballs: 0,
        scored: null,
        graded: 0,
        minGraded: 10,
        bankQuestions: [],
        ...extra,
      },
      TODAY,
      NOW,
      scope,
    );
  }

  it("shows general steps with no stage when no job is open", () => {
    const l = loop({ hasLinkedIn: true });
    expect(l.stage).toBeNull();
    expect(l.following).toBeNull();
    const [prepare, , prove] = l.columns;
    expect(prepare.finished).toEqual(["LinkedIn export imported"]);
    expect(prove.next?.title).toBe("Score your first answer");
    expect(prove.then).toBe("Grade 10 more answers");
  });

  it("before a booked round: Prepare leads with the readiness gaps for that round", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Contoso Kites",
      role: "Solutions Engineer",
    });
    addRound(db, roleId, iv("Panel", "2026-12-18"));
    db.insert(questions)
      .values({
        text: "Walk us through a demo you rebuilt.",
        category: "behavioral",
      })
      .run();
    const l = loop();
    expect(l.stage).toBe("before");
    expect(l.focus).toBe("prepare");
    expect(l.following).toBe("Following Contoso Kites: Panel, in 4 days.");
    const [prepare, practice] = l.columns;
    expect(prepare.total).toBe(4);
    expect(prepare.done).toBe(0);
    expect(prepare.next?.title).toBeTruthy();
    expect(practice.next?.cta).toBe("Start the drill");
    expect(practice.next?.action.kind).toBe("practice");
  });

  it("on the day of a booked round, focuses Practice", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Contoso Kites",
      role: "Solutions Engineer",
    });
    addRound(db, roleId, iv("Panel", TODAY, "16:00"));
    const l = loop();
    expect(l.stage).toBe("day-of");
    expect(l.focus).toBe("practice");
  });

  it("after a round with no debrief, focuses Prove on writing it, and moves on once it is saved", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Contoso Kites",
      role: "Solutions Engineer",
    });
    const roundId = addRound(db, roleId, iv("Recruiter screen", "2026-12-12"));
    addRound(db, roleId, iv("Panel", "2026-12-18"));
    let l = loop();
    expect(l.stage).toBe("after");
    expect(l.focus).toBe("prove");
    expect(l.following).toBe(
      "Following Contoso Kites: Recruiter screen, 2 days ago.",
    );
    expect(l.columns[2].next?.title).toBe("Write the Recruiter screen debrief");

    db.update(interviewRounds)
      .set({ debrief: { notes: "Went well." } as never, debriefedAt: NOW })
      .where(eq(interviewRounds.id, roundId))
      .run();
    l = loop();
    expect(l.stage).toBe("before");
    expect(l.columns[2].finished).toContain("Recruiter screen debriefed");
  });

  it("in job scope, counts only the job's own work: no profile steps, every past round in Prove", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Contoso Kites", role: "Solutions Engineer" });
    addRound(db, roleId, iv("Recruiter screen", "2026-12-08"));
    const second = addRound(db, roleId, iv("Hiring manager", "2026-12-12"));
    db.update(interviewRounds)
      .set({ debrief: { notes: "Fine." } as never, debriefedAt: NOW })
      .where(eq(interviewRounds.id, second))
      .run();
    const l = loop({}, "job", roleId);
    const [prepare, , prove] = l.columns;
    expect(prepare.finished).not.toContain("LinkedIn export imported");
    expect(prepare.next?.title).not.toMatch(/LinkedIn|fact/i);
    expect(prove.total).toBe(2);
    expect(prove.done).toBe(1);
    expect(prove.next?.title).toBe("Write the Recruiter screen debrief");
    expect(prove.finished).toEqual(["Hiring manager debriefed"]);
  });

  it("jobLoop returns null for a closed or unknown job", async () => {
    const { db } = ctx.database;
    const base = loopBase(db, null, NOW);
    expect(jobLoop(db, listJobs(db, TODAY), "no-such-job", base, TODAY, NOW)).toBeNull();
  });

  it("Home's cross-job loop: Prepare per job by soonest interview, Prove from what is due", async () => {
    const { db } = ctx.database;
    const later = await createJob(ctx, { company: "Fabrikam Sails", role: "Sales Engineer" });
    addRound(db, later, iv("Panel", "2026-12-19"));
    const sooner = await createJob(ctx, { company: "Contoso Kites", role: "Solutions Engineer" });
    addRound(db, sooner, iv("Recruiter screen", "2026-12-12"));
    addRound(db, sooner, iv("Panel", "2026-12-16"));
    const jobs = listJobs(db, TODAY);
    const base = loopBase(db, null, NOW);
    const loops = jobLoops(db, jobs, base, TODAY, NOW);
    expect(loops.map((l) => l.focus.job?.company)).toEqual(["Contoso Kites", "Fabrikam Sails"]);
    const general = generalLoop(db, base, TODAY, NOW);
    const cross = crossLoop({
      jobs,
      loops,
      due: dueAcrossJobs(homeAgenda(db, NOW).thisWeek.catchUp),
      general: general.loop,
      bankNext: general.bankNext,
      today: TODAY,
    });
    expect(cross.prepare.items.map((i) => i.company)).toEqual(["Contoso Kites", "Fabrikam Sails"]);
    expect(cross.prepare.items[0]?.when).toBe("interview in 2 days");
    expect(cross.prove.items[0]?.title).toBe("Debrief the Recruiter screen");
    expect(cross.prove.items[0]?.late).toBe(true);
    expect(cross.focus).toBe("prove");
    expect(cross.practice.round?.company).toBe("Contoso Kites");
  });

  it("Home's Prove reads the jobs' own Prove when nothing is due, as the job page does", async () => {
    const { db } = ctx.database;
    const job = await createJob(ctx, { company: "Contoso Kites", role: "Solutions Engineer" });
    addRound(db, job, iv("Panel", "2026-12-16"));
    const jobs = listJobs(db, TODAY);
    const base = loopBase(db, null, NOW);
    const loops = jobLoops(db, jobs, base, TODAY, NOW);
    const general = generalLoop(db, base, TODAY, NOW);
    const cross = crossLoop({ jobs, loops, due: [], general: general.loop, bankNext: general.bankNext, today: TODAY });
    const own = loops[0]?.loop.columns[2];
    expect(cross.prove.done).toBe(own?.done);
    expect(cross.prove.total).toBe(own?.total);
    expect(cross.prove.items.map((i) => i.title)).not.toContain("Score your first answer");
    const prep = loops[0]?.loop.columns[0];
    expect(cross.prepare.count).toBe(`${prep?.done} of ${prep?.total} done`);
  });
});
