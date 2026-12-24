import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { CALL_MINUTES } from "../jobs/call-length";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  attempts,
  companies,
  encryptedFiles,
  hiringSteps,
  interviewers,
  interviewRounds,
  JOB_FILE_KINDS,
  jobFilePeople,
  JOB_OUTCOMES,
  JOB_STAGES,
  jobEvents,
  jobFiles,
  offerAsks,
  offers,
  practiceSessions,
  questionSources,
  researchBriefs,
  roles,
  roundInterviewers,
  sourceDocuments,
  type JobEventKind,
  type JobFileKind,
  type JobOutcome,
  type JobStage,
  type RoundDebrief,
  type DebriefDraft,
  type PrepQuestionSuggestion,
  type ThankYouDraft,
  type WorkArrangement,
  WORK_ARRANGEMENTS,
} from "../db/schema";
import { ISO_TIME, isValidIsoDate, localIsoDate, localTime } from "../jobs/calendar";
import { OUTCOME_LABELS, STAGE_LABELS } from "../jobs/labels";
import { countRounds, type RoundCount } from "../jobs/round-count";
import { companyLook, companyLookSchema, type CompanyLook, type CompanyLookInput } from "../jobs/company-look";
import { similarCompanies } from "../companies/match";
import { fillJobQuestionRegions, jobRegionsSchema } from "../jobs/job-regions";
import { linkRoundPanel, startSavedJob } from "./interview-link";
import { MAX_IMPORT_BYTES, upsertCompany, upsertRole } from "./sources";
import { attachJobDescription } from "./targeting";
import { jobHolds, pausedInterviewIds, type JobHold } from "./paused-rounds";

/*
 * Job projects. A job project is a role at a company: the existing `roles`
 * row, so transcripts, tagged questions, targeting, research briefs, practice
 * and mock sessions already attached to a role all show up on its page. This
 * module adds what a job needs on top: interview rounds (the dates on the
 * calendar, and who is interviewing), pay, and files such as the cover letter.
 *
 * Pay and cover letters are sensitive. They are stored only in the encrypted
 * database and file store, never logged, and never sent to Claude. (An
 * offer is separate: see negotiation.ts for the one case where its terms are.)
 */

export type JobErrorCode = "JOB_NOT_FOUND" | "ROUND_NOT_FOUND" | "FILE_NOT_FOUND" | "WEB_LINK_NOT_FOUND" | "COMPANY_NOT_FOUND" | "LINK_NOT_IN_JOB";

const MESSAGES: Record<JobErrorCode, string> = {
  JOB_NOT_FOUND: "That job no longer exists.",
  ROUND_NOT_FOUND: "That interview no longer exists.",
  FILE_NOT_FOUND: "That file no longer exists.",
  WEB_LINK_NOT_FOUND: "That link no longer exists.",
  COMPANY_NOT_FOUND: "That company no longer exists. Choose another or add it again.",
  LINK_NOT_IN_JOB: "Pick a round from this job and a person from its company.",
};

export class JobError extends Error {
  readonly code: JobErrorCode;
  constructor(code: JobErrorCode) {
    super(MESSAGES[code]);
    this.name = "JobError";
    this.code = code;
  }
}

// ── Input ───────────────────────────────────────────────────────────────────

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

export const roundInputSchema = z.object({
  name: z.string().trim().min(1, "Name the interview, such as Recruiter screen").max(80),
  date: z.string().refine(isValidIsoDate, "Pick the interview date"),
  time: z
    .string()
    .nullable()
    .refine((v) => v === null || v === "" || ISO_TIME.test(v), "Use the time picker")
    .transform((v) => (v ? v : null)),
  /** How long the call is booked for, in minutes. Blank = not known. */
  durationMinutes: z.preprocess(
    (v) => (v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : Number(v)),
    z
      .number({ error: "Type the call length in minutes" })
      .int("Use whole minutes")
      .min(CALL_MINUTES.min, `A call is at least ${CALL_MINUTES.min} minutes`)
      .max(CALL_MINUTES.max, `A call is ${CALL_MINUTES.max / 60} hours at most`)
      .nullable(),
  )
    .optional()
    .transform((v): number | null => (typeof v === "number" ? v : null)),
  /** Names, or names with their part in the process ("Recruiter", "Hiring manager"…). */
  interviewers: z
    .array(
      z.union([
        z.string().trim().min(1).max(120).transform((name) => ({ name, role: null as string | null })),
        z.object({ name: z.string().trim().min(1).max(120), role: optionalText(60).default(null) }),
      ]),
    )
    .max(12, "Twelve interviewers at most"),
  notes: optionalText(4000),
});

/** The interviewer roles every job starts with; any role typed in is offered from then on. */
export const DEFAULT_INTERVIEWER_ROLES = ["Recruiter", "Hiring manager", "Cross-functional leader", "Peer", "Direct report"] as const;

/** Built-in roles first, then every other role used on any job, A to Z. */
export function interviewerRoleOptions(db: AppDatabase): string[] {
  const used = db
    .selectDistinct({ role: interviewers.interviewRole })
    .from(interviewers)
    .all()
    .map((r) => r.role?.trim())
    .filter((r): r is string => Boolean(r));
  const builtIn = new Set(DEFAULT_INTERVIEWER_ROLES.map((r) => r.toLowerCase()));
  const extra = [...new Map(used.filter((r) => !builtIn.has(r.toLowerCase())).map((r) => [r.toLowerCase(), r])).values()];
  return [...DEFAULT_INTERVIEWER_ROLES, ...extra.sort((a, b) => a.localeCompare(b))];
}

export interface Interviewee {
  name: string;
  role: string | null;
}
export type RoundInput = z.input<typeof roundInputSchema>;

/**
 * A web link typed by the user. "acme.com" becomes "https://acme.com"; only
 * http and https are kept, so a link can never run script when clicked.
 */
export const webLinkSchema = z
  .string()
  .trim()
  .max(500, "That link is too long")
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter a web address, such as https://acme.com" });
      return z.NEVER;
    }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".")) {
      ctx.addIssue({ code: "custom", message: "Enter a web address, such as https://acme.com" });
      return z.NEVER;
    }
    return url.toString();
  });

/** The descriptive fields of a job, all optional. */
export const jobDetailsSchema = z.object({
  workArrangement: z
    .enum(WORK_ARRANGEMENTS)
    .nullable()
    .default(null),
  companyUrl: webLinkSchema.default(null),
  roleUrl: webLinkSchema.default(null),
  about: optionalText(4000).default(null),
  whatsInItForMe: optionalText(4000).default(null),
  /** The job's regions; null leaves them as they are. */
  regions: jobRegionsSchema.nullable().default(null),
});
export type JobDetailsInput = z.input<typeof jobDetailsSchema>;

