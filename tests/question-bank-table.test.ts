import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { loadConfig } from "@/lib/config";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { companies, interviewers, interviewRounds, questions, questionSources, roles, roundInterviewers, sourceDocuments } from "@/lib/db/schema";
import { bulkTagQuestions, filterOptions, interviewerDetail, listQuestions, whereOptions } from "@/lib/services/bank";
import { regionDepth, regionRows } from "@/lib/questions/regions";
import { roundRecaps } from "@/lib/services/round-prep";
import { compareSortValues, nextSort, parseTableSort, sortRows } from "@/lib/table/sort";
import { getJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("table sorting", () => {
  const rows = [
    { name: "Round 10", score: 3 },
    { name: "round 2", score: null },
    { name: "Round 1", score: 4.5 },
    { name: "", score: 2 },
  ];

  it("sorts text case-insensitively with numbers in order, blanks last both ways", () => {
    expect(sortRows(rows, (r) => r.name, "asc").map((r) => r.name)).toEqual(["Round 1", "round 2", "Round 10", ""]);
    expect(sortRows(rows, (r) => r.name, "desc").map((r) => r.name)).toEqual(["Round 10", "round 2", "Round 1", ""]);
  });

  it("sorts numbers as numbers, blanks last, and keeps ties in page order", () => {
    expect(sortRows(rows, (r) => r.score, "desc").map((r) => r.score)).toEqual([4.5, 3, 2, null]);
    const ties = [{ k: "a", v: 1 }, { k: "b", v: 1 }, { k: "c", v: 0 }];
    expect(sortRows(ties, (r) => r.v, "desc").map((r) => r.k)).toEqual(["a", "b", "c"]);
    expect(compareSortValues(true, false)).toBeGreaterThan(0);
  });

  it("cycles a header through ascending, descending and the page's own order", () => {
    expect(nextSort(null, "a")).toEqual({ key: "a", dir: "asc" });
    expect(nextSort({ key: "a", dir: "asc" }, "a")).toEqual({ key: "a", dir: "desc" });
    expect(nextSort({ key: "a", dir: "desc" }, "a")).toBeNull();
    expect(nextSort({ key: "a", dir: "desc" }, "b")).toEqual({ key: "b", dir: "asc" });
  });

  it("reads the sort from the URL only for sortable columns of that table", () => {
    const p = new URLSearchParams("qSort=job&qDir=desc&jobsSort=pay");
    expect(parseTableSort(p, "q", ["job", "type"])).toEqual({ key: "job", dir: "desc" });
    expect(parseTableSort(p, "q", ["type"])).toBeNull();
    expect(parseTableSort(p, "jobs", ["pay"])).toEqual({ key: "pay", dir: "asc" });
  });
});

describe("question bank: company, job and round columns, bulk tagging", () => {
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
    const co = db.insert(companies).values({ name: "Fernbrook Logistics" }).returning().get();
    const co2 = db.insert(companies).values({ name: "Aldermoor Analytics" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Head of Solutions" }).returning().get();
    const job2 = db.insert(roles).values({ companyId: co2.id, title: "Director, Sales Engineering" }).returning().get();
    // Added out of date order: numbering must follow the date, as on the job page.
    const panel = db.insert(interviewRounds).values({ roleId: job.id, name: "Team panel", date: "2026-11-20" }).returning().get();
    db.insert(interviewRounds).values({ roleId: job.id, name: "Recruiter screen", date: "2026-11-02" }).run();
    const screen2 = db.insert(interviewRounds).values({ roleId: job2.id, name: "Hiring manager", date: "2026-11-05" }).returning().get();
    const doc = db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title: "Panel", roleId: job.id, roundId: panel.id, consentConfirmed: true }).returning().get();
    const doc2 = db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title: "HM", roleId: job2.id, roundId: screen2.id, consentConfirmed: true }).returning().get();
    const looseDoc = db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title: "Loose notes", roleId: job.id, consentConfirmed: true }).returning().get();
    const who = db.insert(interviewers).values({ name: "Priya Example", companyId: co.id }).returning().get();
    const merged = db.insert(questions).values({ text: "Tell me about a lost deal.", category: "behavioral", askedIn: ["Recruiter screen"] }).returning().get();
    const loose = db.insert(questions).values({ text: "Why this company?", category: "motivation", theme: "Old theme" }).returning().get();
    db.insert(questionSources).values({ questionId: merged.id, sourceDocId: doc.id, roleId: job.id, interviewerId: who.id }).run();
    db.insert(questionSources).values({ questionId: merged.id, sourceDocId: doc2.id, roleId: job2.id }).run();
    db.insert(questionSources).values({ questionId: loose.id, sourceDocId: looseDoc.id, roleId: job.id }).run();
    return { job, job2, panel, screen2, merged, loose };
  }

  it("counts a job's questions asked from transcripts, tagging on Questions, and company-only tags", () => {
    const s = seed();
    const { db } = ctx.database;
    expect(getJob(db, s.job.id)).toMatchObject({ questionCount: 2, companyOnlyQuestionCount: 0 });
    const tagged = db.insert(questions).values({ text: "How do you coach a new SE?", category: "behavioral" }).returning().get();
    const companyOnly = db.insert(questions).values({ text: "Why logistics?", category: "motivation" }).returning().get();
    // Tagged on the Questions page: one to the job, one to its company with no job, one already counted.
    bulkTagQuestions(db, { questionIds: [tagged.id], themeMode: "keep", roundsMode: "keep", whereMode: "add", roleId: s.job.id });
    bulkTagQuestions(db, { questionIds: [companyOnly.id, s.loose.id], themeMode: "keep", roundsMode: "keep", whereMode: "add", companyId: s.job.companyId! });
    expect(getJob(db, s.job.id)).toMatchObject({ questionCount: 3, companyOnlyQuestionCount: 1 });
    expect(getJob(db, s.job2.id)).toMatchObject({ questionCount: 1, companyOnlyQuestionCount: 0 });
  });

  it("lists every job and the numbered interview a question was asked in", () => {
    const s = seed();
    const bank = listQuestions(ctx.database.db);
    const merged = bank.find((q) => q.id === s.merged.id)!;
    expect(merged.companies).toEqual(["Aldermoor Analytics", "Fernbrook Logistics"]);
    expect(merged.jobs.map((j) => j.roleId)).toEqual([s.job2.id, s.job.id]);
    expect(merged.rounds.map((r) => [r.roundId, r.number, r.name])).toEqual([
      [s.screen2.id, 1, "Hiring manager"],
      [s.panel.id, 2, "Team panel"],
    ]);
    // A transcript not attached to an interview gives a job but no round.
    const loose = bank.find((q) => q.id === s.loose.id)!;
    expect(loose.jobs.map((j) => j.title)).toEqual(["Head of Solutions"]);
    expect(loose.rounds).toEqual([]);
  });

  it("adds, removes and replaces rounds and sets or clears the theme on many questions at once", () => {
    const s = seed();
    const { db } = ctx.database;
    const get = (id: string) => db.select().from(questions).where(eq(questions.id, id)).get()!;
    const ids = [s.merged.id, s.loose.id];

    expect(bulkTagQuestions(db, { questionIds: ids, themeMode: "set", theme: " Deals ", roundsMode: "add", rounds: ["Team panel", "Recruiter screen"] })).toBe(2);
    expect(get(s.merged.id)).toMatchObject({ theme: "Deals", askedIn: ["Recruiter screen", "Team panel"] });
    expect(get(s.loose.id)).toMatchObject({ theme: "Deals", askedIn: ["Team panel", "Recruiter screen"] });

    bulkTagQuestions(db, { questionIds: ids, themeMode: "keep", roundsMode: "remove", rounds: ["Recruiter screen"], category: "situational" });
    expect(get(s.merged.id)).toMatchObject({ theme: "Deals", askedIn: ["Team panel"], category: "situational" });

    bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "clear", roundsMode: "replace", rounds: [] });
    expect(get(s.loose.id)).toMatchObject({ theme: null, askedIn: [] });
  });

  it("refuses an empty or incomplete bulk change and skips merged duplicates", () => {
    const s = seed();
    const { db } = ctx.database;
    expect(() => bulkTagQuestions(db, { questionIds: [], themeMode: "clear", roundsMode: "keep" })).toThrow(/Tick at least one/);
    expect(() => bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep" })).toThrow(/Choose something/);
    expect(() => bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "set", theme: " ", roundsMode: "keep" })).toThrow(/theme to set/);
    expect(() => bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "add", rounds: [] })).toThrow(/rounds to add/);
    const dup = db.insert(questions).values({ text: "Tell me about a lost deal!", category: "behavioral", canonicalId: s.merged.id }).returning().get();
    expect(bulkTagQuestions(db, { questionIds: [dup.id, "missing"], themeMode: "clear", roundsMode: "keep" })).toBe(0);
  });

  it("adds where a question was asked by hand: job, numbered round and interviewer, without duplicates", () => {
    const s = seed();
    const { db } = ctx.database;
    const sam = db.insert(interviewers).values({ name: "Sam Placeholder", companyId: s.job.companyId, title: "VP Sales", interviewRole: "Hiring manager" }).returning().get();
    const input = { questionIds: [s.loose.id], themeMode: "keep" as const, roundsMode: "keep" as const, whereMode: "add" as const, roleId: s.job.id, roundId: s.panel.id, interviewerId: sam.id };
    bulkTagQuestions(db, input);
    bulkTagQuestions(db, input);
    const loose = listQuestions(db).find((q) => q.id === s.loose.id)!;
    expect(loose.rounds.map((r) => [r.number, r.name])).toEqual([[2, "Team panel"]]);
    expect(loose.askers.map(({ name, detail }) => ({ name, detail }))).toEqual([{ name: "Sam Placeholder", detail: "VP Sales · Hiring manager" }]);
    expect(loose.timesAsked).toBe(2);
    // Sam joins the panel, and the interview's recap lists the question.
    expect(db.select().from(roundInterviewers).all().some((r) => r.roundId === s.panel.id && r.interviewerId === sam.id)).toBe(true);
    expect(roundRecaps(db, [s.panel.id]).get(s.panel.id)!.questions.map((q) => q.questionId)).toContain(s.loose.id);
    expect(whereOptions(db).interviewers.find((i) => i.id === sam.id)).toMatchObject({ detail: "VP Sales · Hiring manager", roundIds: [s.panel.id] });
  });

  it("replaces every earlier asking, adds a typed interviewer with a title, and refuses mismatched picks", () => {
    const s = seed();
    const { db } = ctx.database;
    bulkTagQuestions(db, { questionIds: [s.merged.id], themeMode: "keep", roundsMode: "keep", whereMode: "replace", roleId: s.job2.id, roundId: s.screen2.id, newInterviewer: "Robin Newcomer", newInterviewerTitle: "CRO" });
    const merged = listQuestions(db).find((q) => q.id === s.merged.id)!;
    expect(merged.jobs.map((j) => j.title)).toEqual(["Director, Sales Engineering"]);
    expect(merged.askers.map(({ name, detail }) => ({ name, detail }))).toEqual([{ name: "Robin Newcomer", detail: "CRO" }]);
    expect(merged.timesAsked).toBe(1);
    const base = { questionIds: [s.loose.id], themeMode: "keep" as const, roundsMode: "keep" as const, whereMode: "add" as const };
    expect(() => bulkTagQuestions(db, { ...base })).toThrow(/company or job/);
    expect(() => bulkTagQuestions(db, { ...base, roleId: s.job.id, roundId: s.screen2.id })).toThrow(/isn't one of this job's interviews/);
    const other = db.insert(interviewers).values({ name: "Other Co Person", companyId: s.job2.companyId }).returning().get();
    expect(() => bulkTagQuestions(db, { ...base, roleId: s.job.id, interviewerId: other.id })).toThrow(/different company/);
  });

  it("describes an interviewer by title, LinkedIn headline when no title, and process role", () => {
    expect(interviewerDetail(null, "Recruiter", { headline: "Talent partner", roles: [], education: [], summary: "" })).toBe("Talent partner · Recruiter");
    expect(interviewerDetail(null, null, null)).toBeNull();
  });

  it("sets regions and prep status in bulk, and filters on them", () => {
    const s = seed();
    const { db } = ctx.database;
    const ids = [s.merged.id, s.loose.id];
    bulkTagQuestions(db, { questionIds: ids, themeMode: "keep", roundsMode: "keep", regionsMode: "add", regions: ["EMEA", "Global"], prepStatus: "working" });
    bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep", regionsMode: "remove", regions: ["Global"], prepStatus: "ready" });
    expect(listQuestions(db, { region: "Global" }).map((q) => q.id)).toEqual([s.merged.id]);
    expect(listQuestions(db, { region: "EMEA" }).map((q) => q.id).sort()).toEqual([...ids].sort());
    expect(listQuestions(db, { prep: "ready" }).map((q) => q.id)).toEqual([s.loose.id]);
    bulkTagQuestions(db, { questionIds: ids, themeMode: "keep", roundsMode: "keep", prepStatus: "clear" });
    expect(listQuestions(db, { prep: "none" })).toHaveLength(2);
    expect(() => bulkTagQuestions(db, { questionIds: ids, themeMode: "keep", roundsMode: "keep", regionsMode: "add", regions: [] })).toThrow(/regions to add/);
  });

  it("offers NAM sub-regions and finds them when filtering on a parent region", () => {
    const s = seed();
    const { db } = ctx.database;
    expect(filterOptions(db).regionChoices).toEqual(expect.arrayContaining(["NAM East", "NAM Northeast", "NAM South Central", "NAM Southwest"]));
    bulkTagQuestions(db, { questionIds: [s.merged.id], themeMode: "keep", roundsMode: "keep", regionsMode: "add", regions: ["NAM Northeast"] });
    bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep", regionsMode: "add", regions: ["NAM West"] });
    expect(listQuestions(db, { region: "NAM Northeast" }).map((q) => q.id)).toEqual([s.merged.id]);
    expect(listQuestions(db, { region: "NAM East" }).map((q) => q.id)).toEqual([s.merged.id]);
    expect(listQuestions(db, { region: "NAM West" }).map((q) => q.id)).toEqual([s.loose.id]);
    expect(listQuestions(db, { region: "NAM" }).map((q) => q.id).sort()).toEqual([s.merged.id, s.loose.id].sort());
    expect(listQuestions(db, { region: "NAM Southeast" })).toHaveLength(0);
    expect(regionRows(filterOptions(db).regionChoices)).toEqual([
      ["Global", "NAM", "LATAM", "EMEA", "APAC"],
      ["NAM East", "NAM Northeast", "NAM Southeast"],
      ["NAM Central", "NAM North Central", "NAM South Central"],
      ["NAM West", "NAM Northwest", "NAM Southwest"],
    ]);
    expect(regionDepth("NAM Southwest")).toBe(2);
  });

  it("tags a company without a job, creating a new company and interviewer there", () => {
    const s = seed();
    const { db } = ctx.database;
    bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep", whereMode: "add", newCompany: "Quillfeather Systems", newInterviewer: "Morgan Example", newInterviewerTitle: "CTO" });
    const loose = listQuestions(db).find((q) => q.id === s.loose.id)!;
    expect(loose.companies).toEqual(["Fernbrook Logistics", "Quillfeather Systems"]);
    expect(loose.jobs.map((j) => j.title)).toEqual(["Head of Solutions"]);
    expect(loose.askers.map(({ name, detail }) => ({ name, detail }))).toEqual([{ name: "Morgan Example", detail: "CTO" }]);
    const quill = db.select().from(companies).all().find((c) => c.name === "Quillfeather Systems")!;
    expect(listQuestions(db, { companyId: quill.id }).map((q) => q.id)).toEqual([s.loose.id]);
    expect(() => bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep", whereMode: "add" })).toThrow(/company or job/);
    expect(() => bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep", whereMode: "add", companyId: quill.id, roundId: s.panel.id })).toThrow(/Pick the job/);
    expect(() => bulkTagQuestions(db, { questionIds: [s.loose.id], themeMode: "keep", roundsMode: "keep", whereMode: "add", companyId: quill.id, roleId: s.job.id })).toThrow(/different company/);
  });
});
