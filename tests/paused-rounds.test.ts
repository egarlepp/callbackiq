import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { missedNote, pausedLabel, pausedSince } from "@/lib/jobs/paused-label";
import { roundHistory } from "@/lib/jobs/round-history";
import { currentRoundId } from "@/lib/jobs/round-phase";
import { upcomingInterviews as askUpcoming } from "@/lib/services/ask-library";
import { debriefsToAsk } from "@/lib/services/finished-interviews";
import { addStepsByName, bookStep, linkStepToInterview, listProcess, markStepDone, pauseStep, processCounts, restoreStep, skipStep } from "@/lib/services/hiring-process";
import { nextRoundOf } from "@/lib/services/home-focus";
import { interviewPage } from "@/lib/services/interview-page";
import { addRound, calendarEvents, createJob, listJobs, setJobPaused, upcomingInterviews, updateJobStatus } from "@/lib/services/jobs";
import { jobHolds, pausedInterviewIds } from "@/lib/services/paused-rounds";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TODAY = "2026-12-14";
const iv = (name: string, date: string) => ({ name, date, time: null, interviewers: [], notes: null });

describe("paused rounds", () => {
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

  const job = () => createJob(ctx, { company: "Northwind Ledger", role: "Solutions Engineer" });
  const summary = (roleId: string) => {
    const j = listJobs(ctx.database.db, TODAY).find((x) => x.id === roleId);
    if (!j) throw new Error("job missing");
    return j;
  };

  it("pauses and resumes a round that is not booked, and it stays the current one", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const [screen, panel] = addStepsByName(db, roleId, ["Recruiter screen", "Panel", "Offer"]).map((s) => s.id) as [string, string, string];
    markStepDone(db, screen);
    pauseStep(db, panel);
    const steps = listProcess(db, roleId, TODAY);
    expect(steps.map((s) => s.state)).toEqual(["done", "paused", "to-schedule"]);
    expect(processCounts(steps)).toEqual({ total: 3, done: 1, scheduled: 0, toSchedule: 1, paused: 1, skipped: 0 });
    expect(currentRoundId(steps)).toBe(panel);
    expect(nextRoundOf(steps)).toMatchObject({ state: "unbooked", paused: true, name: "Panel" });
    expect(summary(roleId).hold?.round).toEqual({ stepId: panel, name: "Panel" });
    restoreStep(db, panel);
    expect(listProcess(db, roleId, TODAY).find((s) => s.id === panel)?.state).toBe("to-schedule");
    expect(summary(roleId).hold).toBeNull();
  });

  it("keeps a booked round's date but stops counting it as coming up", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const held = addRound(db, roleId, iv("Panel", "2026-12-16"));
    const later = addRound(db, roleId, iv("Founder", "2026-12-20"));
    const step = listProcess(db, roleId, TODAY).find((s) => s.interview?.id === held);
    if (!step) throw new Error("no step");
    pauseStep(db, step.id);
    expect(pausedInterviewIds(db)).toEqual(new Set([held]));
    expect(summary(roleId).nextRound?.id).toBe(later);
    expect(upcomingInterviews(db, TODAY).map((e) => e.id)).toEqual([later]);
    expect(askUpcoming(db, TODAY).map((e) => e.roundId)).toEqual([later]);
    expect(askUpcoming(db, TODAY, 1).map((e) => e.roundId)).toEqual([later]);
    // The calendar still shows it, marked.
    expect(calendarEvents(db, TODAY, "2026-12-31").map((e) => [e.id, e.paused])).toEqual([[held, true], [later, false]]);
    expect(interviewPage(db, roleId, held, TODAY)).toMatchObject({ paused: true, isPast: false });
  });

  it("is neither held nor waiting for a debrief once its date has passed", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const held = addRound(db, roleId, iv("Panel", "2026-12-13"));
    const [step] = listProcess(db, roleId, TODAY);
    expect(debriefsToAsk(db, new Date(`${TODAY}T12:00:00`)).map((d) => d.roundId)).toEqual([held]);
    pauseStep(db, step!.id);
    expect(listProcess(db, roleId, TODAY)[0]?.state).toBe("paused");
    expect(summary(roleId).lastRound).toBeNull();
    expect(debriefsToAsk(db, new Date(`${TODAY}T12:00:00`))).toEqual([]);
    expect(interviewPage(db, roleId, held, TODAY)).toMatchObject({ paused: true, isPast: false });
  });

  it("resumes when the round is booked, linked, or a matching interview is added", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const [a, b, c] = addStepsByName(db, roleId, ["Panel", "Founder", "Reference check"]).map((s) => s.id) as [string, string, string];
    for (const id of [a, b, c]) pauseStep(db, id);
    bookStep(db, a, iv("Panel", "2026-12-18"));
    const loose = addRound(db, roleId, iv("Chat about the team", "2026-12-19"));
    listProcess(db, roleId, TODAY);
    linkStepToInterview(db, b, loose);
    addRound(db, roleId, iv("Reference check", "2026-12-21"));
    const states = new Map(listProcess(db, roleId, TODAY).map((s) => [s.id, s.state]));
    expect([a, b, c].map((id) => states.get(id))).toEqual(["scheduled", "scheduled", "scheduled"]);
  });

  it("says nothing about a closed job, and names the first paused round otherwise", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const [, panel, offer] = addStepsByName(db, roleId, ["Recruiter screen", "Panel", "Offer"]).map((s) => s.id) as [string, string, string];
    pauseStep(db, offer);
    pauseStep(db, panel);
    expect(jobHolds(db).get(roleId)?.round?.name).toBe("Panel");
    updateJobStatus(db, roleId, { stage: "closed", outcome: "withdrawn" });
    expect(jobHolds(db).has(roleId)).toBe(false);
    expect(summary(roleId).hold).toBeNull();
  });

  it("pauses the whole job: what is still to come is on hold, what was held stays held", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const held = addRound(db, roleId, iv("Recruiter screen", "2026-12-09"));
    const morning = addRound(db, roleId, { ...iv("Hiring manager", TODAY), time: "09:00" });
    const evening = addRound(db, roleId, { ...iv("Panel", TODAY), time: "17:00" });
    const later = addRound(db, roleId, iv("Founder", "2026-12-20"));
    const [offer] = addStepsByName(db, roleId, ["Offer"]).map((s) => s.id);
    const at = new Date(`${TODAY}T12:00:00`);
    setJobPaused(db, roleId, true, at);
    setJobPaused(db, roleId, true, new Date("2026-12-18T12:00:00"));
    expect(pausedInterviewIds(db)).toEqual(new Set([evening, later]));
    expect(jobHolds(db).get(roleId)).toEqual({ roleId, round: null, since: at, interviewDate: TODAY });
    expect(summary(roleId)).toMatchObject({ nextRound: { id: morning }, lastRound: { id: held } });
    // Still on hold once its date has gone by, instead of turning into a finished round.
    const steps = listProcess(db, roleId, "2026-12-22");
    expect(steps.map((s) => [s.interview?.id ?? s.id, s.state, s.heldByJob])).toEqual([
      [held, "done", false],
      [morning, "done", false],
      [evening, "paused", true],
      [later, "paused", true],
      [offer, "to-schedule", false],
    ]);
    setJobPaused(db, roleId, false);
    expect(jobHolds(db).has(roleId)).toBe(false);
    expect(listProcess(db, roleId, TODAY).map((s) => s.state)).toEqual(["done", "scheduled", "scheduled", "scheduled", "to-schedule"]);
  });

  it("closing a paused job takes it off hold for good, and a closed job can't be paused", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    setJobPaused(db, roleId, true);
    updateJobStatus(db, roleId, { stage: "closed", outcome: "rejected" });
    setJobPaused(db, roleId, true);
    updateJobStatus(db, roleId, { stage: "screen", outcome: null });
    expect(jobHolds(db).has(roleId)).toBe(false);
  });

  it("keeps the date a round was first paused, and says how long ago that was", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const [panel] = addStepsByName(db, roleId, ["Panel"]).map((s) => s.id) as [string];
    const at = new Date("2026-12-02T09:00:00");
    pauseStep(db, panel, at);
    pauseStep(db, panel, new Date(`${TODAY}T09:00:00`));
    expect(listProcess(db, roleId, TODAY)[0]?.pausedAt).toEqual(at);
    expect(pausedLabel(at, TODAY)).toBe("Paused 12 days");
    expect(pausedLabel(at, "2026-12-03")).toBe("Paused 1 day");
    expect(pausedLabel(at, "2026-12-02")).toBe("Paused today");
    expect(pausedLabel(null, TODAY)).toBe("Paused");
    expect(pausedSince(at, TODAY)).toBe("has been paused since Wed, Dec 2 (12 days)");
    expect(missedNote(TODAY, TODAY)).toBe("");
    expect(missedNote("2026-12-10", TODAY)).toContain("Thu, Dec 10 has passed");
  });

  it("tells when a finished round started and was completed", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    addRound(db, roleId, iv("Recruiter screen", "2026-12-02"));
    addRound(db, roleId, iv("Hiring manager", "2026-12-09"));
    const [, , skipped, byHand] = [null, null, ...addStepsByName(db, roleId, ["Take-home", "Coffee"]).map((s) => s.id)];
    skipStep(db, skipped!, null);
    markStepDone(db, byHand!);
    const steps = listProcess(db, roleId, TODAY);
    expect(steps.map((_, i) => roundHistory(steps, i, TODAY))).toEqual([
      "Completed Wed, Dec 2",
      "Started Wed, Dec 2 · Completed Wed, Dec 9",
      null,
      "Started Wed, Dec 9 · Completed, no date kept",
    ]);
  });
});
