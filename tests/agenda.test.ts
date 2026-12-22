import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companies } from "@/lib/db/schema";
import { COMPANY_COLORS, colorFromName, companyLook } from "@/lib/jobs/company-look";
import { calendarWeek, relativeWeek } from "@/lib/jobs/calendar";
import { hasHappened, homeAgenda, pickedWeekAgenda } from "@/lib/services/agenda";
import { listProcess, pauseStep } from "@/lib/services/hiring-process";
import { saveDebrief, setPrepDone } from "@/lib/services/job-prep";
import { addRound, calendarEvents, createJob, getJob, listJobs, setCompanyLook, setJobPaused, updateJobStatus } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic companies and people only.

describe("company look", () => {
  it("defaults to the icon's space color, or a stable color from the name for General", () => {
    expect(companyLook("Larkspur Data", "heart", null)).toMatchObject({ icon: "heart", color: "red", space: "Healthcare" });
    expect(companyLook("Larkspur Data", "heart", "violet")).toMatchObject({ icon: "heart", color: "violet", hex: COMPANY_COLORS.violet.hex });
    const general = companyLook("Larkspur Data", null, null);
    expect(general.icon).toBe("building");
    expect(general.color).toBe(colorFromName("Larkspur Data"));
    expect(companyLook("larkspur data ", null, null).color).toBe(general.color);
  });

  it("ignores unknown stored values instead of failing", () => {
    expect(companyLook("Quill Labs", "not-an-icon", "plaid")).toMatchObject({ icon: "building", color: colorFromName("Quill Labs") });
  });
});