export const jobInputSchema = z
  .object({
    /** An existing company picked from the list. When set, `company` (a typed name) is ignored. */
    companyId: z.string().trim().nullable().default(null).transform((v) => (v ? v : null)),
    company: z.string().trim().max(120).default(""),
    role: z.string().trim().min(1, "Enter the role title").max(120),
    pay: optionalText(200).default(null),
    stage: z.enum(JOB_STAGES).default("applied"),
    /** Optional first interview. Jobs are normally created first and interviews added from the job page. */
    round: roundInputSchema.nullable().default(null),
    /** The company's icon and color; null leaves an existing company's look as it is. */
    companyLook: companyLookSchema.nullable().default(null),
  })
  .extend(jobDetailsSchema.shape)
  .refine((v) => v.companyId !== null || v.company.length > 0, { message: "Choose the company, or add a new one", path: ["company"] });
export type JobInput = z.input<typeof jobInputSchema>;

/** Most people one job file can be for. */
export const JOB_FILE_PEOPLE_MAX = 12;

export const jobFileInputSchema = z.object({
  kind: z.enum(JOB_FILE_KINDS),
  title: z.string().trim().min(1, "Give the file a title").max(200),
  /** Text read from the file or pasted; null when the file has no readable text. */
  text: z.string().trim().max(MAX_IMPORT_BYTES).nullable(),
  fileName: z.string().trim().max(255).nullable(),
  mimeType: z.string().trim().max(120).nullable(),
  /** Optional round of this job's hiring process the file is for. */
  hiringStepId: z.string().trim().min(1).max(64).nullable().default(null),
  /** Optional people at the job's company the file is about or from, such as a whole panel. */
  interviewerIds: z
    .array(z.string().trim().min(1).max(64))
    .max(JOB_FILE_PEOPLE_MAX, `Pick at most ${JOB_FILE_PEOPLE_MAX} people`)
    .default([])
    .transform((ids) => [...new Set(ids)]),
});
export type JobFileInput = z.input<typeof jobFileInputSchema>;

/** What a job file is aligned to: a round of this job and/or people at its company. */
export const jobFileLinksSchema = jobFileInputSchema.pick({ hiringStepId: true, interviewerIds: true });
export type JobFileLinks = z.input<typeof jobFileLinksSchema>;

/**
 * Checks that a round belongs to this job and every person to its company, so
 * a file can never point at another job's round or another company's people.
 */
function checkFileLinks(db: DbExecutor, roleId: string, links: { hiringStepId: string | null; interviewerIds: readonly string[] }): void {
  const { companyId } = roleCompany(db, roleId);
  if (links.hiringStepId) {
    const step = db.select({ roleId: hiringSteps.roleId }).from(hiringSteps).where(eq(hiringSteps.id, links.hiringStepId)).get();
    if (step?.roleId !== roleId) throw new JobError("LINK_NOT_IN_JOB");
  }
  if (links.interviewerIds.length) {
    const found = db.select({ companyId: interviewers.companyId }).from(interviewers).where(inArray(interviewers.id, [...links.interviewerIds])).all();
    if (!companyId || found.length !== links.interviewerIds.length || found.some((p) => p.companyId !== companyId)) throw new JobError("LINK_NOT_IN_JOB");
  }
}

/** Replaces the people a job file is for. */
function writeFilePeople(db: DbExecutor, jobFileId: string, interviewerIds: readonly string[]): void {
  db.delete(jobFilePeople).where(eq(jobFilePeople.jobFileId, jobFileId)).run();
  if (interviewerIds.length) db.insert(jobFilePeople).values(interviewerIds.map((interviewerId) => ({ jobFileId, interviewerId }))).run();
}

/** Re-aligns a job file to a round (null clears it) and a set of people (empty clears them). Returns the job's id. */
export function setJobFileLinks(db: AppDatabase, roleId: string, jobFileId: string, input: JobFileLinks): string {
  const links = jobFileLinksSchema.parse(input);
  return db.transaction((tx) => {
    const row = tx.select({ roleId: jobFiles.roleId }).from(jobFiles).where(eq(jobFiles.id, jobFileId)).get();
    if (!row || row.roleId !== roleId) throw new JobError("FILE_NOT_FOUND");
    checkFileLinks(tx, roleId, links);
    tx.update(jobFiles).set({ hiringStepId: links.hiringStepId }).where(eq(jobFiles.id, jobFileId)).run();
    writeFilePeople(tx, jobFileId, links.interviewerIds);
    return roleId;
  });
}

/** A document attached while creating a job: pasted text or an uploaded file. */
export interface JobUpload {
  text: string;
  fileName: string | null;
  original?: Buffer;
  mimeType?: string | null;
}

