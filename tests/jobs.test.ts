import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { openDatabase } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { companies, encryptedFiles, hiringSteps, interviewers, jobFiles, practiceSessions, questions, questionSources, roles, sourceDocuments } from "@/lib/db/schema";
import { addStepsByName } from "@/lib/services/hiring-process";
import { mergePerson } from "@/lib/services/companies";
import { daysBetween, formatTime, isValidIsoDate, monthGrid, parseMonth, relativeDay, shiftMonth } from "@/lib/jobs/calendar";
import {
  addJobFile,
  addRound,
  calendarEvents,
  createJob,
  deleteJobFile,
  deleteRound,
  getJob,
  JobError,
  jobDownload,
  listJobs,
  setJobFileLinks,
  splitNames,
  updateJobPay,
  updateJobStatus,
  updateRound,
  upcomingInterviews,
} from "@/lib/services/jobs";
import { importJobDescription } from "@/lib/services/targeting";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people, pay or letters.
const JD = `Director of Solutions Engineering, Larkspur Data.
Lead a team of solutions engineers across two regions, own the technical win rate, partner with sales on forecasting and coach engineers on discovery.`;
const LETTER = "Dear hiring team, I am writing about the Director of Solutions Engineering role. (Synthetic test letter.)";

describe("calendar helpers", () => {
  it("builds Sunday-first month grids padded to whole weeks", () => {
    const weeks = monthGrid({ year: 2026, month: 12 });
    expect(weeks).toHaveLength(5);
    expect(weeks[0]![0]).toEqual({ date: "2026-11-29", day: 29, inMonth: false });
    expect(weeks[0]![2]).toEqual({ date: "2026-12-01", day: 1, inMonth: true });
    expect(weeks.flat().every((_, i, all) => i === 0 || daysBetween(all[i - 1]!.date, all[i]!.date) === 1)).toBe(true);
    expect(monthGrid({ year: 2026, month: 2 })).toHaveLength(4);
  });

  it("parses months, shifts across years and validates dates", () => {
    expect(parseMonth("2027-01", "2026-12-11")).toEqual({ year: 2027, month: 1 });
    expect(parseMonth("bogus", "2026-12-11")).toEqual({ year: 2026, month: 12 });
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2028-02-29")).toBe(true);
    expect(relativeDay("2026-12-11", "2026-12-12")).toBe("Tomorrow");
    expect(relativeDay("2026-12-11", "2026-12-18")).toBe("In 7 days");
    expect(formatTime("13:05")).toBe("1:05 PM");
    expect(formatTime("00:30")).toBe("12:30 AM");
  });

  it("splits interviewer names", () => {
    expect(splitNames("Ana Ruiz, Ben Ko\nAna Ruiz; ")).toEqual(["Ana Ruiz", "Ben Ko"]);
  });
});