describe("home agenda", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  // Saturday Dec 12, 2026, 10:00 local time.
  const NOW = new Date(2026, 11, 12, 10, 0);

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

  const job = (company: string, role = "Director of Solutions Engineering") => createJob(ctx, { company, role, stage: "screen" });

  it("stores a company's icon and color, keeps it when a later form leaves it alone, and shows it everywhere", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director", companyLook: { icon: "cpu", color: "pink" } });
    await createJob(ctx, { company: "Larkspur Data", role: "VP Solutions" });
    const row = db.select().from(companies).where(eq(companies.name, "Larkspur Data")).get()!;
    expect(row).toMatchObject({ icon: "cpu", color: "pink" });

    addRound(db, roleId, { name: "Panel", date: "2026-12-15", time: null, interviewers: [], notes: null });
    expect(calendarEvents(db, "2026-12-01", "2026-12-31")[0]!.look).toMatchObject({ icon: "cpu", color: "pink" });
    expect(listJobs(db, "2026-12-12").every((j) => j.look.icon === "cpu")).toBe(true);
    expect(getJob(db, roleId)).toMatchObject({ companyIcon: "cpu", companyColor: "pink" });

    setCompanyLook(db, row.id, { icon: null, color: null });
    expect(getJob(db, roleId)!.look).toMatchObject({ icon: "building", color: colorFromName("Larkspur Data") });
    expect(() => setCompanyLook(db, row.id, { icon: "bogus" as never, color: null })).toThrow();
  });

  it("is empty when nothing is booked", () => {
    const agenda = homeAgenda(ctx.database.db, NOW);
    expect(agenda.today).toBe("2026-12-12");
    expect(agenda.thisWeek).toMatchObject({ from: "2026-12-12", to: "2026-12-18", interviews: [], catchUp: [] });
    expect(agenda.upcoming).toEqual([]);
  });

  it("lists this week's interviews with prep progress, and everything booked after it as upcoming", async () => {
    const { db } = ctx.database;
    const a = await job("Larkspur Data");
    const b = await job("Quill Labs");
    addRound(db, a, { name: "Panel", date: "2026-12-15", time: "09:30", interviewers: [], notes: null });
    addRound(db, b, { name: "Recruiter screen", date: "2026-12-18", time: null, interviewers: [], notes: null });
    addRound(db, a, { name: "Final", date: "2026-12-22", time: null, interviewers: [], notes: null });
    addRound(db, b, { name: "Hiring manager", date: "2026-12-22", time: "14:00", interviewers: [], notes: null });
    addRound(db, b, { name: "Weeks away", date: "2027-01-28", time: null, interviewers: [], notes: null });

    const agenda = homeAgenda(db, NOW);
    expect(agenda.thisWeek.interviews.map((i) => [i.event.company, i.event.name])).toEqual([
      ["Larkspur Data", "Panel"],
      ["Quill Labs", "Recruiter screen"],
    ]);
    // Debrief and thank-you steps are follow-ups, not prep.
    expect(agenda.thisWeek.interviews[0]).toMatchObject({ prepDone: 0, prepTotal: 10 });
    expect(agenda.upcoming.map((e) => [e.date, e.name])).toEqual([
      ["2026-12-22", "Final"],
      ["2026-12-22", "Hiring manager"],
      ["2027-01-28", "Weeks away"],
    ]);
  });

  it("keeps a paused round in upcoming, marked paused, and drops a closed job's", async () => {
    const { db } = ctx.database;
    const a = await job("Larkspur Data");
    const b = await job("Quill Labs");
    const held = addRound(db, a, { name: "Case study", date: "2027-01-07", time: "12:00", interviewers: [], notes: null });
    addRound(db, a, { name: "Final", date: "2027-01-14", time: null, interviewers: [], notes: null });
    addRound(db, b, { name: "Panel", date: "2027-01-08", time: null, interviewers: [], notes: null });
    const step = listProcess(db, a, "2026-12-12").find((s) => s.interview?.id === held)!;
    pauseStep(db, step.id);
    updateJobStatus(db, b, { stage: "closed", outcome: null });

    expect(homeAgenda(db, NOW).upcoming.map((e) => [e.name, e.paused])).toEqual([
      ["Case study", true],
      ["Final", false],
    ]);

    // Pausing the whole job puts all of its interviews on hold, still listed.
    setJobPaused(db, a, true, NOW);
    expect(homeAgenda(db, NOW).upcoming.map((e) => [e.name, e.paused])).toEqual([
      ["Case study", true],
      ["Final", true],
    ]);
  });

  it("for a picked week, lists what is still to come outside it and nothing already held", async () => {
    const { db } = ctx.database;
    const a = await job("Larkspur Data");
    for (const [name, date] of [["Held", "2026-12-08"], ["Soon", "2026-12-15"], ["Later", "2027-01-07"]] as const) {
      addRound(db, a, { name, date, time: null, interviewers: [], notes: null });
    }
    const past = pickedWeekAgenda(db, new Date(2026, 10, 29, 12), NOW);
    expect(past.today).toBe("2026-12-12");
    expect(past.upcoming.map((e) => e.name)).toEqual(["Soon", "Later"]);
    const later = pickedWeekAgenda(db, new Date(2027, 0, 3, 12), NOW);
    expect(later.thisWeek.interviews.map((i) => i.event.name)).toEqual(["Later"]);
    expect(later.upcoming.map((e) => e.name)).toEqual(["Soon"]);
  });

  it("names the calendar week an interview is in", () => {
    expect(calendarWeek("2027-01-07")).toEqual({ from: "2027-01-03", to: "2027-01-09" });
    expect(calendarWeek("2027-01-03")).toEqual({ from: "2027-01-03", to: "2027-01-09" });
    expect(relativeWeek("2026-12-22", "2026-12-26")).toBe("This week");
    expect(relativeWeek("2026-12-22", "2026-12-29")).toBe("Next week");
    expect(relativeWeek("2026-12-22", "2027-01-07")).toBe("In 2 weeks");
  });

  it("lists prep whose date has come as to do now, and only calls it overdue inside 24 hours of the interview", async () => {
    const { db } = ctx.database;
    const a = await job("Larkspur Data");
    // Three days off (NOW is Dec 12, 10:00): late steps are "do now", not overdue.
    const round = addRound(db, a, { name: "Panel", date: "2026-12-15", time: null, interviewers: [], notes: null });
    setPrepDone(db, round, "analyze", true);

    const [prep] = homeAgenda(db, NOW).thisWeek.catchUp;
    expect(prep).toMatchObject({ kind: "prep", roundId: round, overdue: [] });
    expect(prep?.kind === "prep" && prep.dueNow).toEqual([
      "Pick the CV you sent for this job",
      "Read a research brief on the company",
      "Practice the questions this role is likely to ask",
      "Pick a story for each core competency",
      "Run a mock interview for this role",
    ]);

    updateJobStatus(db, a, { stage: "closed", outcome: null });
    expect(homeAgenda(db, NOW).thisWeek.catchUp).toEqual([]);
  });

  it("turns prep overdue once the interview is less than 24 hours away, to the hour", async () => {
    const { db } = ctx.database;
    const a = await job("Larkspur Data");
    const soon = addRound(db, a, { name: "Booked late", date: "2026-12-13", time: "09:00", interviewers: [], notes: null });
    const b = await job("Quill Labs");
    const later = addRound(db, b, { name: "Just over a day", date: "2026-12-13", time: "11:00", interviewers: [], notes: null });

    const catchUp = homeAgenda(db, NOW).thisWeek.catchUp.filter((c) => c.kind === "prep");
    const of = (id: string) => catchUp.find((c) => c.roundId === id);
    // 23 hours away: every step still open before it is overdue.
    expect(of(soon)).toMatchObject({ dueNow: [] });
    expect(of(soon)?.kind === "prep" && of(soon)!.overdue).toHaveLength(10);
    // 25 hours away: the same steps are only "do now".
    expect(of(later)).toMatchObject({ overdue: [] });
    expect(of(later)?.kind === "prep" && of(later)!.dueNow).toHaveLength(10);
  });

  it("asks for debriefs and thank-yous after an interview, until they are done or too old", async () => {
    const { db } = ctx.database;
    const a = await job("Larkspur Data");
    const recent = addRound(db, a, { name: "Panel", date: "2026-12-10", time: "11:00", interviewers: [], notes: null });
    const older = addRound(db, a, { name: "Screen", date: "2026-12-02", time: null, interviewers: [], notes: null });
    addRound(db, a, { name: "Ancient", date: "2026-11-20", time: null, interviewers: [], notes: null });
    const laterToday = addRound(db, a, { name: "Later today", date: "2026-12-12", time: "15:00", interviewers: [], notes: null });

    const followUps = homeAgenda(db, NOW).thisWeek.catchUp.filter((c) => c.kind === "followUp");
    expect(followUps.map((f) => [f.roundId, f.kind === "followUp" && f.needsDebrief, f.kind === "followUp" && f.needsThankYou])).toEqual([
      [recent, true, true],
      // Ten days on: still owes a debrief, but a thank-you is no longer worth a nudge.
      [older, true, false],
    ]);
    expect(followUps.some((f) => f.roundId === laterToday)).toBe(false);

    await saveDebrief(ctx, recent, { rating: 4, topics: "Synthetic topics", wentWell: "", improve: "", nextSteps: "" });
    setPrepDone(db, recent, "thanks", true);
    const left = homeAgenda(db, NOW).thisWeek.catchUp;
    expect(left.filter((c) => c.kind === "followUp").map((c) => c.roundId)).toEqual([older]);
    // The interview later today is still to come, so it shows as prep, not as a follow-up.
    expect(left.filter((c) => c.kind === "prep").map((c) => c.roundId)).toEqual([laterToday]);
  });

  it("treats an interview as happened once its start time passes", () => {
    expect(hasHappened({ date: "2026-12-11", time: null }, "2026-12-12", "10:00")).toBe(true);
    expect(hasHappened({ date: "2026-12-12", time: "09:00" }, "2026-12-12", "10:00")).toBe(true);
    expect(hasHappened({ date: "2026-12-12", time: "11:00" }, "2026-12-12", "10:00")).toBe(false);
    expect(hasHappened({ date: "2026-12-12", time: null }, "2026-12-12", "10:00")).toBe(false);
  });
});
