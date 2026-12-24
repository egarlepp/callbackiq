import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { isClosedJob, parseJobsTogether, splitJobs } from "@/lib/jobs/open-closed";
import { jobFitSummaries, jobsPageMetrics } from "@/lib/services/job-fit";
import { addRound, createJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("open and closed jobs", () => {
  it("splits saved, open and closed jobs and keeps the order", () => {
    expect(isClosedJob({ stage: "closed" })).toBe(true);
    expect(isClosedJob({ stage: "offer" })).toBe(false);
    const jobs = [
      { id: "a", stage: "screen" as const },
      { id: "b", stage: "closed" as const },
      { id: "c", stage: "applied" as const },
      { id: "d", stage: "saved" as const },
    ];
    expect(splitJobs(jobs)).toEqual({ saved: [jobs[3]], open: [jobs[0], jobs[2]], closed: [jobs[1]] });
  });

  it("reads the URL first, then the remembered choice, else apart", () => {
    expect(parseJobsTogether(undefined, undefined)).toBe(false);
    expect(parseJobsTogether(undefined, "1")).toBe(true);
    expect(parseJobsTogether("apart", "1")).toBe(false);
    expect(parseJobsTogether("all", "0")).toBe(true);
    expect(parseJobsTogether("other", "0")).toBe(false);
  });
});

describe("Job Pipeline numbers for open jobs", () => {
  let dir: string;
  let cleanup: () => void;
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

  it("counts every job without a filter and only the given jobs with one", async () => {
    const { db } = ctx.database;
    const open = await createJob(ctx, { company: "Fernbrook Logistics", role: "Head of Solutions Engineering", stage: "screen" });
    const closed = await createJob(ctx, { company: "Brixton Harbor", role: "Director of Pre-Sales", stage: "closed" });
    addRound(db, open, { name: "Hiring manager", date: "2026-12-19", time: null, interviewers: [], notes: null });
    addRound(db, closed, { name: "Panel", date: "2026-12-20", time: null, interviewers: [], notes: null });
    const fits = jobFitSummaries(db);
    expect(jobsPageMetrics(db, fits, "2026-12-18", "2026-12-24")).toMatchObject({ jobs: 2, interviewsThisWeek: 2 });
    expect(jobsPageMetrics(db, fits, "2026-12-18", "2026-12-24", new Set([open]))).toMatchObject({ jobs: 1, interviewsThisWeek: 1 });
  });
});
