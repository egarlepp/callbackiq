import { inArray } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { JOB_STAGES, jobEvents, type JobOutcome, type JobStage } from "../db/schema";
import { daysBetween, localIsoDate } from "../jobs/calendar";
import { STAGE_LABELS } from "../jobs/labels";
import { isSavedJob } from "../jobs/open-closed";
import { listJobs, type JobSummary } from "./jobs";

/*
 * The Home banner's pipeline strip: every job by hiring stage, how far jobs
 * get, which active job has gone quiet, and how many rounds a job reaches on
 * average. A saved job, not applied to yet, has its own column and counts in
 * none of the numbers. Read-only; built from roles, job_events and interview rounds.
 */

/** An active job with no recorded activity for this many days is called quiet. */
export const QUIET_AFTER_DAYS = 10;

export interface PipelineJob {
  id: string;
  company: string | null;
  title: string;
  look: JobSummary["look"];
}

export interface PipelineStage {
  stage: JobStage;
  jobs: PipelineJob[];
  /** Share of the jobs you applied for (0-100) that reached this stage or a later one; null for Saved, Applied and Closed. */
  reachedPct: number | null;
  /** Applied only: days the longest-waiting job has sat at Applied. */
  oldestWaitDays: number | null;
  /** Closed only: how the closed jobs ended, most common first. */
  outcomes: { outcome: JobOutcome; count: number }[];
}

export interface PipelineSummary {
  /** Jobs saved but not applied to yet; in no other number here. */
  saved: number;
  /** Every other job, open or closed. */
  total: number;
  active: number;
  /** Only stages with at least one job, in pipeline order. */
  stages: PipelineStage[];
  /** Median days between consecutive stage changes, across all jobs; null with fewer than one change. */
  medianDaysBetweenStages: number | null;
  /** The active job quiet the longest, when it has been quiet QUIET_AFTER_DAYS days or more. */
  quiet: (PipelineJob & { days: number }) | null;
  /** Average distinct rounds per job (same count as Your jobs and Profile), one decimal; null with no jobs. */
  avgRounds: number | null;
}

const LABEL_TO_STAGE = new Map<string, JobStage>(JOB_STAGES.map((s) => [`Stage: ${STAGE_LABELS[s]}`, s]));

const toJob = (j: JobSummary): PipelineJob => ({
  id: j.id,
  company: j.company,
  title: j.title,
  look: j.look,
});

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 ? hi : Math.round(((sorted[mid - 1] ?? hi) + hi) / 2);
}

export function pipelineSummary(db: AppDatabase, today: string): PipelineSummary {
  const all = listJobs(db, today);
  const jobs = all.filter((j) => !isSavedJob(j));
  const empty: PipelineSummary = {
    saved: 0,
    total: 0,
    active: 0,
    stages: [],
    medianDaysBetweenStages: null,
    quiet: null,
    avgRounds: null,
  };
  if (!all.length) return empty;

  const events = db
    .select({
      roleId: jobEvents.roleId,
      kind: jobEvents.kind,
      date: jobEvents.date,
      title: jobEvents.title,
    })
    .from(jobEvents)
    .where(
      inArray(
        jobEvents.roleId,
        jobs.map((j) => j.id),
      ),
    )
    .all();
  const byJob = new Map<string, typeof events>();
  for (const e of events) byJob.set(e.roleId, [...(byJob.get(e.roleId) ?? []), e]);

  // Furthest stage each job reached. A closed job counts the furthest stage it was at before closing.
  const furthest = new Map<string, number>();
  // Saved, then closed without applying: closed jobs, but not ones a stage was reached with.
  const neverApplied = new Set<string>();
  const stageGaps: number[] = [];
  const enteredStage = new Map<string, string>();
  for (const j of jobs) {
    const recorded = (byJob.get(j.id) ?? [])
      .flatMap((e) => {
        const stage = e.kind === "stage" ? LABEL_TO_STAGE.get(e.title) : undefined;
        return stage ? [{ stage, date: e.date }] : [];
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    const stagesSeen = new Set(recorded.map((c) => c.stage));
    if (j.stage === "closed" && stagesSeen.has("saved") && [...stagesSeen].every((s) => s === "saved" || s === "closed")) neverApplied.add(j.id);
    // Time spent saved is before the process started, so it is not a stage change.
    const changes = recorded.filter((c) => c.stage !== "saved");
    let best = j.stage === "closed" ? 0 : JOB_STAGES.indexOf(j.stage);
    for (const c of changes) {
      if (c.stage !== "closed") best = Math.max(best, JOB_STAGES.indexOf(c.stage));
    }
    furthest.set(j.id, best);
    changes.forEach((c, i) => {
      const prev = changes[i - 1];
      if (prev) stageGaps.push(daysBetween(prev.date, c.date));
    });
    const last = changes.at(-1);
    enteredStage.set(j.id, last && last.stage === j.stage ? last.date : localIsoDate(j.createdAt));
  }

  const applied = jobs.filter((j) => !neverApplied.has(j.id));
  const closedIndex = JOB_STAGES.indexOf("closed");
  const stages: PipelineStage[] = JOB_STAGES.map((stage, i) => {
    const here = all.filter((j) => j.stage === stage);
    const reached = stage === "saved" || stage === "applied" || stage === "closed" ? null : jobs.filter((j) => (furthest.get(j.id) ?? 0) >= i).length;
    const outcomes = new Map<JobOutcome, number>();
    if (stage === "closed") for (const j of here) if (j.outcome) outcomes.set(j.outcome, (outcomes.get(j.outcome) ?? 0) + 1);
    return {
      stage,
      jobs: here.map(toJob),
      reachedPct: reached === null || i >= closedIndex ? null : Math.round((reached / Math.max(1, applied.length)) * 100),
      oldestWaitDays:
        stage === "applied" && here.length ? Math.max(...here.map((j) => Math.max(0, daysBetween(enteredStage.get(j.id) ?? today, today)))) : null,
      outcomes: [...outcomes].map(([outcome, count]) => ({ outcome, count })).sort((a, b) => b.count - a.count),
    };
  }).filter((s) => s.jobs.length > 0);

  // Quiet: the newest of any job event, past round, or the job's creation, for jobs still open.
  let quiet: PipelineSummary["quiet"] = null;
  for (const j of jobs) {
    if (j.stage === "closed") continue;
    if (j.nextRound) continue; // An interview is booked, so it is not quiet.
    if (j.hold) continue; // You put it on hold, so silence is expected.
    const dates = [localIsoDate(j.createdAt), ...(byJob.get(j.id) ?? []).map((e) => e.date)];
    if (j.lastRound) dates.push(j.lastRound.date);
    const latest =
      dates
        .filter((d) => d <= today)
        .sort()
        .at(-1) ?? today;
    const days = daysBetween(latest, today);
    if (days >= QUIET_AFTER_DAYS && (!quiet || days > quiet.days)) quiet = { ...toJob(j), days };
  }

  return {
    saved: all.length - jobs.length,
    total: jobs.length,
    active: jobs.filter((j) => j.stage !== "closed").length,
    stages,
    medianDaysBetweenStages: median(stageGaps),
    quiet,
    avgRounds: applied.length ? Math.round((applied.reduce((sum, j) => sum + j.rounds, 0) / applied.length) * 10) / 10 : null,
  };
}
