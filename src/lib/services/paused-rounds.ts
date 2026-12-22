import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import type { DbExecutor } from "../db/client";
import { hiringSteps, interviewRounds, roles } from "../db/schema";
import { localIsoDate, localTime } from "../jobs/calendar";

/*
 * What is on hold, across jobs: single rounds, and whole jobs. A round's pause
 * lives on its hiring step and a job's on the job, while the calendar, the
 * agenda and the job lists read interviews, so they all ask here. A module of
 * its own because hiring-process.ts imports jobs.ts.
 */

/** Why a job shows as paused, for lists and the toggle beside its stage. */
export interface JobHold {
  roleId: string;
  /** The first round on hold; null when the whole job is, which wins over its rounds. */
  round: { stepId: string; name: string } | null;
  /** When it was paused; null when that was not kept. */
  since: Date | null;
  /** The date of its soonest interview on hold, when it has one. */
  interviewDate: string | null;
}

/**
 * Whether pausing the whole job at `pausedAt` puts this interview on hold: it
 * had not started yet. What was held before the pause stays held.
 */
export function heldByJobPause(pausedAt: Date | null, interview: { date: string; time: string | null }): boolean {
  if (!pausedAt) return false;
  const day = localIsoDate(pausedAt);
  if (interview.date !== day) return interview.date > day;
  return interview.time === null || interview.time > localTime(pausedAt);
}

/** The interviews of whole jobs on hold, soonest first. */
function jobHeldInterviews(db: DbExecutor): { id: string; roleId: string; date: string }[] {
  return db
    .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, date: interviewRounds.date, time: interviewRounds.time, pausedAt: roles.pausedAt })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .where(and(isNotNull(roles.pausedAt), ne(roles.stage, "closed")))
    .orderBy(asc(interviewRounds.date))
    .all()
    .filter((r) => heldByJobPause(r.pausedAt, r));
}

/** The interviews on hold, by their round or their whole job: still on the calendar, but neither coming up nor held. */
export function pausedInterviewIds(db: DbExecutor): Set<string> {
  const rounds = db.select({ id: hiringSteps.interviewRoundId }).from(hiringSteps).where(eq(hiringSteps.status, "paused")).all();
  return new Set([...rounds.flatMap((r) => (r.id ? [r.id] : [])), ...jobHeldInterviews(db).map((i) => i.id)]);
}

/** Each open job that is on hold, or has a round that is, by job id. A job not in here is active. */
export function jobHolds(db: DbExecutor): Map<string, JobHold> {
  const out = new Map<string, JobHold>();
  const jobs = db.select({ id: roles.id, since: roles.pausedAt }).from(roles).where(and(isNotNull(roles.pausedAt), ne(roles.stage, "closed"))).all();
  for (const j of jobs) out.set(j.id, { roleId: j.id, round: null, since: j.since, interviewDate: null });
  for (const i of jobHeldInterviews(db)) {
    const hold = out.get(i.roleId);
    if (hold && !hold.interviewDate) hold.interviewDate = i.date;
  }
  const rounds = db
    .select({ stepId: hiringSteps.id, roleId: hiringSteps.roleId, name: hiringSteps.name, since: hiringSteps.pausedAt, interviewDate: interviewRounds.date })
    .from(hiringSteps)
    .innerJoin(roles, eq(hiringSteps.roleId, roles.id))
    .leftJoin(interviewRounds, eq(hiringSteps.interviewRoundId, interviewRounds.id))
    .where(and(eq(hiringSteps.status, "paused"), ne(roles.stage, "closed")))
    .orderBy(asc(hiringSteps.position), asc(hiringSteps.createdAt))
    .all();
  for (const { stepId, name, ...r } of rounds) if (!out.has(r.roleId)) out.set(r.roleId, { ...r, round: { stepId, name } });
  return out;
}