/** Splits "Ana Ruiz, Ben Ko" or one name per line into names. */
export function splitNames(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

// ── Writes ──────────────────────────────────────────────────────────────────

/** Inserts a round and links its interviewers, inside the caller's transaction; a job only saved so far moves on to Applied. Returns the round id. */
export function insertRound(tx: DbExecutor, roleId: string, companyId: string | null, round: z.output<typeof roundInputSchema>): string {
  const roundId = tx
    .insert(interviewRounds)
    .values({ roleId, name: round.name, date: round.date, time: round.time, durationMinutes: round.durationMinutes, notes: round.notes })
    .returning({ id: interviewRounds.id })
    .get().id;
  linkRoundPanel(tx, roundId, companyId, round.interviewers);
  startSavedJob(tx, roleId);
  return roundId;
}

function roleCompany(db: DbExecutor, roleId: string): { companyId: string | null } {
  const row = db.select({ companyId: roles.companyId }).from(roles).where(eq(roles.id, roleId)).get();
  if (!row) throw new JobError("JOB_NOT_FOUND");
  return row;
}

/**
 * The company a new job goes under: the one picked from the list, or the one
 * typed. A typed name that matches a company you have, ignoring case,
 * punctuation and suffixes such as "Inc.", reuses it instead of making a
 * second record.
 */
function jobCompany(tx: DbExecutor, pickedId: string | null, typed: string): string {
  if (pickedId) {
    const found = tx.select({ id: companies.id }).from(companies).where(eq(companies.id, pickedId)).get();
    if (!found) throw new JobError("COMPANY_NOT_FOUND");
    return found.id;
  }
  const all = tx.select({ id: companies.id, name: companies.name }).from(companies).all();
  const same = all.find((c) => c.name === typed) ?? similarCompanies(typed, all).find((m) => m.level === "same")?.item;
  if (same) return same.id;
  const id = upsertCompany(tx, typed);
  if (!id) throw new JobError("COMPANY_NOT_FOUND");
  return id;
}

/**
 * Creates a job project. If the same role at the same company already exists
 * (from an import or a job description), that job is reused and the details
 * given here fill it in, so nothing is split. Details left blank never wipe
 * what the existing job already has. Returns the role id.
 */
export async function createJob(
  ctx: UnlockedContext,
  input: JobInput,
  docs: { jobDescription?: JobUpload | null; coverLetter?: JobUpload | null } = {},
): Promise<string> {
  const data = jobInputSchema.parse(input);
  const { db } = ctx.database;
  const roleId = db.transaction((tx) => {
    const companyId = jobCompany(tx, data.companyId, data.company);
    if (data.companyLook) tx.update(companies).set(data.companyLook).where(eq(companies.id, companyId)).run();
    if (data.companyUrl) {
      // The first link given for a company becomes its website; a website set on the company page is kept.
      tx.update(companies).set({ website: data.companyUrl }).where(and(eq(companies.id, companyId), isNull(companies.website))).run();
    }
    const existed = tx
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.companyId, companyId ?? ""), eq(roles.title, data.role)))
      .get();
    const id = upsertRole(tx, companyId, data.role);
    if (!id) throw new JobError("JOB_NOT_FOUND");
    const details = Object.fromEntries(
      (["pay", "workArrangement", "companyUrl", "roleUrl", "about", "whatsInItForMe", "regions"] as const)
        .filter((k) => data[k] !== null && !(k === "regions" && data.regions?.length === 0))
        .map((k) => [k, data[k]]),
    );
    // An existing job keeps the stage it has reached; a new one starts at the chosen stage.
    if (!existed) recordJobEvent(tx, id, "stage", `Stage: ${STAGE_LABELS[data.stage]}`, localIsoDate(new Date()), localTime(new Date()));
    const changes = { ...(existed ? {} : { stage: data.stage }), ...details };
    if (Object.keys(changes).length) tx.update(roles).set(changes).where(eq(roles.id, id)).run();
    if (data.round) insertRound(tx, id, companyId, data.round);
    // An existing job may already have questions: they follow its regions.
    if (data.regions?.length) fillJobQuestionRegions(tx, id);
    return id;
  });
  if (docs.jobDescription) {
    const jd = docs.jobDescription;
    await attachJobDescription(ctx, roleId, { text: jd.text, fileName: jd.fileName }, jd.original);
  }
  if (docs.coverLetter) {
    const cl = docs.coverLetter;
    await addJobFile(
      ctx,
      roleId,
      { kind: "cover_letter", title: "Cover letter", text: cl.text || null, fileName: cl.fileName, mimeType: cl.mimeType ?? null },
      cl.original,
    );
  }
  return roleId;
}

export const jobStatusSchema = z
  .object({ stage: z.enum(JOB_STAGES), outcome: z.enum(JOB_OUTCOMES).nullable() })
  .refine((v) => v.outcome === null || v.stage === "offer" || v.stage === "closed", {
    message: "An outcome is set at the offer or closed stage",
    path: ["outcome"],
  });

function recordJobEvent(tx: DbExecutor, roleId: string, kind: JobEventKind, title: string, date: string, time: string | null = null): void {
  tx.insert(jobEvents).values({ roleId, kind, title, date, time }).run();
}

/** Sets the stage and outcome, and puts each change on the job's calendar for `today`. */
export function updateJobStatus(
  db: AppDatabase,
  roleId: string,
  input: { stage: JobStage; outcome: JobOutcome | null },
  today: string = localIsoDate(new Date()),
  time: string | null = localTime(new Date()),
): void {
  const { stage, outcome } = jobStatusSchema.parse(input);
  db.transaction((tx) => {
    const before = tx.select({ stage: roles.stage, outcome: roles.outcome }).from(roles).where(eq(roles.id, roleId)).get();
    if (!before) throw new JobError("JOB_NOT_FOUND");
    tx.update(roles).set({ stage, outcome, ...(stage === "closed" ? { pausedAt: null } : {}) }).where(eq(roles.id, roleId)).run();
    if (before.stage !== stage) recordJobEvent(tx, roleId, "stage", `Stage: ${STAGE_LABELS[stage]}`, today, time);
    if (before.outcome !== outcome && outcome) recordJobEvent(tx, roleId, "outcome", `Outcome: ${OUTCOME_LABELS[outcome]}`, today, time);
  });
}

/** Puts the whole job on hold from `now`, or takes it off. Its rounds keep their own status. */
export function setJobPaused(db: AppDatabase, roleId: string, paused: boolean, now: Date = new Date()): void {
  const job = db.select({ stage: roles.stage, pausedAt: roles.pausedAt }).from(roles).where(eq(roles.id, roleId)).get();
  if (!job) throw new JobError("JOB_NOT_FOUND");
  // A closed job is never on hold, and pausing twice keeps the first date.
  if (paused && (job.pausedAt || job.stage === "closed")) return;
  db.update(roles).set({ pausedAt: paused ? now : null }).where(eq(roles.id, roleId)).run();
}

export const meetingInputSchema = z.object({
  title: z.string().trim().min(1, "Name the meeting, such as Coffee chat").max(120),
  date: z.string().refine(isValidIsoDate, "Pick the date"),
  time: z
    .string()
    .nullable()
    .refine((v) => v === null || v === "" || ISO_TIME.test(v), "Use the time picker")
    .transform((v) => (v ? v : null)),
});

/** Adds a meeting that is not an interview (a coffee chat, an offer call) to the job's calendar. */
export function addJobMeeting(db: AppDatabase, roleId: string, input: z.input<typeof meetingInputSchema>): void {
  const data = meetingInputSchema.parse(input);
  roleCompany(db, roleId);
  recordJobEvent(db, roleId, "meeting", data.title, data.date, data.time);
}

/**
 * Removes a meeting from a job's calendar and notes the removal in the audit
 * trail. Only meetings can be removed: stage, outcome and activity entries are
 * the audit trail itself. Returns the job's id.
 */
