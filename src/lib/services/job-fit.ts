import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { interviewRounds, roles, sourceDocuments } from "../db/schema";
import { jobReadiness, type JobReadiness } from "../jobs/fit";
import { getRoleTargeting } from "./targeting";
import { pausedInterviewIds } from "./paused-rounds";

/*
 * Read model for the Jobs page: where each job's description stands (none,
 * added, analyzed) and, once analyzed, how ready you are for it.
 */

export type FitState = "none" | "added" | "analyzed";

export interface JobFitSummary {
  roleId: string;
  state: FitState;
  /** When the current job description was added. */
  addedAt: Date | null;
  analyzedAt: Date | null;
  readiness: JobReadiness | null;
}

export function jobFitSummaries(db: AppDatabase): Map<string, JobFitSummary> {
  const rows = db
    .select({ id: roles.id, docId: roles.jobDescriptionDocId, analyzedAt: roles.analyzedAt, competencies: roles.competencies })
    .from(roles)
    .all();
  const docIds = rows.flatMap((r) => (r.docId ? [r.docId] : []));
  const added = new Map(
    (docIds.length ? db.select({ id: sourceDocuments.id, createdAt: sourceDocuments.createdAt }).from(sourceDocuments).where(inArray(sourceDocuments.id, docIds)).all() : []).map(
      (d) => [d.id, d.createdAt],
    ),
  );
  const out = new Map<string, JobFitSummary>();
  for (const r of rows) {
    if (!r.docId) {
      out.set(r.id, { roleId: r.id, state: "none", addedAt: null, analyzedAt: null, readiness: null });
      continue;
    }
    const analyzed = r.analyzedAt !== null && r.competencies.length > 0;
    const readiness = analyzed ? jobReadiness(getRoleTargeting(db, r.id)?.coverage ?? []) : null;
    out.set(r.id, { roleId: r.id, state: analyzed ? "analyzed" : "added", addedAt: added.get(r.docId) ?? null, analyzedAt: r.analyzedAt, readiness });
  }
  return out;
}

export interface JobsPageMetrics {
  jobs: number;
  interviewsThisWeek: number;
  analyzed: number;
  /** Mean readiness over analyzed jobs, or null when none are. */
  averageReadiness: number | null;
  gaps: number;
}

/**
 * The number strip over the Job Pipeline table. "This week" is today and the next six days, as on Home.
 * With `roleIds`, only those jobs count (the open ones, when open and closed jobs are shown apart).
 */
export function jobsPageMetrics(
  db: AppDatabase,
  allFits: ReadonlyMap<string, JobFitSummary>,
  today: string,
  weekEnd: string,
  roleIds?: ReadonlySet<string>,
): JobsPageMetrics {
  const fits = roleIds ? [...allFits.values()].filter((f) => roleIds.has(f.roleId)) : [...allFits.values()];
  const analyzed = fits.filter((f) => f.readiness);
  const paused = pausedInterviewIds(db);
  const interviewsThisWeek = db
    .select({ id: interviewRounds.id, roleId: interviewRounds.roleId })
    .from(interviewRounds)
    .where(and(gte(interviewRounds.date, today), lte(interviewRounds.date, weekEnd)))
    .all()
    .filter((r) => !paused.has(r.id) && (!roleIds || roleIds.has(r.roleId))).length;
  return {
    jobs: fits.length,
    interviewsThisWeek,
    analyzed: analyzed.length,
    averageReadiness: analyzed.length ? Math.round(analyzed.reduce((s, f) => s + (f.readiness?.percent ?? 0), 0) / analyzed.length) : null,
    gaps: analyzed.reduce((s, f) => s + (f.readiness?.gaps.length ?? 0), 0),
  };
}

/** Whether a role exists, for checking a ?job= parameter. */
export function roleExists(db: AppDatabase, roleId: string): boolean {
  return !!db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId)).get();
}
