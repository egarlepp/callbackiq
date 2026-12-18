import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, practiceSessions, questions, roles, sourceDocuments } from "@/lib/db/schema";
import {
  addJobMeeting,
  addRound,
  createJob,
  deleteJobEvent,
  DEFAULT_INTERVIEWER_ROLES,
  getJob,
  interviewerRoleOptions,
  JobError,
  jobOptions,
  jobRef,
  jobTimeline,
  listJobs,
  updateJobDetails,
  updateJobStatus,
  webLinkSchema,
} from "@/lib/services/jobs";
import { getJobBrief, updateBriefSettings } from "@/lib/services/job-prep";
import { auditCsv, jobAudit, logJobActivity, logRoundActivity, parseAuditFilter } from "@/lib/services/job-activity";
import { importSource, JobLinkError, listSources } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people, pay or links.
const TRANSCRIPT = "Interviewer: Tell me about a deal you turned around.\nMe: At a synthetic company we rebuilt the demo plan.";

describe("web links on a job", () => {
  it("adds https to bare hosts and keeps only http(s) links", () => {
    expect(webLinkSchema.parse("acme.example")).toBe("https://acme.example/");
    expect(webLinkSchema.parse(" https://acme.example/careers/42 ")).toBe("https://acme.example/careers/42");
    expect(webLinkSchema.parse("")).toBeNull();
    expect(webLinkSchema.parse(null)).toBeNull();
    expect(webLinkSchema.safeParse("javascript:alert(1)").success).toBe(false);
    expect(webLinkSchema.safeParse("ftp://acme.example").success).toBe(false);
    expect(webLinkSchema.safeParse("not a link").success).toBe(false);
  });
});

describe("the job as the hub", () => {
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

  it("adds a job with no interview date, with its new details", async () => {
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director of Solutions Engineering",
      workArrangement: "hybrid",
      companyUrl: "larkspur.example",
      roleUrl: "https://larkspur.example/jobs/7",
      about: "Leads eight SEs across two regions.",
      whatsInItForMe: "WIIFM-SECRET: a path to VP.",
    });
    const job = getJob(ctx.database.db, roleId)!;
    expect(job.rounds).toEqual([]);
    expect(job.stage).toBe("applied");
    expect(job).toMatchObject({
      workArrangement: "hybrid",
      companyUrl: "https://larkspur.example/",
      roleUrl: "https://larkspur.example/jobs/7",
      about: "Leads eight SEs across two regions.",
      whatsInItForMe: "WIIFM-SECRET: a path to VP.",
    });
    await expect(createJob(ctx, { company: "Larkspur Data", role: "Other", roleUrl: "javascript:alert(1)" })).rejects.toThrow();
  });

  it("reuses an existing job without moving its stage back or wiping what it has", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", stage: "onsite", about: "Kept." });
    const again = await createJob(ctx, { company: "Larkspur Data", role: "Director", stage: "applied", workArrangement: "remote" });
    expect(again).toBe(roleId);
    expect(getJob(db, roleId)).toMatchObject({ stage: "onsite", about: "Kept.", workArrangement: "remote" });
    expect(db.select().from(roles).all()).toHaveLength(1);
  });

  it("edits details, and clears a field left blank", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", about: "Old", companyUrl: "larkspur.example" });
    updateJobDetails(db, roleId, { workArrangement: "onsite", companyUrl: null, roleUrl: "larkspur.example/jobs/1", about: "New", whatsInItForMe: null });
    expect(getJob(db, roleId)).toMatchObject({ workArrangement: "onsite", companyUrl: null, roleUrl: "https://larkspur.example/jobs/1", about: "New" });
    expect(() => updateJobDetails(db, "missing", {})).toThrow(JobError);
  });

  it("lists jobs for pickers by company, then title", async () => {
    await createJob(ctx, { company: "Zephyr Labs", role: "Head of SE" });
    await createJob(ctx, { company: "Aster Co", role: "VP Sales Engineering" });
    await createJob(ctx, { company: "Aster Co", role: "Director" });
    expect(jobOptions(ctx.database.db).map((j) => j.label)).toEqual([
      "Director at Aster Co",
      "VP Sales Engineering at Aster Co",
      "Head of SE at Zephyr Labs",
    ]);
  });

  it("files an import under the picked job and its company, and shows it on the job's page", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director" });
    const docId = await importSource(ctx, {
      title: "Panel notes",
      kind: "notes",
      text: TRANSCRIPT,
      fileName: null,
      roleId,
      interviewDate: null,
      interviewers: [],
      consentConfirmed: true,
    });
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc.roleId).toBe(roleId);
    expect(doc.companyId).toBe(jobRef(db, roleId).companyId);
    expect(listSources(db)[0]).toMatchObject({ company: "Larkspur Data", role: "Director" });
    expect(getJob(db, roleId)!.sources.map((s) => s.title)).toEqual(["Panel notes"]);

    await expect(
      importSource(ctx, { title: "Lost", kind: "notes", text: TRANSCRIPT, fileName: null, roleId: "gone", interviewDate: null, interviewers: [], consentConfirmed: true }),
    ).rejects.toBeInstanceOf(JobLinkError);
  });

  it("puts About the job in that job's brief only, can turn it off, and never sends What's in it for me", async () => {
    const { db } = ctx.database;
    const a = await createJob(ctx, { company: "Alpha Co", role: "Director", workArrangement: "remote", about: "ALPHA-ABOUT", whatsInItForMe: "WIIFM-ALPHA" });
    await createJob(ctx, { company: "Beta Co", role: "Director", about: "BETA-ABOUT", whatsInItForMe: "WIIFM-BETA" });

    const brief = getJobBrief(db, a, "2026-12-11")!;
    expect(brief.text).toContain("ALPHA-ABOUT");
    expect(brief.text).toContain("Work arrangement: Remote");
    expect(brief.text).not.toMatch(/BETA|Beta Co|WIIFM/);
    expect(brief.sections.find((s) => s.key === "about")).toMatchObject({ source: "you", included: true });

    updateBriefSettings(db, a, { notes: "", weights: { about: "off" } });
    const off = getJobBrief(db, a, "2026-12-11")!;
    expect(off.text).not.toContain("ALPHA-ABOUT");
    expect(off.sections.find((s) => s.key === "about")).toMatchObject({ off: true, included: false });
  });
});