export function deleteJobEvent(db: AppDatabase, eventId: string, now: Date = new Date()): string {
  return db.transaction((tx) => {
    const row = tx.select({ roleId: jobEvents.roleId, kind: jobEvents.kind, title: jobEvents.title, date: jobEvents.date }).from(jobEvents).where(eq(jobEvents.id, eventId)).get();
    if (!row || row.kind !== "meeting") throw new JobError("JOB_NOT_FOUND");
    tx.delete(jobEvents).where(eq(jobEvents.id, eventId)).run();
    tx.insert(jobEvents)
      .values({ roleId: row.roleId, kind: "activity", title: `Removed meeting: ${row.title}`, detail: `Was on ${row.date}`, date: localIsoDate(now), time: localTime(now) })
      .run();
    return row.roleId;
  });
}

export type TimelineKind = "interview" | "deadline" | JobEventKind;

export interface TimelineEntry {
  /** The round id for interviews, the offer id for its deadline, the event id otherwise. */
  id: string;
  kind: TimelineKind;
  date: string;
  time: string | null;
  title: string;
  /** Context for an activity, such as the round it belongs to. */
  detail: string | null;
}

/** When a job's offer has to be answered: the date they gave, or the later one they agreed to. Null once it is answered. */
function offerDeadline(db: AppDatabase, roleId: string): { id: string; date: string; time: string | null } | null {
  const offer = db
    .select({ id: offers.id, answerBy: offers.answerBy, answerTime: offers.answerTime })
    .from(offers)
    .innerJoin(roles, eq(offers.roleId, roles.id))
    .where(and(eq(offers.roleId, roleId), isNull(roles.outcome), ne(roles.stage, "closed")))
    .get();
  if (!offer) return null;
  const moved = db
    .select({ value: offerAsks.value })
    .from(offerAsks)
    .where(and(eq(offerAsks.offerId, offer.id), eq(offerAsks.term, "answerBy"), eq(offerAsks.status, "agreed")))
    .orderBy(asc(offerAsks.createdAt))
    .all()
    .pop();
  if (moved) return { id: offer.id, date: moved.value, time: null };
  return offer.answerBy ? { id: offer.id, date: offer.answerBy, time: offer.answerTime } : null;
}

/** Everything dated on one job between two dates (inclusive): interviews, meetings, stage and outcome changes, and the day its offer has to be answered. */
export function jobTimeline(db: AppDatabase, roleId: string, from: string, to: string): TimelineEntry[] {
  const rounds = db
    .select({ id: interviewRounds.id, date: interviewRounds.date, time: interviewRounds.time, title: interviewRounds.name })
    .from(interviewRounds)
    .where(and(eq(interviewRounds.roleId, roleId), gte(interviewRounds.date, from), lte(interviewRounds.date, to)))
    .all()
    .map((r) => ({ ...r, kind: "interview" as const, detail: null }));
  const events = db
    .select({
      id: jobEvents.id,
      kind: jobEvents.kind,
      date: jobEvents.date,
      time: jobEvents.time,
      title: jobEvents.title,
      detail: jobEvents.detail,
      createdAt: jobEvents.createdAt,
    })
    .from(jobEvents)
    .where(and(eq(jobEvents.roleId, roleId), gte(jobEvents.date, from), lte(jobEvents.date, to)))
    .orderBy(asc(jobEvents.createdAt))
    .all()
    .map(({ createdAt: _c, ...e }) => e);
  const deadline = offerDeadline(db, roleId);
  const due: TimelineEntry[] =
    deadline && deadline.date >= from && deadline.date <= to ? [{ ...deadline, kind: "deadline", title: "Answer the offer", detail: null }] : [];
  return [...rounds, ...events, ...due].sort(byWhen);
}

export function updateJobPay(db: AppDatabase, roleId: string, pay: string | null): void {
  const value = optionalText(200).parse(pay);
  const res = db.update(roles).set({ pay: value }).where(eq(roles.id, roleId)).run();
  if (res.changes === 0) throw new JobError("JOB_NOT_FOUND");
}

/**
 * Replaces a job's descriptive fields: work arrangement, regions, links,
 * about, and what is in it for you. Regions left null are kept. Questions
 * asked for the job that have no region take the job's.
 */
export function updateJobDetails(db: DbExecutor, roleId: string, input: JobDetailsInput): void {
  const { regions, ...rest } = jobDetailsSchema.parse(input);
  const res = db
    .update(roles)
    .set({ ...rest, ...(regions ? { regions } : {}) })
    .where(eq(roles.id, roleId))
    .run();
  if (res.changes === 0) throw new JobError("JOB_NOT_FOUND");
  if (regions?.length) fillJobQuestionRegions(db, roleId);
}

/** Changes or clears (null or blank) the job posting or company website address, leaving the job's other details alone. */
export function setJobAddress(db: DbExecutor, roleId: string, which: "roleUrl" | "companyUrl", url: string | null): void {
  const value = webLinkSchema.parse(url);
  const res = db.update(roles).set(which === "roleUrl" ? { roleUrl: value } : { companyUrl: value }).where(eq(roles.id, roleId)).run();
  if (res.changes === 0) throw new JobError("JOB_NOT_FOUND");
}

/** Sets a company's icon and color; null for either goes back to automatic. */
export function setCompanyLook(db: DbExecutor, companyId: string, input: CompanyLookInput): void {
  const look = companyLookSchema.parse(input);
  const res = db.update(companies).set(look).where(eq(companies.id, companyId)).run();
  if (res.changes === 0) throw new JobError("JOB_NOT_FOUND");
}

/** A job as a choice in a picker. */
export interface JobOption {
  roleId: string;
  companyId: string | null;
  /** "Director of SE at Acme", or the title alone when there is no company. */
  label: string;
}

export const jobLabel = (title: string, company: string | null) => (company ? `${title} at ${company}` : title);

