import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { jobEvents, roles } from "@/lib/db/schema";
import { localIsoDate } from "@/lib/jobs/calendar";
import { addRound, createJob, updateJobStatus } from "@/lib/services/jobs";
import { pipelineSummary } from "@/lib/services/pipeline";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic companies only.

describe("home pipeline", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  const TODAY = "2026-12-14";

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

  /** Moves every stage event and the creation date of a job back to fixed dates, so day counts are stable. */
  const backdate = (roleId: string, created: string, stageDates: string[]) => {
    const { db } = ctx.database;
    db.update(roles)
      .set({ createdAt: new Date(`${created}T12:00:00`) })
      .where(eq(roles.id, roleId))
      .run();
    const events = db.select().from(jobEvents).where(eq(jobEvents.roleId, roleId)).all();
    events.forEach((e, i) =>
      db
        .update(jobEvents)
        .set({ date: stageDates[i] ?? created })
        .where(eq(jobEvents.id, e.id))
        .run(),
    );
  };

  it("is empty with no jobs", () => {
    expect(pipelineSummary(ctx.database.db, TODAY)).toMatchObject({
      total: 0,
      stages: [],
      quiet: null,
      avgRounds: null,
    });
  });

  it("groups jobs by stage, hides empty stages and works out how far jobs get", async () => {
    const { db } = ctx.database;
    const a = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      stage: "applied",
    });
    const b = await createJob(ctx, {
      company: "Quill Labs",
      role: "VP",
      stage: "applied",
    });
    const c = await createJob(ctx, {
      company: "Tidewater Retail",
      role: "Manager",
      stage: "applied",
    });
    updateJobStatus(db, b, { stage: "onsite", outcome: null });
    updateJobStatus(db, c, { stage: "screen", outcome: null });
    updateJobStatus(db, c, { stage: "closed", outcome: "rejected" });
    backdate(a, "2026-12-01", ["2026-12-01"]);
    backdate(b, "2026-11-20", ["2026-11-20", "2026-11-30"]);
    backdate(c, "2026-11-10", ["2026-11-10", "2026-11-14", "2026-11-20", "2026-11-20"]);
    addRound(db, b, {
      name: "Panel",
      date: "2026-12-16",
      time: null,
      interviewers: [],
      notes: null,
    });

    const p = pipelineSummary(db, TODAY);
    expect(p).toMatchObject({ total: 3, active: 2 });
    expect(p.stages.map((s) => s.stage)).toEqual(["applied", "onsite", "closed"]);
    const [applied, onsite, closed] = p.stages;
    expect(applied).toMatchObject({
      jobs: [{ id: a }],
      oldestWaitDays: 13,
      reachedPct: null,
    });
    // Quill reached onsite; Tidewater reached screen before closing: 1 of 3.
    expect(onsite).toMatchObject({ jobs: [{ id: b }], reachedPct: 33 });
    expect(closed).toMatchObject({
      jobs: [{ id: c, company: "Tidewater Retail" }],
      outcomes: [{ outcome: "rejected", count: 1 }],
    });
    // Gaps between stage changes: 10 (Quill), 4 and 6 (Tidewater); the outcome entry is not a stage change.
    expect(p.medianDaysBetweenStages).toBe(6);
    // Larkspur: nothing since Dec 1, no interview booked. Quill has one booked, so it is not quiet.
    expect(p.quiet).toMatchObject({ id: a, days: 13 });
    expect(p.avgRounds).toBe(0.3);
  });

  it("calls nothing quiet when every active job moved recently", async () => {
    await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      stage: "screen",
    });
    expect(pipelineSummary(ctx.database.db, localIsoDate(new Date())).quiet).toBeNull();
  });
});