describe("job projects", () => {
  let cleanup: () => void;
  let dir: string;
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

  const job = (over: Record<string, unknown> = {}) => ({
    company: "Larkspur Data",
    role: "Director of Solutions Engineering",
    pay: "$999k base (synthetic)",
    stage: "screen" as const,
    round: { name: "Recruiter screen", date: "2026-12-15", time: "09:30", interviewers: ["Ana Ruiz"], notes: null },
    ...over,
  });

  it("creates a job from its first interview, with the job description and cover letter encrypted", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, job(), {
      jobDescription: { text: JD, fileName: null },
      coverLetter: { text: LETTER, fileName: null },
    });
    const view = getJob(db, roleId)!;
    expect(view).toMatchObject({ title: "Director of Solutions Engineering", company: "Larkspur Data", pay: "$999k base (synthetic)", stage: "screen", outcome: null });
    expect(view.rounds).toEqual([
      expect.objectContaining({ name: "Recruiter screen", date: "2026-12-15", time: "09:30", interviewers: ["Ana Ruiz"] }),
    ]);
    // Stored as Markdown: the two lines become two paragraphs, same words.
    expect(view.jobDescription?.text).toBe(`${JD.split("\n").join("\n\n")}\n`);
    expect(view.files).toEqual([expect.objectContaining({ kind: "cover_letter", title: "Cover letter", text: LETTER })]);

    // The interviewer is a company interviewer, so questions can be tagged with them too.
    const ana = db.select().from(interviewers).where(eq(interviewers.name, "Ana Ruiz")).get()!;
    expect(db.select().from(companies).where(eq(companies.id, ana.companyId!)).get()?.name).toBe("Larkspur Data");

    // Files are encrypted on disk: the letter's text is not readable there.
    const fileId = view.files[0]!.fileId!;
    const onDisk = readFileSync(path.join(dir, "files", `${fileId}.enc`));
    expect(onDisk.includes(Buffer.from("Synthetic test letter"))).toBe(false);
    expect((await ctx.files.read(fileId)).toString("utf8")).toBe(LETTER);
  });

  it("adds a job to an existing role instead of splitting it, and shows what is already linked", async () => {
    const { db } = ctx.database;
    const existing = await importJobDescription(ctx, { role: "Director of Solutions Engineering", company: "Larkspur Data", text: JD, fileName: null });
    const q = db.insert(questions).values({ text: "Why Larkspur?", category: "motivation" }).returning().get().id;
    db.insert(questionSources).values({ questionId: q, roleId: existing }).run();
    db.insert(questionSources).values({ questionId: q, roleId: existing }).run();
    db.insert(practiceSessions).values({ mode: "mock", roleId: existing }).run();
    db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title: "Screen notes", roleId: existing, consentConfirmed: true }).run();

    const roleId = await createJob(ctx, job({ pay: null }));
    expect(roleId).toBe(existing);
    const view = getJob(db, roleId)!;
    expect(view.jobDescription).not.toBeNull();
    expect(view.questionCount).toBe(1);
    expect(view.practice.mocks).toBe(1);
    expect(view.sources.map((s) => s.title)).toEqual(["Screen notes"]);
    expect(db.select().from(roles).all()).toHaveLength(1);
  });

  it("keeps rounds in date order, reschedules them and puts them on the calendar", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, job());
    const panel = addRound(db, roleId, { name: "Panel", date: "2027-01-06", time: null, interviewers: ["Ben Ko", "Cara Lin"], notes: "Bring the demo." });
    expect(getJob(db, roleId)!.rounds.map((r) => r.name)).toEqual(["Recruiter screen", "Panel"]);

    updateRound(db, panel, { name: "Panel", date: "2026-12-20", time: "14:00", durationMinutes: "45", interviewers: ["Cara Lin"], notes: null });
    expect(getJob(db, roleId)!.rounds.find((r) => r.id === panel)?.durationMinutes).toBe(45);
    const dec = calendarEvents(db, "2026-12-01", "2026-12-31");
    expect(dec.map((e) => [e.date, e.name, e.interviewers])).toEqual([
      ["2026-12-15", "Recruiter screen", ["Ana Ruiz"]],
      ["2026-12-20", "Panel", ["Cara Lin"]],
    ]);
    expect(dec[0]).toMatchObject({ title: "Director of Solutions Engineering", company: "Larkspur Data", roleId });
    expect(upcomingInterviews(db, "2026-12-16").map((e) => e.name)).toEqual(["Panel"]);

    expect(deleteRound(db, panel)).toBe(roleId);
    expect(getJob(db, roleId)!.rounds).toHaveLength(1);
    expect(() => addRound(db, roleId, { name: "x", date: "2026-02-30", time: null, interviewers: [], notes: null })).toThrow("Pick the interview date");
    expect(() => addRound(db, roleId, { name: "x", date: "2026-12-20", time: null, durationMinutes: 2, interviewers: [], notes: null })).toThrow("at least 5 minutes");
    expect(() => addRound(db, roleId, { name: "x", date: "2026-12-20", time: null, durationMinutes: "45.5", interviewers: [], notes: null })).toThrow("whole minutes");
    const blank = addRound(db, roleId, { name: "x", date: "2026-12-20", time: null, durationMinutes: "", interviewers: [], notes: null });
    expect(getJob(db, roleId)!.rounds.find((r) => r.id === blank)?.durationMinutes).toBeNull();
  });

  it("lists jobs as a history: upcoming first, then past, then undated", async () => {
    const { db } = ctx.database;
    const past = await createJob(ctx, job({ company: "Old Co", round: { name: "Onsite", date: "2026-11-02", time: null, interviewers: [], notes: null } }));
    const soon = await createJob(ctx, job({ company: "Soon Co" }));
    const later = await createJob(ctx, job({ company: "Later Co", round: { name: "Screen", date: "2027-02-01", time: null, interviewers: [], notes: null } }));
    const undated = await importJobDescription(ctx, { role: "Field CTO", company: "Undated Co", text: JD, fileName: null });
    expect(listJobs(db, "2026-12-11").map((j) => j.id)).toEqual([soon, later, past, undated]);
    const pastJob = listJobs(db, "2026-12-11").find((j) => j.id === past)!;
    expect(pastJob).toMatchObject({ nextRound: null, lastRound: { name: "Onsite", date: "2026-11-02" }, stage: "screen" });
  });

  it("counts rounds from linked transcripts the same way on Home and the job page", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, job());
    const other = await createJob(ctx, job({ company: "Other Co" }));
    const doc = (title: string, interviewDate: string | null, over: Record<string, unknown> = {}) =>
      db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title, roleId, interviewDate, consentConfirmed: true, ...over }).run();
    doc("Same day as the screen", "2026-12-15");
    doc("Earlier call", "2026-12-02");
    doc("Earlier call, notes", "2026-12-02", { kind: "notes" });
    doc("Undated", null);
    doc("Failed", "2026-12-03", { status: "failed" });
    doc("Other job's", "2026-12-04", { roleId: other });
    doc("CV", "2026-12-05", { kind: "cv" });

    const home = listJobs(db, "2026-12-11").find((j) => j.id === roleId)!;
    expect(home.roundCount).toEqual({ total: 3, booked: 1, fromTranscripts: 2 });
    expect(home.rounds).toBe(3);
    expect(getJob(db, roleId)!.roundCount).toEqual(home.roundCount);
    expect(listJobs(db, "2026-12-11").find((j) => j.id === other)!.roundCount).toEqual({ total: 2, booked: 1, fromTranscripts: 1 });
  });

  it("tracks stage, outcome and pay", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, job());
    updateJobStatus(db, roleId, { stage: "closed", outcome: "withdrawn" });
    updateJobPay(db, roleId, "  ");
    expect(getJob(db, roleId)).toMatchObject({ stage: "closed", outcome: "withdrawn", pay: null });
    expect(() => updateJobStatus(db, roleId, { stage: "screen", outcome: "accepted" })).toThrow("outcome");
    expect(() => updateJobStatus(db, "missing", { stage: "screen", outcome: null })).toThrow(JobError);
  });

  it("serves only this job's files for download and deletes files with their encrypted copy", async () => {
    const { db } = ctx.database;
    const a = await createJob(ctx, job(), { jobDescription: { text: JD, fileName: null } });
    const b = await createJob(ctx, job({ company: "Other Co" }));
    const fileRow = await addJobFile(ctx, a, { kind: "other", title: "Offer notes", text: null, fileName: "notes.pdf", mimeType: "application/pdf" }, Buffer.from("%PDF-synthetic"));
    const { fileId } = db.select().from(jobFiles).where(eq(jobFiles.id, fileRow)).get()!;
    const jdFileId = getJob(db, a)!.jobDescription!.fileId!;

    expect(jobDownload(db, a, fileId!)).toEqual({ fileId, name: "notes.pdf", mimeType: "application/pdf" });
    expect(jobDownload(db, a, jdFileId)?.fileId).toBe(jdFileId);
    expect(jobDownload(db, b, fileId!)).toBeNull();

    expect(await deleteJobFile(ctx, fileRow)).toBe(a);
    expect(db.select().from(encryptedFiles).where(eq(encryptedFiles.id, fileId!)).get()).toBeUndefined();
    expect(existsSync(path.join(dir, "files", `${fileId}.enc`))).toBe(false);
    await expect(addJobFile(ctx, a, { kind: "cover_letter", title: "Empty", text: null, fileName: null, mimeType: null })).rejects.toThrow("Upload a file");
  });

  it("aligns a case study to a round and several people of its own job only", async () => {
    const { db } = ctx.database;
    const a = await createJob(ctx, job({ company: "Fernhill Labs" }));
    const b = await createJob(ctx, job({ company: "Quillmark" }));
    addStepsByName(db, a, ["Case study presentation"]);
    addStepsByName(db, b, ["Panel"]);
    const stepA = db.select().from(hiringSteps).where(eq(hiringSteps.roleId, a)).get()!.id;
    const stepB = db.select().from(hiringSteps).where(eq(hiringSteps.roleId, b)).get()!.id;
    const companyA = getJob(db, a)!.companyId!;
    const companyB = getJob(db, b)!.companyId!;
    const dana = db.insert(interviewers).values({ name: "Dana Okafor", companyId: companyA }).returning().get().id;
    const ari = db.insert(interviewers).values({ name: "Ari Bell", companyId: companyA }).returning().get().id;
    const other = db.insert(interviewers).values({ name: "Lee Park", companyId: companyB }).returning().get().id;

    const fileId = await addJobFile(ctx, a, {
      kind: "case_study",
      title: "Case brief",
      text: "Synthetic brief.",
      fileName: null,
      mimeType: null,
      hiringStepId: stepA,
      interviewerIds: [dana, ari, dana],
    });
    const f = getJob(db, a)!.files.find((x) => x.id === fileId)!;
    expect(f).toMatchObject({
      kind: "case_study",
      step: { id: stepA, name: "Case study presentation" },
      people: [
        { id: ari, name: "Ari Bell" },
        { id: dana, name: "Dana Okafor" },
      ],
    });

    // Another job's round or another company's person is refused, even beside a valid one.
    await expect(addJobFile(ctx, a, { kind: "interview_spec", title: "Spec", text: "x", fileName: null, mimeType: null, hiringStepId: stepB })).rejects.toBeInstanceOf(JobError);
    expect(() => setJobFileLinks(db, a, fileId, { hiringStepId: null, interviewerIds: [dana, other] })).toThrow(JobError);
    expect(() => setJobFileLinks(db, a, fileId, { hiringStepId: null, interviewerIds: ["no-such-person"] })).toThrow(JobError);
    expect(() => setJobFileLinks(db, b, fileId, { hiringStepId: null, interviewerIds: [] })).toThrow(JobError);
    expect(getJob(db, a)!.files.find((x) => x.id === fileId)!.people).toHaveLength(2);

    setJobFileLinks(db, a, fileId, { hiringStepId: null, interviewerIds: [ari] });
    expect(getJob(db, a)!.files.find((x) => x.id === fileId)).toMatchObject({ step: null, people: [{ id: ari, name: "Ari Bell" }] });

    // Merging a duplicate person moves the file over to the person kept.
    mergePerson(db, companyA, ari, dana);
    expect(getJob(db, a)!.files.find((x) => x.id === fileId)!.people).toEqual([{ id: dana, name: "Dana Okafor" }]);

    // Deleting a person drops them from the file, the file stays.
    db.delete(interviewers).where(eq(interviewers.id, dana)).run();
    expect(getJob(db, a)!.files.find((x) => x.id === fileId)).toMatchObject({ people: [] });

    // Deleting the round clears the link, the file stays.
    setJobFileLinks(db, a, fileId, { hiringStepId: stepA, interviewerIds: [] });
    db.delete(hiringSteps).where(eq(hiringSteps.id, stepA)).run();
    expect(getJob(db, a)!.files.find((x) => x.id === fileId)).toMatchObject({ step: null });
  });

});