/** Every job for a picker, by company then title. */
export function jobOptions(db: AppDatabase): JobOption[] {
  return db
    .select({ roleId: roles.id, companyId: roles.companyId, title: roles.title, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .all()
    .sort((a, b) => (a.company ?? "\uffff").localeCompare(b.company ?? "\uffff") || a.title.localeCompare(b.title))
    .map((r) => ({ roleId: r.roleId, companyId: r.companyId, label: jobLabel(r.title, r.company) }));
}

/** The job and its company, for linking content to a picked job. Throws when the job is gone. */
export function jobRef(db: DbExecutor, roleId: string): { roleId: string; companyId: string | null } {
  return { roleId, companyId: roleCompany(db, roleId).companyId };
}

export function addRound(db: AppDatabase, roleId: string, input: RoundInput): string {
  const round = roundInputSchema.parse(input);
  return db.transaction((tx) => insertRound(tx, roleId, roleCompany(tx, roleId).companyId, round));
}

/** Replaces a round's details and interviewers, such as after a reschedule. */
export function updateRound(db: AppDatabase, roundId: string, input: RoundInput): void {
  const round = roundInputSchema.parse(input);
  db.transaction((tx) => {
    const row = tx.select({ roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
    if (!row) throw new JobError("ROUND_NOT_FOUND");
    tx.update(interviewRounds)
      .set({ name: round.name, date: round.date, time: round.time, durationMinutes: round.durationMinutes, notes: round.notes })
      .where(eq(interviewRounds.id, roundId))
      .run();
    tx.delete(roundInterviewers).where(eq(roundInterviewers.roundId, roundId)).run();
    linkRoundPanel(tx, roundId, roleCompany(tx, row.roleId).companyId, round.interviewers);
  });
}

/** Deletes a round. Interviewers stay, since questions may be tagged with them. Returns the job's id. */
export function deleteRound(db: AppDatabase, roundId: string): string {
  const row = db.select({ roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!row) throw new JobError("ROUND_NOT_FOUND");
  db.delete(interviewRounds).where(eq(interviewRounds.id, roundId)).run();
  return row.roleId;
}

/** Encrypts a file (or pasted text) into the vault and files it with the job. */
export async function addJobFile(ctx: UnlockedContext, roleId: string, input: JobFileInput, original?: Buffer): Promise<string> {
  const data = jobFileInputSchema.parse(input);
  checkFileLinks(ctx.database.db, roleId, data);
  const body = original ?? (data.text ? Buffer.from(data.text, "utf8") : null);
  if (!body || body.length === 0) throw new z.ZodError([{ code: "custom", path: ["text"], message: "Upload a file or paste the text" }]);
  const stored = await ctx.files.put(body);
  try {
    return ctx.database.db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: data.fileName ?? `${data.title}.txt`,
          mimeType: original ? (data.mimeType ?? "application/octet-stream") : "text/plain",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      const jobFileId = tx
        .insert(jobFiles)
        .values({ roleId, kind: data.kind, title: data.title, fileId: stored.id, text: data.text, hiringStepId: data.hiringStepId })
        .returning({ id: jobFiles.id })
        .get().id;
      writeFilePeople(tx, jobFileId, data.interviewerIds);
      return jobFileId;
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}

/**
 * Replaces a job file with a newer version. Its title, kind, round and people
 * stay (a title taken from the old file's name follows the new one), and the
 * old encrypted copy is deleted.
 */
export async function replaceJobFile(ctx: UnlockedContext, roleId: string, jobFileId: string, upload: JobUpload): Promise<string> {
  const { db } = ctx.database;
  const row = db
    .select({ file: jobFiles, oldName: encryptedFiles.originalName })
    .from(jobFiles)
    .leftJoin(encryptedFiles, eq(jobFiles.fileId, encryptedFiles.id))
    .where(eq(jobFiles.id, jobFileId))
    .get();
  if (!row || row.file.roleId !== roleId) throw new JobError("FILE_NOT_FOUND");
  const { file, oldName } = row;
  if (file.kind === "cover_letter" && !upload.text.trim()) {
    throw new z.ZodError([{ code: "custom", path: ["file"], message: "A cover letter needs readable text. Upload a .txt, .md, .docx or .pdf file, or paste it." }]);
  }
  const data = jobFileInputSchema.parse({
    kind: file.kind,
    title: upload.fileName && file.title === oldName ? upload.fileName : file.title,
    text: upload.text || null,
    fileName: upload.fileName,
    mimeType: upload.mimeType ?? null,
  });
  const body = upload.original ?? (data.text ? Buffer.from(data.text, "utf8") : null);
  if (!body || body.length === 0) throw new z.ZodError([{ code: "custom", path: ["text"], message: "Upload a file or paste the text" }]);
  const stored = await ctx.files.put(body);
  try {
    db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: data.fileName ?? `${data.title}.txt`,
          mimeType: upload.original ? (data.mimeType ?? "application/octet-stream") : "text/plain",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      const { changes } = tx.update(jobFiles).set({ title: data.title, fileId: stored.id, text: data.text }).where(eq(jobFiles.id, jobFileId)).run();
      if (!changes) throw new JobError("FILE_NOT_FOUND");
      if (file.fileId) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, file.fileId)).run();
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
  if (file.fileId) await ctx.files.remove(file.fileId).catch(() => undefined);
  return data.title;
}

/** Deletes a job file and its encrypted copy. Returns the job's id. */
export async function deleteJobFile(ctx: UnlockedContext, jobFileId: string): Promise<string> {
  const { db } = ctx.database;
  const row = db.select({ roleId: jobFiles.roleId, fileId: jobFiles.fileId }).from(jobFiles).where(eq(jobFiles.id, jobFileId)).get();
  if (!row) throw new JobError("FILE_NOT_FOUND");
  db.transaction((tx) => {
    tx.delete(jobFiles).where(eq(jobFiles.id, jobFileId)).run();
    if (row.fileId) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, row.fileId)).run();
  });
  if (row.fileId) await ctx.files.remove(row.fileId);
  return row.roleId;
}

/**
 * The encrypted file id behind a download, only if it belongs to this job:
 * one of its files, its job description, or the CV sent for it. Anything
 * else is refused.
 */
export function jobDownload(db: AppDatabase, roleId: string, fileId: string): { fileId: string; name: string; mimeType: string } | null {
  const owned =
    db.select({ id: jobFiles.id }).from(jobFiles).where(and(eq(jobFiles.roleId, roleId), eq(jobFiles.fileId, fileId))).get() ??
    db
      .select({ id: sourceDocuments.id })
      .from(roles)
      .innerJoin(sourceDocuments, eq(roles.jobDescriptionDocId, sourceDocuments.id))
      .where(and(eq(roles.id, roleId), eq(sourceDocuments.fileId, fileId)))
      .get() ??
    db
      .select({ id: sourceDocuments.id })
      .from(roles)
      .innerJoin(sourceDocuments, eq(roles.cvDocId, sourceDocuments.id))
      .where(and(eq(roles.id, roleId), eq(sourceDocuments.fileId, fileId)))
      .get();
  if (!owned) return null;
  const file = db.select().from(encryptedFiles).where(eq(encryptedFiles.id, fileId)).get();
  return file ? { fileId: file.id, name: file.originalName, mimeType: file.mimeType } : null;
}

/** The text read from one of the job's files or from the CV sent for it, or null when there is none. */
export function jobFileText(db: AppDatabase, roleId: string, fileId: string): string | null {
  const file = db.select({ text: jobFiles.text }).from(jobFiles).where(and(eq(jobFiles.roleId, roleId), eq(jobFiles.fileId, fileId))).get();
  if (file) return file.text;
  return (
    db
      .select({ text: sourceDocuments.parsedText })
      .from(roles)
      .innerJoin(sourceDocuments, eq(roles.cvDocId, sourceDocuments.id))
      .where(and(eq(roles.id, roleId), eq(sourceDocuments.fileId, fileId)))
      .get()?.text ?? null
  );
}

/**
 * The words of a transcript or notes imported for this job, or null when the
 * import is another job's or has no text. A transcript whose speakers are
 * named comes as Markdown, one paragraph per turn with the name in bold.
 */
export function jobImportText(db: AppDatabase, roleId: string, docId: string): string | null {
  const doc = db
    .select({ text: sourceDocuments.parsedText, speakers: sourceDocuments.speakers })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.id, docId), eq(sourceDocuments.roleId, roleId), inArray(sourceDocuments.kind, ["transcript", "notes"])))
    .get();
  if (!doc) return null;
  if (!doc.speakers?.parts.length) return doc.text;
  const names = new Map(doc.speakers.speakers.map((s) => [s.id, s.name]));
  return doc.speakers.parts.map((p) => `**${(names.get(p.speaker) ?? "Speaker").replace(/\*/g, "")}:** ${p.text}`).join("\n\n");
}

