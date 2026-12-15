import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { addPerson, companyKpis, findOrCreateCompany } from "@/lib/services/companies";
import { addRound, createJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

describe("company KPIs", () => {
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let cleanup: () => void;

  beforeEach(async () => {
    const tmp = makeTempDir();
    cleanup = tmp.cleanup;
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("is all zeros for a company with nothing yet", () => {
    const { id } = findOrCreateCompany(ctx.database.db, "Tailspin Analytics");
    expect(companyKpis(ctx.database.db, id, "2026-12-14")).toEqual({
      openJobs: 0,
      totalJobs: 0,
      furthestStage: null,
      interviewsDone: 0,
      interviewsAhead: 0,
      next: null,
      people: 0,
      peopleMet: 0,
      questionsAsked: 0,
    });
  });

  it("counts jobs, the furthest open stage, interviews either side of today and people on a panel", async () => {
    const { db } = ctx.database;
    const { id } = findOrCreateCompany(db, "Northwind Ledger");
    const a = await createJob(ctx, { companyId: id, role: "Director of Solutions Engineering", stage: "onsite" });
    await createJob(ctx, { companyId: id, role: "Head of Presales", stage: "screen" });
    await createJob(ctx, { companyId: id, role: "Old role", stage: "closed" });
    addRound(db, a, { name: "Recruiter screen", date: "2026-12-01", time: null, interviewers: [{ name: "Sam Rivera", role: "Recruiter" }], notes: "" });
    addRound(db, a, { name: "Panel", date: "2026-12-20", time: "15:00", interviewers: [], notes: "" });
    addRound(db, a, { name: "Hiring manager", date: "2026-12-16", time: "10:00", interviewers: [], notes: "" });
    addPerson(db, id, { name: "Priya Nair" });

    const k = companyKpis(db, id, "2026-12-14");
    expect(k).toMatchObject({ openJobs: 2, totalJobs: 3, furthestStage: "onsite", interviewsDone: 1, interviewsAhead: 2, people: 2, peopleMet: 1 });
    expect(k.next).toMatchObject({ roleId: a, name: "Hiring manager", date: "2026-12-16", time: "10:00" });
  });
});