describe("interviewer roles and job metrics", () => {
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

  it("keeps each interviewer's role, shows it on every round they are in, and offers new roles everywhere", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: {
        name: "Panel",
        date: "2026-12-20",
        time: null,
        interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }, "Ben Ko", { name: "Cara Lin", role: "Solutions architect" }],
        notes: null,
      },
    });
    addRound(db, roleId, { name: "Final", date: "2027-01-05", time: null, interviewers: ["Ana Ruiz"], notes: null });
    const [panel, final] = getJob(db, roleId)!.rounds;
    expect(panel!.people.map(({ name, role }) => ({ name, role }))).toEqual([
      { name: "Ana Ruiz", role: "Recruiter" },
      { name: "Ben Ko", role: null },
      { name: "Cara Lin", role: "Solutions architect" },
    ]);
    expect(panel!.interviewers).toEqual(["Ana Ruiz", "Ben Ko", "Cara Lin"]);
    // No role given on the second round: the person keeps the one they have.
    expect(final!.people.map(({ name, role }) => ({ name, role }))).toEqual([{ name: "Ana Ruiz", role: "Recruiter" }]);

    const options = interviewerRoleOptions(db);
    expect(options.slice(0, DEFAULT_INTERVIEWER_ROLES.length)).toEqual([...DEFAULT_INTERVIEWER_ROLES]);
    expect(options).toContain("Solutions architect");
    expect(options.filter((o) => o.toLowerCase() === "recruiter")).toHaveLength(1);
  });

  it("averages practice scores for this job only", async () => {
    const { db } = ctx.database;
    const a = await createJob(ctx, { company: "Alpha Co", role: "Director" });
    const b = await createJob(ctx, { company: "Beta Co", role: "Director" });
    const q = db.insert(questions).values({ text: "Why us?", category: "motivation" }).returning().get().id;
    const sa = db.insert(practiceSessions).values({ mode: "practice", roleId: a }).returning().get().id;
    const sb = db.insert(practiceSessions).values({ mode: "practice", roleId: b }).returning().get().id;
    let attemptNo = 0;
    for (const [sessionId, overallScore] of [[sa, 60], [sa, 81], [sb, 10]] as const) {
      db.insert(attempts).values({ questionId: q, sessionId, attemptNo: ++attemptNo, overallScore, transcript: "synthetic" }).run();
    }
    db.insert(attempts).values({ questionId: q, sessionId: sa, attemptNo: attemptNo + 1, transcript: "not scored yet" }).run();
    expect(getJob(db, a)!.practice).toMatchObject({ scored: 2, avgScore: 71 });
    expect(getJob(db, b)!.practice).toMatchObject({ scored: 1, avgScore: 10 });
    expect(listJobs(db, "2026-12-11").find((j) => j.id === a)).toMatchObject({ workArrangement: null, rounds: 0 });
  });
});