// ── Read models ─────────────────────────────────────────────────────────────

export interface RoundView {
  id: string;
  roleId: string;
  name: string;
  date: string;
  time: string | null;
  /** How long the call is booked for, in minutes; null when not known. */
  durationMinutes: number | null;
  notes: string | null;
  interviewers: string[];
  /** The same people with their part in the process, when known, and their record for linking. */
  people: RoundPerson[];
  debrief: RoundDebrief | null;
  debriefedAt: Date | null;
  thankYou: ThankYouDraft[] | null;
  thankYouAt: Date | null;
  /** Questions Claude expects next, waiting for the user to pick them. */
  prepQuestions: PrepQuestionSuggestion[] | null;
  /** An AI synopsis of the transcript, waiting in the debrief form to be checked and saved. */
  debriefDraft: DebriefDraft | null;
}

/** Someone on an interview's panel. */
export interface RoundPerson extends Interviewee {
  id: string;
  companyId: string | null;
}

function interviewersByRound(db: AppDatabase, roundIds: string[]): Map<string, RoundPerson[]> {
  const out = new Map<string, RoundPerson[]>();
  if (!roundIds.length) return out;
  for (const r of db
    .select({ roundId: roundInterviewers.roundId, id: interviewers.id, companyId: interviewers.companyId, name: interviewers.name, role: interviewers.interviewRole })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(inArray(roundInterviewers.roundId, roundIds))
    .orderBy(asc(interviewers.name))
    .all()) {
    out.set(r.roundId, [...(out.get(r.roundId) ?? []), { id: r.id, companyId: r.companyId, name: r.name, role: r.role }]);
  }
  return out;
}

/** The people each job file is for, by name. */
function peopleByFile(db: AppDatabase, fileIds: string[]): Map<string, { id: string; name: string }[]> {
  const out = new Map<string, { id: string; name: string }[]>();
  if (!fileIds.length) return out;
  for (const r of db
    .select({ fileId: jobFilePeople.jobFileId, id: interviewers.id, name: interviewers.name })
    .from(jobFilePeople)
    .innerJoin(interviewers, eq(jobFilePeople.interviewerId, interviewers.id))
    .where(inArray(jobFilePeople.jobFileId, fileIds))
    .orderBy(asc(interviewers.name))
    .all()) {
    out.set(r.fileId, [...(out.get(r.fileId) ?? []), { id: r.id, name: r.name }]);
  }
  return out;
}

export const byWhen = (a: { date: string; time: string | null }, b: { date: string; time: string | null }) =>
  a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "");

export interface CalendarEvent extends RoundView {
  title: string;
  company: string | null;
  /** The company's icon and color. */
  look: CompanyLook;
  /** Its round is on hold: shown, but not counted as coming up or held. */
  paused: boolean;
}

/** Interview rounds between two dates (inclusive), soonest first. */
export function calendarEvents(db: AppDatabase, from: string, to: string): CalendarEvent[] {
  const rows = db
    .select({ round: interviewRounds, title: roles.title, company: companies.name, icon: companies.icon, color: companies.color })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(and(gte(interviewRounds.date, from), lte(interviewRounds.date, to)))
    .all();
  const names = interviewersByRound(db, rows.map((r) => r.round.id));
  const paused = pausedInterviewIds(db);
  return rows
    .map(({ round, title, company, icon, color }) => ({
      id: round.id,
      roleId: round.roleId,
      name: round.name,
      date: round.date,
      time: round.time,
      durationMinutes: round.durationMinutes,
      notes: round.notes,
      interviewers: (names.get(round.id) ?? []).map((p) => p.name),
      people: names.get(round.id) ?? [],
      debrief: round.debrief,
      debriefedAt: round.debriefedAt,
      thankYou: round.thankYou,
      thankYouAt: round.thankYouAt,
      prepQuestions: round.prepQuestions,
      debriefDraft: round.debriefDraft,
      title,
      company,
      look: companyLook(company ?? title, icon, color),
      paused: paused.has(round.id),
    }))
    .sort(byWhen);
}

/** The next interviews from `today` on, soonest first, paused ones left out. */
export function upcomingInterviews(db: AppDatabase, today: string, limit = 3): CalendarEvent[] {
  return calendarEvents(db, today, "9999-12-31")
    .filter((e) => !e.paused)
    .slice(0, limit);
}

export interface JobSummary {
  id: string;
  title: string;
  companyId: string | null;
  company: string | null;
  look: CompanyLook;
  pay: string | null;
  stage: JobStage;
  outcome: JobOutcome | null;
  workArrangement: WorkArrangement | null;
  /** Regions the job covers, such as "EMEA" or "NAM East". */
  regions: string[];
  /** Distinct rounds: interviews booked plus rounds known only from transcripts. */
  rounds: number;
  roundCount: RoundCount;
  nextRound: { id: string; name: string; date: string; time: string | null } | null;
  lastRound: { id: string; name: string; date: string } | null;
  /** Set while the job, or one of its rounds, is on hold; null when active or closed. */
  hold: JobHold | null;
  hasJobDescription: boolean;
  hasCoverLetter: boolean;
  createdAt: Date;
}

/**
 * Every job, as a history: jobs with an interview coming up first (soonest
 * first), then past interviews (most recent first), then jobs with no
 * interview dates, newest first.
 */
