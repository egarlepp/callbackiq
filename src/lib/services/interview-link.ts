import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { companies, interviewers, interviewRounds, jobEvents, roles, roundInterviewers } from "../db/schema";
import { formatDate, ISO_TIME, isValidIsoDate, localIsoDate, localTime } from "../jobs/calendar";
import { STAGE_LABELS } from "../jobs/labels";
import { upsertInterviewer } from "./review";

/*
 * Filing an imported transcript, set of notes or recording under one
 * interview of a job: an interview the job already has, or a new one added
 * from the import form. The people named at import join that interview's
 * panel (and the company's people), the same as adding them on the job page.
 * Nobody is ever taken off a panel by an import.
 */

/** Someone on an interview's panel: their name and their part in the process. */
export interface PanelPerson {
  name: string;
  role: string | null;
}

export class InterviewLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InterviewLinkError";
  }
}

/** An interview added from the import form. */
export const newInterviewSchema = z.object({
  name: z.string().trim().min(1, "Name the new interview, such as Panel").max(80),
  date: z.string().refine(isValidIsoDate, "Pick the new interview's date"),
  time: z
    .string()
    .nullable()
    .default(null)
    .refine((v) => v === null || v === "" || ISO_TIME.test(v), "Use the time picker")
    .transform((v) => (v ? v : null)),
});
export type NewInterview = z.output<typeof newInterviewSchema>;

export const panelSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(120),
      role: z
        .string()
        .trim()
        .max(60)
        .nullable()
        .default(null)
        .transform((v) => (v ? v : null)),
    }),
  )
  .max(12, "Twelve interviewers at most");

/**
 * Adds people to an interview's panel: each becomes (or is matched to) one of
 * the company's people, a role given here is kept on the person, and anyone
 * already on the panel stays. Runs inside the caller's transaction.
 */
export function linkRoundPanel(tx: DbExecutor, roundId: string, companyId: string | null, people: readonly PanelPerson[]): void {
  const seen = new Set<string>();
  for (const { name, role } of people) {
    if (seen.has(name)) continue;
    seen.add(name);
    const interviewerId = upsertInterviewer(tx, name, companyId, null);
    // A role is about the person, so it is kept on the interviewer and shows on every round they are in.
    if (role) tx.update(interviewers).set({ interviewRole: role }).where(eq(interviewers.id, interviewerId)).run();
    tx.insert(roundInterviewers).values({ roundId, interviewerId }).onConflictDoNothing().run();
  }
}

/**
 * Moves a job that was only saved on to Applied once it gets an interview, with
 * the change on its calendar, so its prep and numbers show. Any other stage
 * stays as it is. Runs inside the caller's transaction.
 */
export function startSavedJob(tx: DbExecutor, roleId: string, now: Date = new Date()): void {
  const moved = tx
    .update(roles)
    .set({ stage: "applied" })
    .where(and(eq(roles.id, roleId), eq(roles.stage, "saved")))
    .run().changes;
  if (moved) tx.insert(jobEvents).values({ roleId, kind: "stage", title: `Stage: ${STAGE_LABELS.applied}`, date: localIsoDate(now), time: localTime(now) }).run();
}

/**
 * The interview an import is filed under, inside the caller's transaction:
 * the picked one (which must be one of the job's interviews), a new one added
 * to the job, or none. With an interview, the panel people are added to it.
 * Returns the interview and its date, so an import with no date of its own
 * takes the interview's.
 */
export function fileUnderInterview(
  tx: DbExecutor,
  job: { roleId: string | null; companyId: string | null },
  link: { roundId: string | null; newRound: NewInterview | null; panel: readonly PanelPerson[] },
): { roundId: string | null; date: string | null } {
  const existing = checkInterviewLink(tx, job.roleId, link);
  let roundId: string | null = null;
  let date: string | null = null;
  if (link.newRound && job.roleId) {
    roundId = tx
      .insert(interviewRounds)
      .values({ roleId: job.roleId, name: link.newRound.name, date: link.newRound.date, time: link.newRound.time })
      .returning({ id: interviewRounds.id })
      .get().id;
    date = link.newRound.date;
    startSavedJob(tx, job.roleId);
  } else if (existing) {
    roundId = existing.id;
    date = existing.date;
  }
  if (roundId) linkRoundPanel(tx, roundId, job.companyId, link.panel);
  return { roundId, date };
}

/**
 * Checks an import's interview choice before anything is stored: a picked
 * interview must be one of the job's, and a new one needs a job. Returns the
 * picked interview, if any. A recording is checked before it is transcribed,
 * so a stale choice fails at once rather than after minutes of work.
 */