describe("migration 0008 on an existing vault", () => {
  it("keeps existing roles and gives them a stage", async () => {
    const { dir, cleanup } = makeTempDir();
    try {
      // A copy of the migrations folder as it was before 0008.
      const old = path.join(dir, "drizzle-0007");
      mkdirSync(path.join(old, "meta"), { recursive: true });
      const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
      const before = journal.entries.filter((e) => e.idx <= 7);
      for (const e of before) cpSync(path.join("drizzle", `${e.tag}.sql`), path.join(old, `${e.tag}.sql`));
      writeFileSync(path.join(old, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: before }));

      const handle = await openDatabase(path.join(dir, "callbackiq.db"), randomBytes(32));
      try {
        runMigrations(handle.db, old);
        handle.sqlite.prepare("INSERT INTO companies (id, name) VALUES ('c1', 'Larkspur Data')").run();
        handle.sqlite.prepare("INSERT INTO roles (id, company_id, title) VALUES ('r1', 'c1', 'Director of SE')").run();
        runMigrations(handle.db, path.resolve("drizzle"));
        const role = handle.db.select().from(roles).where(eq(roles.id, "r1")).get();
        expect(role).toMatchObject({ title: "Director of SE", stage: "applied", outcome: null, pay: null });
        expect(getJob(handle.db, "r1")?.rounds).toEqual([]);
      } finally {
        handle.close();
      }
    } finally {
      cleanup();
    }
  });
});