export function listJobs(db: AppDatabase, today: string): JobSummary[] {
  const rows = db
    .select({
      id: roles.id,
      title: roles.title,
      companyId: roles.companyId,
      company: companies.name,
      icon: companies.icon,
      color: companies.color,
      pay: roles.pay,
      stage: roles.stage,
      outcome: roles.outcome,
      workArrangement: roles.workArrangement,
      regions: roles.regions,
      jd: roles.jobDescriptionDocId,
      createdAt: roles.createdAt,
    })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .all();
  const rounds = db.select().from(interviewRounds).all().sort(byWhen);
  const heldIds = pausedInterviewIds(db);
  const onHold = jobHolds(db);
  const transcripts = db
    .select({ roleId: sourceDocuments.roleId, roundId: sourceDocuments.roundId, interviewDate: sourceDocuments.interviewDate, status: sourceDocuments.status })
    .from(sourceDocuments)
    .where(and(isNotNull(sourceDocuments.roleId), inArray(sourceDocuments.kind, ["transcript", "notes"])))
    .all();
  const letters = new Set(
    db.select({ roleId: jobFiles.roleId }).from(jobFiles).where(eq(jobFiles.kind, "cover_letter")).all().map((f) => f.roleId),
  );
  const jobs = rows.map((r): JobSummary => {
    const mine = rounds.filter((x) => x.roleId === r.id);
    const live = mine.filter((x) => !heldIds.has(x.id));
    const next = live.find((x) => x.date >= today) ?? null;
    const past = live.filter((x) => x.date < today);
    const last = past[past.length - 1] ?? null;
    const roundCount = countRounds(mine, transcripts.filter((t) => t.roleId === r.id));
    return {
      id: r.id,
      title: r.title,
      companyId: r.companyId,
      company: r.company,
      look: companyLook(r.company ?? r.title, r.icon, r.color),
      pay: r.pay,
      stage: r.stage,
      outcome: r.outcome,
      workArrangement: r.workArrangement,
      regions: r.regions,
      rounds: roundCount.total,
      roundCount,
      nextRound: next ? { id: next.id, name: next.name, date: next.date, time: next.time } : null,
      lastRound: last ? { id: last.id, name: last.name, date: last.date } : null,
      hold: onHold.get(r.id) ?? null,
      hasJobDescription: r.jd !== null,
      hasCoverLetter: letters.has(r.id),
      createdAt: r.createdAt,
    };
  });
  const rank = (j: JobSummary) => (j.nextRound ? 0 : j.lastRound ? 1 : 2);
  return jobs.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    if (a.nextRound && b.nextRound) return byWhen(a.nextRound, b.nextRound);
    if (a.lastRound && b.lastRound) return b.lastRound.date.localeCompare(a.lastRound.date);
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
}

export interface JobFileView {
  id: string;
  kind: JobFileKind;
  title: string;
  fileId: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  text: string | null;
  /** The round of the hiring process it is aligned to. */
  step: { id: string; name: string } | null;
  /** The person at the company it is aligned to. */
  /** The people at the company it is about or from, by name. */
  people: { id: string; name: string }[];
  createdAt: Date;
  /** When its file was last replaced with a newer version; null when it never was. */
  replacedAt: Date | null;
}

export interface JobProject {
  id: string;
  title: string;
  companyId: string | null;
  company: string | null;
  /** The company's icon and color as stored (null = automatic), and resolved. */
  companyIcon: string | null;
  companyColor: string | null;
  look: CompanyLook;
  pay: string | null;
  stage: JobStage;
  outcome: JobOutcome | null;
  briefNotes: string | null;
  workArrangement: WorkArrangement | null;
  regions: string[];
  companyUrl: string | null;
  roleUrl: string | null;
  about: string | null;
  whatsInItForMe: string | null;
  createdAt: Date;
  rounds: RoundView[];
  files: JobFileView[];
  jobDescription: {
    docId: string;
    fileId: string | null;
    fileName: string | null;
    text: string | null;
    analyzedAt: Date | null;
    competencies: number;
    /** The competencies were read from an earlier job description than this one. */
    analysisOutdated: boolean;
  } | null;
  /** The CV the user sent for this job, picked from their CVs on the Profile page. */
  cv: { docId: string; title: string; fileId: string | null; fileName: string | null; createdAt: Date } | null;
  /** Transcripts and notes imported for this role. */
  /**
   * The job's imported transcripts and notes, newest first, with the questions
   * each put in the bank. The job page's Artifacts card and Interviews card
   * both list them from here.
   */
  sources: {
    id: string;
    title: string;
    kind: string;
    format: string;
    status: string;
    interviewDate: string | null;
    roundId: string | null;
    createdAt: Date;
    /** The stored file's own name and type; null when the text was pasted. */
    fileName: string | null;
    mimeType: string | null;
    sizeBytes: number | null;
    /** Whether there are words to read yet; a recording has none until it is transcribed. */
    hasText: boolean;
    /** Whether the transcript is split by speaker. */
    hasSpeakers: boolean;
    questions: number;
  }[];
  /** Interviews booked plus rounds known only from this job's transcripts and notes. */
  roundCount: RoundCount;
  /** Distinct bank questions asked for this role (tagged to the job, by a transcript or on the Questions page). */
  questionCount: number;
  /** More questions tagged on the Questions page to this job's company with no job picked, not already counted above. */
  companyOnlyQuestionCount: number;
  research: { briefs: number; lastAt: Date | null };
  practice: { sessions: number; mocks: number; lastMockId: string | null; lastAt: Date | null; scored: number; avgScore: number | null };
}

