import { desc, eq } from "drizzle-orm";
import type { AppDatabase, DbExecutor } from "../db/client";
import { interviewRounds, jobEvents, roles, sourceDocuments, type JobEventKind, type SOURCE_KINDS } from "../db/schema";
import { formatDate, localIsoDate, localTime } from "../jobs/calendar";
import { byWhen, type TimelineEntry, type TimelineKind } from "./jobs";

/*
 * A job's audit trail. Stage and outcome changes and meetings are written by
 * the jobs service as they happen; this module adds "activity" entries for
 * things done on the job (a prep step ticked, a transcript attached, a round
 * rescheduled), and reads the whole trail back for the Full audit page and
 * its CSV export.
 *
 * Entries name what happened, never the content: no debrief notes, answers,
 * pay or cover letter text goes into a title or detail.
 */

const MAX_TITLE = 200;
const MAX_DETAIL = 200;

const SOURCE_KIND_LABELS: Record<(typeof SOURCE_KINDS)[number], string> = {
  cv: "CV",
  linkedin: "LinkedIn",
  transcript: "Transcript",
  notes: "Notes",
  job_description: "Job description",
  answers: "Answers",
  web_profile: "GitHub or portfolio",
};

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** Adds one activity entry to a job's audit trail, dated now in local time. Unknown jobs are ignored. */
export function logJobActivity(db: DbExecutor, roleId: string, title: string, detail: string | null = null, now: Date = new Date()): void {
  const job = db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId)).get();
  if (!job) return;
  db.insert(jobEvents)
    .values({
      roleId,
      kind: "activity",
      title: clip(title.trim(), MAX_TITLE),
      detail: detail ? clip(detail.trim(), MAX_DETAIL) : null,
      date: localIsoDate(now),
      time: localTime(now),
    })
    .run();
}

/**
 * Adds an activity entry for one interview round, with the round's name and
 * date as the detail. Returns the job's id, or null when the round is gone.
 */
export function logRoundActivity(db: DbExecutor, roundId: string, title: string, now: Date = new Date()): string | null {
  const round = db
    .select({ roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date })
    .from(interviewRounds)
    .where(eq(interviewRounds.id, roundId))
    .get();
  if (!round) return null;
  logJobActivity(db, round.roleId, title, `${round.name} interview, ${formatDate(round.date, true)}`, now);
  return round.roleId;
}

/**
 * Adds an activity entry for a source document that is linked to a job, titled
 * by `describe(documentTitle)`. Sources with no job are ignored.
 */
export function logSourceActivity(db: DbExecutor, sourceDocId: string, describe: (title: string) => string, now: Date = new Date()): void {
  const doc = db
    .select({ roleId: sourceDocuments.roleId, title: sourceDocuments.title, kind: sourceDocuments.kind })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, sourceDocId))
    .get();
  if (!doc?.roleId) return;
  logJobActivity(db, doc.roleId, describe(doc.title), SOURCE_KIND_LABELS[doc.kind], now);
}

export const AUDIT_FILTERS = ["all", "interview", "meeting", "status", "activity"] as const;
export type AuditFilter = (typeof AUDIT_FILTERS)[number];

export const AUDIT_FILTER_LABELS: Record<AuditFilter, string> = {
  all: "Everything",
  interview: "Interviews",
  meeting: "Meetings",
  status: "Stage and outcome",
  activity: "Activity",
};

export const AUDIT_KIND_LABELS: Record<TimelineKind, string> = {
  interview: "Interview",
  deadline: "Offer deadline",
  meeting: "Meeting",
  stage: "Stage change",
  outcome: "Outcome",
  activity: "Activity",
};

export function parseAuditFilter(value: string | undefined | null): AuditFilter {
  return (AUDIT_FILTERS as readonly string[]).includes(value ?? "") ? (value as AuditFilter) : "all";
}

const kindsFor = (filter: AuditFilter): readonly JobEventKind[] | null => {
  switch (filter) {
    case "interview":
      return [];
    case "meeting":
      return ["meeting"];
    case "status":
      return ["stage", "outcome"];
    case "activity":
      return ["activity"];
    case "all":
      return null;
  }
};

export interface AuditEntry extends TimelineEntry {
  /** When the entry was written (ms since epoch); null for interviews, which are scheduled rather than recorded. */
  recordedAt: number | null;
}

/**
 * The whole audit trail for one job, newest first: every interview round on
 * its scheduled date, every meeting, stage and outcome change, and every
 * activity entry.
 */
export function jobAudit(db: AppDatabase, roleId: string, filter: AuditFilter = "all"): AuditEntry[] {
  const kinds = kindsFor(filter);
  const rounds: AuditEntry[] =
    filter === "all" || filter === "interview"
      ? db
          .select({ id: interviewRounds.id, date: interviewRounds.date, time: interviewRounds.time, title: interviewRounds.name })
          .from(interviewRounds)
          .where(eq(interviewRounds.roleId, roleId))
          .all()
          .map((r) => ({ ...r, kind: "interview" as const, detail: null, recordedAt: null }))
      : [];
  const events: AuditEntry[] =
    kinds === null || kinds.length > 0
      ? db
          .select({
            id: jobEvents.id,
            kind: jobEvents.kind,
            date: jobEvents.date,
            time: jobEvents.time,
            title: jobEvents.title,
            detail: jobEvents.detail,
            recordedAt: jobEvents.createdAt,
          })
          .from(jobEvents)
          .where(eq(jobEvents.roleId, roleId))
          .orderBy(desc(jobEvents.createdAt))
          .all()
          .filter((e) => kinds === null || kinds.includes(e.kind))
          .map((e) => ({ ...e, recordedAt: e.recordedAt.getTime() }))
      : [];
  return [...rounds, ...events].sort((a, b) => byWhen(b, a) || (b.recordedAt ?? 0) - (a.recordedAt ?? 0));
}

/** True when the job exists; the audit page 404s otherwise. */
export function jobExists(db: AppDatabase, roleId: string): boolean {
  return Boolean(db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId)).get());
}

const CSV_HEADER = ["Date", "Time", "Type", "What", "Detail"] as const;

/** Quotes a CSV cell, and defuses spreadsheet formulas (=, +, -, @ at the start). */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The audit trail as CSV, oldest first so it reads as a log. */
export function auditCsv(entries: readonly AuditEntry[]): string {
  const rows = [...entries].reverse().map((e) => [e.date, e.time ?? "", AUDIT_KIND_LABELS[e.kind], e.title, e.detail ?? ""]);
  return [CSV_HEADER, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
