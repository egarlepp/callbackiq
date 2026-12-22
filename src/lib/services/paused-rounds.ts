import { asc, eq } from "drizzle-orm";
import type { DbExecutor } from "../db/client";
import { hiringSteps, roles } from "../db/schema";

/*
 * Rounds on hold, across jobs. Whether a round is paused lives on its hiring
 * step, while the calendar, the agenda and the job lists read interviews, so
 * they all ask here. A module of its own because hiring-process.ts imports
 * jobs.ts.
 */

export interface PausedRound {
  stepId: string;
  roleId: string;
  name: string;
  /** Its interview, when it was booked before it was paused. */
  interviewRoundId: string | null;
}

/** Every paused round, in process order within a job. */
export function pausedRounds(db: DbExecutor): PausedRound[] {
  return db
    .select({ stepId: hiringSteps.id, roleId: hiringSteps.roleId, name: hiringSteps.name, interviewRoundId: hiringSteps.interviewRoundId })
    .from(hiringSteps)
    .where(eq(hiringSteps.status, "paused"))
    .orderBy(asc(hiringSteps.roleId), asc(hiringSteps.position), asc(hiringSteps.createdAt))
    .all();
}

/** The interviews on hold: still on the calendar, but neither coming up nor held. */
export function pausedInterviewIds(db: DbExecutor): Set<string> {
  return new Set(pausedRounds(db).flatMap((p) => (p.interviewRoundId ? [p.interviewRoundId] : [])));
}

/** Each open job's first round on hold, by job id, for lists that show a job's status. */
export function pausedByJob(db: DbExecutor): Map<string, PausedRound> {
  const closed = new Set(db.select({ id: roles.id }).from(roles).where(eq(roles.stage, "closed")).all().map((r) => r.id));
  const out = new Map<string, PausedRound>();
  for (const p of pausedRounds(db)) if (!closed.has(p.roleId) && !out.has(p.roleId)) out.set(p.roleId, p);
  return out;
}