export function checkInterviewLink(
  db: DbExecutor,
  roleId: string | null,
  link: { roundId: string | null; newRound: NewInterview | null },
): { id: string; date: string } | null {
  if (link.roundId && link.newRound) throw new InterviewLinkError("Pick an interview or add a new one, not both.");
  if (link.newRound && !roleId) throw new InterviewLinkError("Pick the job first, then add its interview.");
  if (!link.roundId) return null;
  const round = db
    .select({ roleId: interviewRounds.roleId, date: interviewRounds.date })
    .from(interviewRounds)
    .where(eq(interviewRounds.id, link.roundId))
    .get();
  if (!round || !roleId || round.roleId !== roleId) {
    throw new InterviewLinkError("That interview isn't one of this job's interviews. Pick it again.");
  }
  return { id: link.roundId, date: round.date };
}

/** Interviewer hints for extraction: the typed names, then the panel's, each once. */
export function interviewerHints(typed: readonly string[], panel: readonly PanelPerson[]): string[] {
  const out = new Map<string, string>();
  for (const name of [...typed, ...panel.map((p) => p.name)]) {
    const key = name.trim().toLowerCase();
    if (key && !out.has(key)) out.set(key, name.trim());
  }
  return [...out.values()].slice(0, 20);
}

// ── Reading the import form ─────────────────────────────────────────────────

const field = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * The interview fields of an import form, unvalidated: the picked interview
 * ("new" to add one), the new interview's details, and the interviewer rows
 * (or the older comma-separated "interviewers" box).
 */
export function interviewLinkFromForm(form: FormData): {
  roundId: string | null;
  newRound: { name: string; date: string; time: string | null } | null;
  panel: { name: string; role: string | null }[];
} {
  const pick = field(form, "roundId");
  const names = form.getAll("interviewerName").map((v) => (typeof v === "string" ? v.trim() : ""));
  const rolesTyped = form.getAll("interviewerRole").map((v) => (typeof v === "string" ? v.trim() : ""));
  const panel = names.length
    ? names.map((name, i) => ({ name, role: rolesTyped[i] || null })).filter((p) => p.name)
    : field(form, "interviewers")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name, role: null }));
  return {
    roundId: pick && pick !== "new" ? pick : null,
    newRound: pick === "new" ? { name: field(form, "newRoundName"), date: field(form, "newRoundDate"), time: field(form, "newRoundTime") || null } : null,
    panel,
  };
}

// ── Choices for the import form ─────────────────────────────────────────────

export interface ImportInterviewChoice {
  id: string;
  /** "Panel, Tue, Dec 15, 2026" */
  label: string;
  name: string;
  date: string;
  people: PanelPerson[];
}

export interface ImportPerson {
  name: string;
  role: string | null;
  title: string | null;
}

/**
 * Every job's interviews, newest first, each with its panel, and every
 * company's people, for the import form's Interview list and interviewer rows.
 */
export function importInterviewChoices(db: AppDatabase): {
  interviews: Record<string, ImportInterviewChoice[]>;
  people: Record<string, ImportPerson[]>;
  companyOfJob: Record<string, { companyId: string | null; company: string | null }>;
} {
  const rounds = db
    .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date, time: interviewRounds.time })
    .from(interviewRounds)
    .orderBy(desc(interviewRounds.date), desc(interviewRounds.time))
    .all();
  const panels = new Map<string, PanelPerson[]>();
  if (rounds.length) {
    const rows = db
      .select({ roundId: roundInterviewers.roundId, name: interviewers.name, role: interviewers.interviewRole })
      .from(roundInterviewers)
      .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
      .where(inArray(roundInterviewers.roundId, rounds.map((r) => r.id)))
      .orderBy(asc(interviewers.name))
      .all();
    for (const r of rows) panels.set(r.roundId, [...(panels.get(r.roundId) ?? []), { name: r.name, role: r.role }]);
  }
  const interviews: Record<string, ImportInterviewChoice[]> = {};
  for (const r of rounds) {
    (interviews[r.roleId] ??= []).push({
      id: r.id,
      label: `${r.name}, ${formatDate(r.date, true)}`,
      name: r.name,
      date: r.date,
      people: panels.get(r.id) ?? [],
    });
  }
  const people: Record<string, ImportPerson[]> = {};
  for (const p of db
    .select({ companyId: interviewers.companyId, name: interviewers.name, role: interviewers.interviewRole, title: interviewers.title })
    .from(interviewers)
    .orderBy(asc(interviewers.name))
    .all()) {
    if (p.companyId) (people[p.companyId] ??= []).push({ name: p.name, role: p.role, title: p.title });
  }
  const companyOfJob: Record<string, { companyId: string | null; company: string | null }> = {};
  for (const j of db
    .select({ roleId: roles.id, companyId: roles.companyId, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .all()) {
    companyOfJob[j.roleId] = { companyId: j.companyId, company: j.company };
  }
  return { interviews, people, companyOfJob };
}