export function getJob(db: AppDatabase, roleId: string): JobProject | null {
  const row = db
    .select({ role: roles, company: companies.name, icon: companies.icon, color: companies.color })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!row) return null;
  const { role } = row;

  const roundRows = db.select().from(interviewRounds).where(eq(interviewRounds.roleId, roleId)).all().sort(byWhen);
  const names = interviewersByRound(db, roundRows.map((r) => r.id));
  const files = db
    .select({ f: jobFiles, name: encryptedFiles.originalName, mime: encryptedFiles.mimeType, size: encryptedFiles.sizeBytes, storedAt: encryptedFiles.createdAt, stepName: hiringSteps.name })
    .from(jobFiles)
    .leftJoin(encryptedFiles, eq(jobFiles.fileId, encryptedFiles.id))
    .leftJoin(hiringSteps, eq(jobFiles.hiringStepId, hiringSteps.id))
    .where(eq(jobFiles.roleId, roleId))
    .orderBy(asc(jobFiles.kind), desc(jobFiles.createdAt))
    .all();
  const filePeople = peopleByFile(db, files.map(({ f }) => f.id));

  const jd = role.jobDescriptionDocId
    ? db
        .select({ id: sourceDocuments.id, fileId: sourceDocuments.fileId, text: sourceDocuments.parsedText, name: encryptedFiles.originalName, addedAt: sourceDocuments.createdAt })
        .from(sourceDocuments)
        .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
        .where(eq(sourceDocuments.id, role.jobDescriptionDocId))
        .get()
    : undefined;

  const cv = role.cvDocId
    ? db
        .select({ docId: sourceDocuments.id, title: sourceDocuments.title, fileId: sourceDocuments.fileId, fileName: encryptedFiles.originalName, createdAt: sourceDocuments.createdAt })
        .from(sourceDocuments)
        .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
        .where(eq(sourceDocuments.id, role.cvDocId))
        .get()
    : undefined;

  const sourceRows = db
    .select({
      id: sourceDocuments.id,
      title: sourceDocuments.title,
      kind: sourceDocuments.kind,
      format: sourceDocuments.format,
      status: sourceDocuments.status,
      interviewDate: sourceDocuments.interviewDate,
      roundId: sourceDocuments.roundId,
      createdAt: sourceDocuments.createdAt,
      fileName: encryptedFiles.originalName,
      mimeType: encryptedFiles.mimeType,
      sizeBytes: encryptedFiles.sizeBytes,
      hasText: sql<number>`length(coalesce(${sourceDocuments.parsedText}, '')) > 0`.mapWith(Boolean),
      hasSpeakers: sql<number>`${sourceDocuments.speakers} is not null`.mapWith(Boolean),
    })
    .from(sourceDocuments)
    .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
    .where(and(eq(sourceDocuments.roleId, roleId), inArray(sourceDocuments.kind, ["transcript", "notes"])))
    .orderBy(desc(sourceDocuments.createdAt))
    .all();
  const questionsBySource = new Map(
    sourceRows.length
      ? db
          .select({ id: questionSources.sourceDocId, n: sql<number>`count(distinct ${questionSources.questionId})` })
          .from(questionSources)
          .where(inArray(questionSources.sourceDocId, sourceRows.map((r) => r.id)))
          .groupBy(questionSources.sourceDocId)
          .all()
          .map((r) => [r.id, Number(r.n)])
      : [],
  );
  const sources = sourceRows.map((r) => ({ ...r, questions: questionsBySource.get(r.id) ?? 0 }));

  const forJob = new Set(db.select({ q: questionSources.questionId }).from(questionSources).where(eq(questionSources.roleId, roleId)).all().map((r) => r.q));
  const companyOnly = role.companyId
    ? new Set(
        db
          .select({ q: questionSources.questionId })
          .from(questionSources)
          .where(and(eq(questionSources.companyId, role.companyId), isNull(questionSources.roleId)))
          .all()
          .map((r) => r.q)
          .filter((q) => !forJob.has(q)),
      )
    : new Set<string>();
  const questionCount = forJob.size;

  const briefs = role.companyId
    ? db.select({ at: researchBriefs.fetchedAt }).from(researchBriefs).where(eq(researchBriefs.companyId, role.companyId)).orderBy(desc(researchBriefs.fetchedAt)).all()
    : [];

  const sessions = db
    .select({ id: practiceSessions.id, mode: practiceSessions.mode, startedAt: practiceSessions.startedAt })
    .from(practiceSessions)
    .where(eq(practiceSessions.roleId, roleId))
    .orderBy(desc(practiceSessions.startedAt))
    .all();
  const mocks = sessions.filter((s) => s.mode === "mock");
  const scores = sessions.length
    ? db
        .select({ score: attempts.overallScore })
        .from(attempts)
        .where(and(inArray(attempts.sessionId, sessions.map((x) => x.id)), isNotNull(attempts.overallScore)))
        .all()
        .map((a) => a.score as number)
    : [];

  return {
    id: role.id,
    title: role.title,
    companyId: role.companyId,
    company: row.company,
    companyIcon: row.icon,
    companyColor: row.color,
    look: companyLook(row.company ?? role.title, row.icon, row.color),
    pay: role.pay,
    stage: role.stage,
    outcome: role.outcome,
    briefNotes: role.briefNotes,
    workArrangement: role.workArrangement,
    regions: role.regions,
    companyUrl: role.companyUrl,
    roleUrl: role.roleUrl,
    about: role.about,
    whatsInItForMe: role.whatsInItForMe,
    createdAt: role.createdAt,
    cv: cv ?? null,
    rounds: roundRows.map((r) => ({
      id: r.id,
      roleId: r.roleId,
      name: r.name,
      date: r.date,
      time: r.time,
      durationMinutes: r.durationMinutes,
      notes: r.notes,
      interviewers: (names.get(r.id) ?? []).map((p) => p.name),
      people: names.get(r.id) ?? [],
      debrief: r.debrief,
      debriefedAt: r.debriefedAt,
      thankYou: r.thankYou,
      thankYouAt: r.thankYouAt,
      prepQuestions: r.prepQuestions,
      debriefDraft: r.debriefDraft,
    })),
    files: files.map(({ f, name, mime, size, storedAt, stepName }) => ({
      id: f.id,
      kind: f.kind,
      title: f.title,
      fileId: f.fileId,
      fileName: name,
      mimeType: mime,
      sizeBytes: size,
      text: f.text,
      step: f.hiringStepId && stepName !== null ? { id: f.hiringStepId, name: stepName } : null,
      people: filePeople.get(f.id) ?? [],
      createdAt: f.createdAt,
      // Both rows are written together when a file is added, so a later one is a replacement.
      replacedAt: storedAt && storedAt.getTime() - f.createdAt.getTime() > 1000 ? storedAt : null,
    })),
    jobDescription: jd
      ? {
          docId: jd.id,
          fileId: jd.fileId,
          fileName: jd.name,
          text: jd.text,
          analyzedAt: role.analyzedAt,
          competencies: role.competencies.length,
          analysisOutdated: role.analyzedAt !== null && role.analyzedAt < jd.addedAt,
        }
      : null,
    sources,
    roundCount: countRounds(roundRows, sources),
    questionCount,
    companyOnlyQuestionCount: companyOnly.size,
    research: { briefs: briefs.length, lastAt: briefs[0]?.at ?? null },
    practice: {
      sessions: sessions.filter((s) => s.mode === "practice").length,
      mocks: mocks.length,
      lastMockId: mocks[0]?.id ?? null,
      lastAt: sessions[0]?.startedAt ?? null,
      scored: scores.length,
      avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    },
  };
}