describe("the job calendar", () => {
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

  it("shows interviews, meetings and each stage or outcome change on its day, for this job only", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      stage: "screen",
      round: { name: "Panel", date: "2026-12-16", time: "14:00", interviewers: [], notes: null },
    });
    const other = await createJob(ctx, { company: "Other Co", role: "Director" });
    updateJobStatus(db, roleId, { stage: "onsite", outcome: null }, "2026-12-10");
    updateJobStatus(db, roleId, { stage: "onsite", outcome: null }, "2026-12-11"); // no change, no entry
    updateJobStatus(db, roleId, { stage: "offer", outcome: "accepted" }, "2026-12-20");
    addJobMeeting(db, roleId, { title: "Coffee chat", date: "2026-12-12", time: "09:00" });
    addJobMeeting(db, other, { title: "OTHER-JOB", date: "2026-12-12", time: null });
    expect(() => addJobMeeting(db, roleId, { title: "", date: "2026-12-12", time: null })).toThrow();

    // The job's first stage is recorded on the day it was added (the real today), so leave it out here.
    const all = jobTimeline(db, roleId, "2000-01-01", "2099-12-31");
    expect(all.filter((e) => e.title === "Stage: Screen")).toHaveLength(1);
    const entries = jobTimeline(db, roleId, "2026-12-01", "2026-12-31").filter((e) => e.title !== "Stage: Screen");
    expect(entries.map((e) => [e.date, e.kind, e.title])).toEqual([
      ["2026-12-10", "stage", "Stage: Onsite"],
      ["2026-12-12", "meeting", "Coffee chat"],
      ["2026-12-16", "interview", "Panel"],
      ["2026-12-20", "stage", "Stage: Offer"],
      ["2026-12-20", "outcome", "Outcome: Accepted"],
    ]);

    const meeting = entries.find((e) => e.kind === "meeting")!;
    expect(deleteJobEvent(db, meeting.id)).toBe(roleId);
    expect(jobTimeline(db, roleId, "2026-12-12", "2026-12-12").filter((e) => e.kind === "meeting")).toEqual([]);
  });

  it("keeps an audit trail: activity entries, only meetings can be removed, newest first, filters and CSV", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", stage: "screen" });
    const other = await createJob(ctx, { company: "Other Co", role: "Director" });
    const roundId = addRound(db, roleId, { name: "Panel", date: "2026-12-16", time: null, interviewers: [], notes: null });
    const at = (iso: string) => new Date(iso);

    expect(logRoundActivity(db, roundId, "Attached a transcript", at("2026-12-12T10:30:00"))).toBe(roleId);
    expect(logRoundActivity(db, "missing", "Nothing", at("2026-12-12T10:30:00"))).toBeNull();
    logJobActivity(db, roleId, "=HYPERLINK(\"x\")", "a, \"quoted\" detail", at("2026-12-13T08:05:00"));
    logJobActivity(db, other, "OTHER-JOB", null, at("2026-12-13T08:05:00"));
    logJobActivity(db, "missing-job", "Ignored");
    addJobMeeting(db, roleId, { title: "Coffee chat", date: "2026-12-14", time: null });

    const all = jobAudit(db, roleId);
    expect(all.some((e) => e.title === "OTHER-JOB")).toBe(false);
    const transcript = all.find((e) => e.title === "Attached a transcript")!;
    expect(transcript).toMatchObject({ kind: "activity", date: "2026-12-12", time: "10:30", detail: "Panel interview, Wed, Dec 16, 2026" });
    // Newest date first; the interview sits on its scheduled day.
    const dated = all.filter((e) => e.kind !== "stage");
    expect(dated.map((e) => e.title)).toEqual(["Panel", "Coffee chat", "=HYPERLINK(\"x\")", "Attached a transcript"]);

    // Stage, outcome and activity entries are the audit trail: they cannot be removed.
    const stage = all.find((e) => e.kind === "stage")!;
    expect(() => deleteJobEvent(db, stage.id)).toThrow(JobError);
    expect(() => deleteJobEvent(db, transcript.id)).toThrow(JobError);
    const meeting = all.find((e) => e.kind === "meeting")!;
    deleteJobEvent(db, meeting.id, at("2026-12-15T09:00:00"));
    const after = jobAudit(db, roleId);
    expect(after.find((e) => e.kind === "meeting")).toBeUndefined();
    expect(after.find((e) => e.title === "Removed meeting: Coffee chat")).toMatchObject({ kind: "activity", detail: "Was on 2026-12-14" });

    expect(jobAudit(db, roleId, "interview").map((e) => e.kind)).toEqual(["interview"]);
    expect(new Set(jobAudit(db, roleId, "status").map((e) => e.kind))).toEqual(new Set(["stage"]));
    expect(jobAudit(db, roleId, "activity").every((e) => e.kind === "activity")).toBe(true);
    expect(parseAuditFilter("nonsense")).toBe("all");

    const csv = auditCsv(jobAudit(db, roleId, "activity"));
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("Date,Time,Type,What,Detail");
    expect(lines[1]).toBe("2026-12-12,10:30,Activity,Attached a transcript,\"Panel interview, Wed, Dec 16, 2026\"");
    // Formula-looking cells are defused, quotes doubled.
    expect(lines[2]).toBe(`2026-12-13,08:05,Activity,"'=HYPERLINK(""x"")","a, ""quoted"" detail"`);
  });
});
