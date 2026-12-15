import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { loadConfig } from "@/lib/config";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { companies, questions, questionSources, roles } from "@/lib/db/schema";
import { bulkTagQuestions } from "@/lib/services/bank";
import { getCompanyPage, listCompanies } from "@/lib/services/companies";
import { createJob, getJob, listJobs, updateJobDetails } from "@/lib/services/jobs";
import { inheritJobRegions, setJobRegions } from "@/lib/jobs/job-regions";
import { cleanRegions, DEFAULT_REGIONS, regionLabels, regionRows, regionShown, shownRegions, toggleRegion } from "@/lib/questions/regions";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("region list: NAM breakdown only once NAM is picked", () => {
  it("offers only the top level when nothing is ticked", () => {
    expect(shownRegions(DEFAULT_REGIONS, [])).toEqual(["Global", "NAM", "LATAM", "EMEA", "APAC"]);
    expect(regionShown("NAM East", new Set(["EMEA"]))).toBe(false);
  });

  it("opens one level per tick: NAM shows East / Central / West, NAM East shows its two", () => {
    expect(shownRegions(DEFAULT_REGIONS, ["NAM"])).toEqual(["Global", "NAM", "NAM East", "NAM Central", "NAM West", "LATAM", "EMEA", "APAC"]);
    const east = shownRegions(DEFAULT_REGIONS, ["NAM", "NAM East"]);
    expect(east).toContain("NAM Northeast");
    expect(east).toContain("NAM Southeast");
    expect(east).not.toContain("NAM Northwest");
  });

  it("keeps a sub-region visible when it is ticked on its own (older data)", () => {
    const shown = shownRegions(DEFAULT_REGIONS, ["NAM Northeast"]);
    expect(shown).toContain("NAM East");
    expect(shown).toContain("NAM Northeast");
  });

  it("unticking a region unticks everything under it, so nothing hidden stays ticked", () => {
    const next = toggleRegion(new Set(["NAM", "NAM East", "NAM Northeast", "EMEA"]), "NAM", false);
    expect([...next]).toEqual(["EMEA"]);
    expect([...toggleRegion(new Set(["NAM"]), "NAM West", true)]).toEqual(["NAM", "NAM West"]);
  });

  it("puts sub-regions with nothing open under them on one line", () => {
    expect(regionRows(shownRegions(DEFAULT_REGIONS, ["NAM"]))).toEqual([
      ["Global", "NAM", "LATAM", "EMEA", "APAC"],
      ["NAM East", "NAM Central", "NAM West"],
    ]);
    expect(regionRows(shownRegions(DEFAULT_REGIONS, ["NAM", "NAM Central"]))).toEqual([
      ["Global", "NAM", "LATAM", "EMEA", "APAC"],
      ["NAM East"],
      ["NAM Central", "NAM North Central", "NAM South Central"],
      ["NAM West"],
    ]);
  });

  it("shows the most specific region and cleans typed lists", () => {
    expect(regionLabels(["NAM", "NAM East", "EMEA"])).toEqual(["NAM East", "EMEA"]);
    expect(regionLabels(["Global", "NAM"])).toEqual(["Global", "NAM"]);
    expect(cleanRegions([" EMEA ", "", "EMEA", 4, "DACH"])).toEqual(["EMEA", "DACH"]);
  });
});