describe("migration 0052 on an existing vault", () => {
  it("moves each file's one person into its list of people", async () => {
    const { dir, cleanup } = makeTempDir();
    try {
      const old = path.join(dir, "drizzle-0051");
      mkdirSync(path.join(old, "meta"), { recursive: true });
      const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
      const before = journal.entries.filter((e) => e.idx <= 51);
      for (const e of before) cpSync(path.join("drizzle", `${e.tag}.sql`), path.join(old, `${e.tag}.sql`));
      writeFileSync(path.join(old, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: before }));

      const handle = await openDatabase(path.join(dir, "callbackiq.db"), randomBytes(32));
      try {
        runMigrations(handle.db, old);
        const run = (q: string) => handle.sqlite.prepare(q).run();
        run("INSERT INTO companies (id, name) VALUES ('c1', 'Larkspur Data')");
        run("INSERT INTO roles (id, company_id, title) VALUES ('r1', 'c1', 'Director of SE')");
        run("INSERT INTO interviewers (id, name, company_id) VALUES ('p1', 'Dana Okafor', 'c1')");
        run("INSERT INTO job_files (id, role_id, kind, title, interviewer_id) VALUES ('f1', 'r1', 'case_study', 'Case brief', 'p1')");
        run("INSERT INTO job_files (id, role_id, kind, title) VALUES ('f2', 'r1', 'other', 'Notes')");
        runMigrations(handle.db, path.resolve("drizzle"));
        const files = getJob(handle.db, "r1")!.files;
        expect(files.find((f) => f.id === "f1")).toMatchObject({ title: "Case brief", people: [{ id: "p1", name: "Dana Okafor" }] });
        expect(files.find((f) => f.id === "f2")).toMatchObject({ title: "Notes", people: [] });
        expect(handle.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = '__job_file_people_stash'").get()).toBeUndefined();
      } finally {
        handle.close();
      }
    } finally {
      cleanup();
    }
  });
});
