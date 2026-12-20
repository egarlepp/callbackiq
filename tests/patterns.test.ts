import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companies, hiringSteps, interviewers, interviewRounds, questions, questionSources, questionWorkCategories, roles, workCategories } from "@/lib/db/schema";
import { interviewPatterns, leadOf, patternStrength } from "@/lib/services/patterns";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

describe("pattern strength", () => {
  it("never calls one interview or one company a pattern", () => {
    expect(patternStrength(1, 1)).toBe("single");
    expect(patternStrength(5, 1)).toBe("one_company");
    expect(patternStrength(3, 2)).toBe("emerging");
    expect(patternStrength(4, 2)).toBe("pattern");
  });

  it("only calls a lead with enough askings, share and no tie", () => {
    const c = (key: string, count: number, share: number) => ({ key, label: key, count, share });
    expect(leadOf([c("a", 3, 0.6), c("b", 2, 0.4)], "emerging")?.key).toBe("a");
    expect(leadOf([c("a", 3, 0.6)], "single")).toBeNull();
    expect(leadOf([c("a", 2, 1)], "pattern")).toBeNull();
    expect(leadOf([c("a", 3, 0.3)], "pattern")).toBeNull();
    expect(leadOf([c("a", 3, 0.5), c("b", 3, 0.5)], "pattern")).toBeNull();
  });
});

describe("interview patterns", () => {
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

  function seed() {
    const { db } = ctx.database;
    const co = (name: string) => db.insert(companies).values({ name }).returning({ id: companies.id }).get().id;
    const acme = co("Acme Robotics");
    const north = co("Northwind Systems");
    const job = (companyId: string) => db.insert(roles).values({ companyId, title: "Director of SE" }).returning({ id: roles.id }).get().id;
    const acmeJob = job(acme);
    const northJob = job(north);
    const round = (roleId: string, name: string, date: string, kind: string | null) => {
      const id = db.insert(interviewRounds).values({ roleId, name, date }).returning({ id: interviewRounds.id }).get().id;
      db.insert(hiringSteps).values({ roleId, position: 0, kind, name, interviewRoundId: id }).run();
      return id;
    };
    const person = (companyId: string, name: string, interviewRole: string | null) =>
      db.insert(interviewers).values({ companyId, name, interviewRole }).returning({ id: interviewers.id }).get().id;
    const q = (text: string, category: "behavioral" | "motivation" | "technical", extra: Partial<typeof questions.$inferInsert> = {}) =>
      db.insert(questions).values({ text, category, ...extra }).returning({ id: questions.id }).get().id;

    const why = q("Why do you want this job?", "motivation");
    const team = q("How do you build a team?", "behavioral");
    const demo = q("Walk me through a demo you ran", "technical");
    const fake = q("Predicted from a job description", "technical", { isSynthetic: true });
    const wording = q("Why this role?", "motivation", { canonicalId: why });

    const hiringCat = db.insert(workCategories).values({ name: "Pattern test hiring" }).returning({ id: workCategories.id }).get().id;
    db.insert(questionWorkCategories).values({ questionId: team, categoryId: hiringCat }).run();

    const r1 = round(acmeJob, "Recruiter screen", "2026-11-01", "recruiter-screen");
    const r2 = round(northJob, "Intro call", "2026-11-03", null);
    const r3 = round(acmeJob, "Hiring manager", "2026-11-05", null);
    const rec1 = person(acme, "Dana Reyes", "Recruiter");
    const rec2 = person(north, "Sam Ortiz", " recruiter ");
    const hm = person(acme, "Lee Park", null);

    const ask = (questionId: string, roundId: string, roleId: string, interviewerId: string) =>
      db.insert(questionSources).values({ questionId, roundId, roleId, interviewerId }).run();
    ask(why, r1, acmeJob, rec1);
    ask(team, r1, acmeJob, rec1);
    ask(wording, r2, northJob, rec2);
    ask(team, r2, northJob, rec2);
    ask(demo, r3, acmeJob, hm);
    ask(fake, r3, acmeJob, hm);
    return { why, team, demo, fake };
  }

  it("groups by interviewer role across companies, folding wordings and leaving out predicted questions", () => {
    const ids = seed();
    const p = interviewPatterns(ctx.database.db, "interviewer");
    expect(p.totals).toEqual({ askings: 5, questions: 3, interviews: 3, companies: 2 });
    const recruiter = p.groups.find((g) => g.key === "recruiter")!;
    expect(recruiter).toMatchObject({ askings: 4, questions: 2, interviews: 2, companies: 2, people: 2, strength: "emerging" });
    expect(recruiter.top.map((t) => t.id).sort()).toEqual([ids.why, ids.team].sort());
    expect(recruiter.categories[0]).toMatchObject({ label: "Pattern test hiring", count: 2, share: 0.5 });
    expect(recruiter.uncategorized).toBe(2);
    // Two askings each is under the lead bar.
    expect(recruiter.leadType).toBeNull();
    const unset = p.groups.at(-1)!;
    expect(unset).toMatchObject({ unset: true, askings: 1, strength: "single" });
    expect(p.unsetInterviewer).toBe(1);
    expect(p.repeats.map((r) => r.id).sort()).toEqual([ids.why, ids.team].sort());
    expect(p.repeats[0]?.companies).toEqual(["Acme Robotics", "Northwind Systems"]);
    expect(p.repeats[0]?.roles).toEqual(["Recruiter"]);
    expect(JSON.stringify(p)).not.toContain(ids.fake);
  });

  it("groups by round kind from the hiring step, else the round's name", () => {
    seed();
    const p = interviewPatterns(ctx.database.db, "round");
    const keys = p.groups.map((g) => g.key);
    expect(keys).toContain("recruiter-screen");
    expect(p.unsetRound).toBe(p.groups.filter((g) => g.unset).reduce((n, g) => n + g.askings, 0));
    const screen = p.groups.find((g) => g.key === "recruiter-screen")!;
    expect(screen.askings).toBeGreaterThanOrEqual(2);
  });

  it("is empty with no interviews", () => {
    const p = interviewPatterns(ctx.database.db);
    expect(p.groups).toEqual([]);
    expect(p.totals.askings).toBe(0);
  });
});