describe("job regions", () => {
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

  const regionsOf = (id: string) => ctx.database.db.select({ r: questions.regions }).from(questions).where(eq(questions.id, id)).get()?.r;

  it("saves regions on Add a job and shows them on Jobs, the job page and its company", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Fernbrook Logistics", role: "Head of Solutions", regions: ["NAM", "NAM East", "NAM East"] });
    expect(getJob(db, roleId)?.regions).toEqual(["NAM", "NAM East"]);
    expect(listJobs(db, "2026-12-14")[0]?.regions).toEqual(["NAM", "NAM East"]);
    const company = listCompanies(db)[0];
    expect(company?.jobs[0]?.regions).toEqual(["NAM", "NAM East"]);
    expect(getCompanyPage(db, company!.id, "2026-12-14")?.jobs[0]?.regions).toEqual(["NAM", "NAM East"]);
  });

  it("keeps regions when a form without the region list saves, and clears them when it sends none", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Fernbrook Logistics", role: "Head of Solutions", regions: ["EMEA"] });
    updateJobDetails(db, roleId, { about: "Platform role" });
    expect(getJob(db, roleId)?.regions).toEqual(["EMEA"]);
    // Re-adding the same job with no regions never wipes them.
    await createJob(ctx, { company: "Fernbrook Logistics", role: "Head of Solutions", regions: [] });
    expect(getJob(db, roleId)?.regions).toEqual(["EMEA"]);
    updateJobDetails(db, roleId, { regions: [] });
    expect(getJob(db, roleId)?.regions).toEqual([]);
  });

  it("gives the job's questions with no region its regions, never overwriting a question's own", () => {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Aldermoor Analytics" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Director, Sales Engineering" }).returning().get();
    const other = db.insert(roles).values({ companyId: co.id, title: "VP Solutions" }).returning().get();
    const bare = db.insert(questions).values({ text: "Walk me through a demo.", category: "technical" }).returning().get();
    const tagged = db.insert(questions).values({ text: "Why us?", category: "motivation", regions: ["APAC"] }).returning().get();
    const elsewhere = db.insert(questions).values({ text: "Tell me about a hard customer.", category: "behavioral" }).returning().get();
    for (const q of [bare, tagged]) db.insert(questionSources).values({ questionId: q.id, roleId: job.id }).run();
    db.insert(questionSources).values({ questionId: elsewhere.id, roleId: other.id }).run();

    expect(db.transaction((tx) => setJobRegions(tx, job.id, ["EMEA"]))).toBe(1);
    expect(regionsOf(bare.id)).toEqual(["EMEA"]);
    expect(regionsOf(tagged.id)).toEqual(["APAC"]);
    expect(regionsOf(elsewhere.id)).toEqual([]);

    // A later change does not move questions that already have a region.
    expect(db.transaction((tx) => setJobRegions(tx, job.id, ["LATAM"]))).toBe(0);
    expect(regionsOf(bare.id)).toEqual(["EMEA"]);
    expect(() => db.transaction((tx) => setJobRegions(tx, "missing", ["EMEA"]))).toThrow("That job no longer exists.");
  });

  it("tags a question linked to a job later, but only when it has no region", () => {
    const { db } = ctx.database;
    const job = db.insert(roles).values({ title: "Solutions Lead", regions: ["NAM West"] }).returning().get();
    const q = db.insert(questions).values({ text: "How do you scope a pilot?", category: "technical" }).returning().get();
    expect(inheritJobRegions(db, q.id, job.id)).toBe(true);
    expect(regionsOf(q.id)).toEqual(["NAM West"]);
    expect(inheritJobRegions(db, q.id, null)).toBe(false);
  });

  it("bulk tagging to a job fills empty regions when Region is left as is, not when it is cleared", () => {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Fernbrook Logistics" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Head of Solutions", regions: ["EMEA"] }).returning().get();
    const a = db.insert(questions).values({ text: "Tell me about a lost deal.", category: "behavioral" }).returning().get();
    const b = db.insert(questions).values({ text: "Why this company?", category: "motivation", regions: ["Global"] }).returning().get();
    bulkTagQuestions(db, { questionIds: [a.id, b.id], themeMode: "keep", roundsMode: "keep", whereMode: "add", roleId: job.id });
    expect(regionsOf(a.id)).toEqual(["EMEA"]);
    expect(regionsOf(b.id)).toEqual(["Global"]);

    const c = db.insert(questions).values({ text: "What would your first 90 days look like?", category: "situational" }).returning().get();
    bulkTagQuestions(db, { questionIds: [c.id], themeMode: "keep", roundsMode: "keep", regionsMode: "replace", regions: [], whereMode: "add", roleId: job.id });
    expect(regionsOf(c.id)).toEqual([]);
  });
});
