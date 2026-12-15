import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { backToInterviewLabel, backToJobLabel, companyHref, interviewHref, jobCrumbs, jobHref, personHref, possessive } from "@/lib/links";
import { sheetIndex } from "@/lib/services/cheat-sheets";
import { addRound, createJob, getJob, listJobs } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only.

describe("links from table cells", () => {
  it("builds each page's address with ids encoded", () => {
    expect(companyHref("c 1")).toBe("/companies/c%201");
    expect(jobHref("r1")).toBe("/jobs/r1");
    expect(interviewHref("r1", "x/2")).toBe("/jobs/r1/interview/x%2F2");
    expect(personHref("c1", "p1")).toBe("/companies/c1?person=p1#person-p1");
  });

  it("names the company in back links and builds breadcrumb trails", () => {
    expect(possessive("Acme")).toBe("Acme's");
    expect(possessive("Northwind Systems")).toBe("Northwind Systems'");
    expect(backToJobLabel("Acme")).toBe("Back to Acme's job");
    expect(backToJobLabel(null)).toBe("Back to the job");
    expect(backToJobLabel("  ")).toBe("Back to the job");
    expect(backToInterviewLabel(2)).toBe("Back to Interview 2");
    expect(backToInterviewLabel(0)).toBe("Back to the interview page");
    expect(jobCrumbs({ id: "r1", title: "Director", company: "Acme", companyId: "c1" })).toEqual([
      { label: "Jobs", href: "/jobs" },
      { label: "Acme", href: "/companies/c1" },
      { label: "Director", href: "/jobs/r1" },
    ]);
    expect(jobCrumbs({ id: "r1", title: "Director", company: null }, { includeJob: false })).toEqual([{ label: "Jobs", href: "/jobs" }]);
    expect(jobCrumbs({ id: "r1", title: "Director", company: "Acme", companyId: null })[1]).toEqual({ label: "Acme", href: undefined });
  });

  describe("ids carried by the list services", () => {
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

    it("gives jobs, interviews, sheets and panels the ids their links need", async () => {
      const db = ctx.database.db;
      const roleId = await createJob(ctx, { company: "Northwind Ledger", role: "Head of SE" });
      const past = addRound(db, roleId, { name: "Recruiter screen", date: "2020-01-02", time: null, interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }], notes: null });
      const next = addRound(db, roleId, { name: "Panel", date: "2999-01-02", time: null, interviewers: [], notes: null });
      const [job] = listJobs(db, "2026-12-14");
      expect(job?.companyId).toBeTruthy();
      expect(job?.lastRound?.id).toBe(past);
      expect(job?.nextRound?.id).toBe(next);

      const person = getJob(db, roleId)?.rounds.find((r) => r.id === past)?.people[0];
      expect(person).toMatchObject({ name: "Ana Ruiz", companyId: job?.companyId });
      const row = sheetIndex(db).find((r) => r.roundId === past);
      expect(row?.companyId).toBe(job?.companyId);
      expect(row?.people).toEqual([{ id: person?.id, name: "Ana Ruiz", companyId: job?.companyId }]);
    });
  });
});
