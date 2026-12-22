import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  hiringSteps,
  interviewRounds,
  interviewers,
  questions,
  roundInterviewers,
  roles,
  companies,
  sourceDocuments,
  HIRING_STEP_SOURCES,
  type HiringStepSource,
  type ProcessProposal,
  type ProposedStep,
  type RoundRequirements,
} from "../db/schema";
import { proposeProcess, type CurrentStep, type ProcessDocument } from "../ai/hiring-process";
import type { ClaudeClient } from "../ai/client";
import { kindForName, roundKind, isRoundKindKey, joinRoundFormats, parseRoundFormats, type RoundKind, type RoundFormat } from "../jobs/round-catalog";
import { joinWho, personNamed, whoEntries, WHO_MAX, type CompanyPerson, type WhoEntry } from "../jobs/step-who";
import { similarPeople } from "../companies/match";
import { insertRound, jobRef, roundInputSchema, type Interviewee, type RoundInput } from "./jobs";
import { heldByJobPause } from "./paused-rounds";

/*
 * A job's hiring process: its rounds from first screen to offer, booked or
 * not, in order. A round is booked by linking it to an interview on the job's
 * Interviews table; whether it is done or coming up follows that interview's
 * date. Interviews added anywhere else (the Interviews table, the calendar,
 * the Add an interview page) get a round of their own the next time the
 * process is read, so the two lists never drift apart.
 */

export type StepState = "done" | "scheduled" | "to-schedule" | "paused" | "skipped";

export const STEP_STATE_LABELS: Record<StepState, string> = {
  done: "Done",
  scheduled: "Scheduled",
  "to-schedule": "To schedule",
  paused: "Paused",
  skipped: "Skipped",
};

export interface StepView {
  id: string;
  /** 1 for the first step, counting skipped ones, so numbers match what the user sees. */
  number: number;
  kind: RoundKind | null;
  name: string;
  who: string | null;
  /** The same "who", one entry per name, linked to the person at the company when there is one. */
  whoList: WhoEntry[];
  /** The first of the round's formats; use formats for all of them. */
  format: RoundFormat | null;
  /** Every format ticked for the round, such as take-home and video. */
  formats: RoundFormat[];
  minutes: number | null;
  notes: string | null;
  isFinal: boolean;
  state: StepState;
  skipReason: string | null;
  /** When it was put on hold; null unless its own status is paused and the date was kept. */
  pausedAt: Date | null;
  /** Paused only because the whole job is; resuming the job brings it back. */
  heldByJob: boolean;
  /** Marked done by hand (state is "done" whatever the date). */
  markedDone: boolean;
  source: HiringStepSource;
  sourceQuote: string | null;
  sourceLabel: string | null;
  interview: { id: string; date: string; time: string | null; debriefed: boolean; people: Interviewee[] } | null;
  /** This round's own requirements, notes and ticked prep, as stored; read it with roundState(). */
  requirements: RoundRequirements | null;
}

export interface ProcessCounts {
  /** Steps not skipped. */
  total: number;
  done: number;
  scheduled: number;
  toSchedule: number;
  /** On hold until you resume it; still one of the rounds to do. */
  paused: number;
  skipped: number;
}

export type ProcessErrorCode = "STEP_NOT_FOUND" | "ROUND_TAKEN" | "ROUND_OTHER_JOB" | "ALREADY_BOOKED" | "NO_SOURCES" | "NO_PROPOSAL";

const MESSAGES: Record<ProcessErrorCode, string> = {
  STEP_NOT_FOUND: "That round no longer exists. Reload the page.",
  ROUND_TAKEN: "That interview already belongs to another round.",
  ROUND_OTHER_JOB: "That interview is on a different job.",
  ALREADY_BOOKED: "This round is already booked. Edit or reschedule its interview instead.",
  NO_SOURCES: "Claude has nothing to read yet. Attach a transcript, write a debrief with next steps, or paste an email about the process.",
  NO_PROPOSAL: "There is nothing from Claude to add. Ask Claude to read the process again.",
};

export class ProcessError extends Error {
  readonly code: ProcessErrorCode;
  constructor(code: ProcessErrorCode) {
    super(MESSAGES[code]);
    this.name = "ProcessError";
    this.code = code;
  }
}

// ── Input ───────────────────────────────────────────────────────────────────

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const stepInputSchema = z
  .object({
    kind: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v && isRoundKindKey(v) ? v : null)),
    name: optional(80),
    who: optional(WHO_MAX),
    format: z
      .union([z.string(), z.array(z.string())])
      .nullish()
      .transform((v) => joinRoundFormats(parseRoundFormats(v))),
    minutes: z.coerce
      .number()
      .int()
      .min(5, "A round is at least 5 minutes")
      .max(60 * 24 * 5, "Five days at most")
      .nullish()
      .catch(null)
      .transform((v) => v ?? null),
    notes: optional(2000),
    isFinal: z.boolean().default(false),
  })
  .transform((v, ctx) => {
    const name = v.name ?? roundKind(v.kind)?.label ?? null;
    if (!name) {
      ctx.addIssue({ code: "custom", message: "Pick a kind of round or type a name" });
      return z.NEVER;
    }
    return { ...v, name };
  });

export type StepInput = z.input<typeof stepInputSchema>;

/** Where a new step goes: after a step, at the start, or at the end. */
export type StepPlacement = { after: string } | "start" | "end";

// ── Helpers ─────────────────────────────────────────────────────────────────

function stepRow(db: DbExecutor, stepId: string) {
  const row = db.select().from(hiringSteps).where(eq(hiringSteps.id, stepId)).get();
  if (!row) throw new ProcessError("STEP_NOT_FOUND");
  return row;
}

function orderedIds(db: DbExecutor, roleId: string): string[] {
  return db
    .select({ id: hiringSteps.id })
    .from(hiringSteps)
    .where(eq(hiringSteps.roleId, roleId))
    .orderBy(asc(hiringSteps.position), asc(hiringSteps.createdAt))
    .all()
    .map((r) => r.id);
}

/** Saves positions 0..n-1 in the given order. */
function writeOrder(db: DbExecutor, ids: readonly string[]): void {
  ids.forEach((id, position) => db.update(hiringSteps).set({ position }).where(eq(hiringSteps.id, id)).run());
}

function insertAt(
  db: DbExecutor,
  roleId: string,
  placement: StepPlacement,
  values: Omit<typeof hiringSteps.$inferInsert, "roleId" | "position">,
): string {
  const ids = orderedIds(db, roleId);
  const id = db
    .insert(hiringSteps)
    .values({ ...values, roleId, position: ids.length })
    .returning({ id: hiringSteps.id })
    .get().id;
  let at = ids.length;
  if (placement === "start") at = 0;
  else if (placement !== "end") {
    const i = ids.indexOf(placement.after);
    if (i >= 0) at = i + 1;
  }
  writeOrder(db, [...ids.slice(0, at), id, ...ids.slice(at)]);
  return id;
}

/**
 * Gives every interview on the job a step. An interview that fits an unbooked
 * step (same kind, or same name) books that step; otherwise a new step goes
 * after the last step booked on or before its date.
 */
export function syncStepsForInterviews(db: AppDatabase, roleId: string): void {
  const rounds = db
    .select({ id: interviewRounds.id, name: interviewRounds.name, date: interviewRounds.date })
    .from(interviewRounds)
    .where(eq(interviewRounds.roleId, roleId))
    .orderBy(asc(interviewRounds.date), asc(interviewRounds.time))
    .all();
  if (!rounds.length) return;
  const linked = new Set(
    db
      .select({ r: hiringSteps.interviewRoundId })
      .from(hiringSteps)
      .where(eq(hiringSteps.roleId, roleId))
      .all()
      .map((s) => s.r),
  );
  const missing = rounds.filter((r) => !linked.has(r.id));
  if (!missing.length) return;
  db.transaction((tx) => {
    const dates = new Map(rounds.map((r) => [r.id, r.date]));
    for (const round of missing) {
      const steps = tx
        .select()
        .from(hiringSteps)
        .where(eq(hiringSteps.roleId, roleId))
        .orderBy(asc(hiringSteps.position), asc(hiringSteps.createdAt))
        .all();
      const kind = kindForName(round.name);
      const lower = round.name.trim().toLowerCase();
      const fits = (s: (typeof steps)[number]) => !s.interviewRoundId && ((kind && s.kind === kind.key) || s.name.trim().toLowerCase() === lower);
      // A planned round first; a round you marked done without booking only when no planned one fits.
      const fit =
        steps.find((s) => s.status === "planned" && fits(s)) ?? steps.find((s) => s.status === "paused" && fits(s)) ?? steps.find((s) => s.status === "done" && fits(s));
      if (fit) {
        // An interview turning up for a paused round means it is back on.
        tx.update(hiringSteps).set({ interviewRoundId: round.id, status: fit.status === "paused" ? "planned" : fit.status }).where(eq(hiringSteps.id, fit.id)).run();
        continue;
      }
      let after: string | null = null;
      for (const s of steps) {
        const d = s.interviewRoundId ? dates.get(s.interviewRoundId) : undefined;
        if (d !== undefined && d <= round.date) after = s.id;
      }
      insertAt(tx, roleId, after ? { after } : "start", {
        kind: kind?.key ?? null,
        name: round.name,
        interviewRoundId: round.id,
        source: "interview",
      });
    }
  });
}

// ── Read ────────────────────────────────────────────────────────────────────

export function listProcess(db: AppDatabase, roleId: string, today: string): StepView[] {
  syncStepsForInterviews(db, roleId);
  const steps = db
    .select({ s: hiringSteps, date: interviewRounds.date, time: interviewRounds.time, debrief: interviewRounds.debrief })
    .from(hiringSteps)
    .leftJoin(interviewRounds, eq(hiringSteps.interviewRoundId, interviewRounds.id))
    .where(eq(hiringSteps.roleId, roleId))
    .orderBy(asc(hiringSteps.position), asc(hiringSteps.createdAt))
    .all();
  const roundIds = steps.flatMap((r) => (r.s.interviewRoundId ? [r.s.interviewRoundId] : []));
  const people = peopleByRound(db, roundIds);
  const atCompany = jobPeople(db, roleId).people;
  const job = db.select({ stage: roles.stage, pausedAt: roles.pausedAt }).from(roles).where(eq(roles.id, roleId)).get();
  const jobPausedAt = job && job.stage !== "closed" ? job.pausedAt : null;
  return steps.map(({ s, date, time, debrief }, i) => {
    const booked = s.interviewRoundId && date ? { id: s.interviewRoundId, date, time, debriefed: debrief !== null, people: people.get(s.interviewRoundId) ?? [] } : null;
    const heldByJob = s.status === "planned" && booked !== null && heldByJobPause(jobPausedAt, booked);
    const state: StepState = heldByJob ? "paused" : s.status === "skipped" ? "skipped" : s.status === "done" ? "done" : s.status === "paused" ? "paused" : booked ? (booked.date < today ? "done" : "scheduled") : "to-schedule";
    return {
      id: s.id,
      number: i + 1,
      kind: roundKind(s.kind),
      name: s.name,
      who: s.who,
      whoList: whoEntries(s.who, atCompany),
      format: parseRoundFormats(s.format)[0] ?? null,
      formats: parseRoundFormats(s.format),
      minutes: s.minutes,
      notes: s.notes,
      isFinal: s.isFinal,
      state,
      skipReason: s.skipReason,
      pausedAt: s.status === "paused" ? s.pausedAt : null,
      heldByJob,
      markedDone: s.status === "done",
      source: (HIRING_STEP_SOURCES as readonly string[]).includes(s.source) ? s.source : "mine",
      sourceQuote: s.sourceQuote,
      sourceLabel: s.sourceLabel,
      interview: booked,
      requirements: s.requirements ?? null,
    };
  });
}

function peopleByRound(db: AppDatabase, roundIds: string[]): Map<string, Interviewee[]> {
  const out = new Map<string, Interviewee[]>();
  if (!roundIds.length) return out;
  for (const r of db
    .select({ roundId: roundInterviewers.roundId, name: interviewers.name, role: interviewers.interviewRole })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(inArray(roundInterviewers.roundId, roundIds))
    .orderBy(asc(interviewers.name))
    .all()) {
    out.set(r.roundId, [...(out.get(r.roundId) ?? []), { name: r.name, role: r.role }]);
  }
  return out;
}

/** The job's company and its people, A to Z, for the round "Who" picker. Empty when the job has no company. */
export function jobPeople(db: DbExecutor, roleId: string): { companyId: string | null; company: string | null; people: CompanyPerson[] } {
  const job = db
    .select({ companyId: roles.companyId, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!job?.companyId) return { companyId: null, company: null, people: [] };
  const people = db
    .select({ id: interviewers.id, name: interviewers.name, role: interviewers.interviewRole, title: interviewers.title })
    .from(interviewers)
    .where(eq(interviewers.companyId, job.companyId))
    .all()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return { companyId: job.companyId, company: job.company, people };
}

/**
 * The "who" text for a round from the picker: the names picked, in order.
 * Names in `newPeople` are added to the job's company as people first (one
 * already there by that name is reused); with no company they stay names.
 */
export function resolveStepWho(db: AppDatabase, roleId: string, names: readonly string[], newPeople: readonly string[]): string | null {
  const fresh = new Set(newPeople.map((n) => n.trim().toLowerCase()).filter(Boolean));
  return db.transaction((tx) => {
    const { companyId, people } = jobPeople(tx, roleId);
    const out: string[] = [];
    for (const raw of names) {
      const name = raw.trim().replace(/\s+/g, " ");
      if (!name) continue;
      // The same person typed a little differently ("Dana J. Ko") is reused, never added twice.
      const known = personNamed(name, people) ?? similarPeople(name, people).find((m) => m.level === "same")?.item ?? null;
      if (known) {
        out.push(known.name);
      } else if (companyId && fresh.has(name.toLowerCase())) {
        const id = tx.insert(interviewers).values({ companyId, name: name.slice(0, 120) }).returning({ id: interviewers.id }).get().id;
        people.push({ id, name: name.slice(0, 120), role: null, title: null });
        out.push(name.slice(0, 120));
      } else {
        out.push(name);
      }
    }
    return joinWho(out);
  });
}

export function processCounts(steps: readonly StepView[]): ProcessCounts {
  const by = (s: StepState) => steps.filter((x) => x.state === s).length;
  const skipped = by("skipped");
  return { total: steps.length - skipped, done: by("done"), scheduled: by("scheduled"), toSchedule: by("to-schedule"), paused: by("paused"), skipped };
}

/** Where a job is in its planned rounds: "2 / 5", with the round the 2 stands for. */
export interface RoundProgress {
  /** The current round's place among the rounds not skipped, from 1. */
  current: number;
  /** Rounds not skipped. */
  total: number;
  step: { id: string; name: string; state: StepState; stateLabel: string };
}

/**
 * The current round is the first one not skipped and not done yet (booked or
 * still to book). Once every round is done it is the last one, so the job
 * reads "5 / 5". Null when the job has no rounds planned, or all are skipped.
 */
export function roundProgress(steps: readonly StepView[]): RoundProgress | null {
  const active = steps.filter((s) => s.state !== "skipped");
  if (!active.length) return null;
  const open = active.findIndex((s) => s.state !== "done");
  const i = open === -1 ? active.length - 1 : open;
  const s = active[i];
  if (!s) return null;
  return { current: i + 1, total: active.length, step: { id: s.id, name: s.name, state: s.state, stateLabel: STEP_STATE_LABELS[s.state] } };
}

/** roundProgress for each job given, by job id; jobs with no rounds planned are left out. */
export function jobsRoundProgress(db: AppDatabase, roleIds: readonly string[], today: string): Map<string, RoundProgress> {
  const out = new Map<string, RoundProgress>();
  for (const id of new Set(roleIds)) {
    const p = roundProgress(listProcess(db, id, today));
    if (p) out.set(id, p);
  }
  return out;
}

/** How many bank questions are tagged with each round kind ("Asked in"), by kind key. */
export function questionsByKind(db: AppDatabase): Map<string, number> {
  const out = new Map<string, number>();
  for (const q of db.select({ askedIn: questions.askedIn }).from(questions).where(isNull(questions.canonicalId)).all()) {
    const keys = new Set(q.askedIn.flatMap((t) => kindForName(t)?.key ?? []));
    for (const k of keys) out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** One line per step for the job brief, such as "2. Hiring manager interview (done)". */
export function processBriefLines(steps: readonly StepView[]): string[] {
  if (!steps.length) return [];
  const label = (s: StepView) =>
    s.state === "done" ? "done" : s.state === "scheduled" ? `booked ${s.interview?.date ?? ""}`.trim() : s.state === "skipped" ? "skipped" : s.state === "paused" ? "paused" : "not booked yet";
  return [
    `Hiring process, in order: ${steps
      .map((s) => `${s.number}. ${s.name}${s.who ? ` with ${s.who}` : ""}${s.isFinal ? " (final round)" : ""} [${label(s)}]`)
      .join("; ")}`,
  ];
}

// ── Writes ──────────────────────────────────────────────────────────────────

export function addStep(db: AppDatabase, roleId: string, input: StepInput, placement: StepPlacement = "end"): string {
  const v = stepInputSchema.parse(input);
  jobRef(db, roleId);
  return db.transaction((tx) => insertAt(tx, roleId, placement, { ...v, source: "mine" }));
}

/** Most rounds one quick add takes at once. */
export const MAX_QUICK_ROUNDS = 20;

/**
 * Adds rounds by name alone, in the order given, for sketching a process
 * before any dates or people are known. Each name gets the catalog kind it
 * means ("Panel" is Panel interview), or none when nothing fits. `kind`
 * applies to a single name picked from the catalog. Blank lines are skipped.
 * Returns the new steps in order.
 */
export function addStepsByName(
  db: AppDatabase,
  roleId: string,
  names: readonly string[],
  placement: StepPlacement = "end",
  kind: string | null = null,
): { id: string; name: string }[] {
  const clean = names.map((n) => n.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, "").trim()).filter(Boolean);
  if (!clean.length) throw new z.ZodError([{ code: "custom", path: ["name"], message: "Type the name of a round, or pick one" }]);
  if (clean.length > MAX_QUICK_ROUNDS) throw new z.ZodError([{ code: "custom", path: ["name"], message: `Add ${MAX_QUICK_ROUNDS} rounds at most at once` }]);
  const values = clean.map((name) => {
    const k = clean.length === 1 && isRoundKindKey(kind) ? roundKind(kind) : kindForName(name);
    return stepInputSchema.parse({ kind: k?.key ?? null, name });
  });
  jobRef(db, roleId);
  return db.transaction((tx) => {
    const added: { id: string; name: string }[] = [];
    let at: StepPlacement = placement;
    for (const v of values) {
      const id = insertAt(tx, roleId, at, { ...v, source: "mine" });
      added.push({ id, name: v.name });
      at = { after: id };
    }
    return added;
  });
}

export function updateStep(db: AppDatabase, stepId: string, input: StepInput): void {
  const v = stepInputSchema.parse(input);
  const row = stepRow(db, stepId);
  db.transaction((tx) => {
    tx.update(hiringSteps).set(v).where(eq(hiringSteps.id, stepId)).run();
    // A booked round's interview carries the same name, so the Interviews table and the strip agree.
    if (row.interviewRoundId && v.name !== row.name) tx.update(interviewRounds).set({ name: v.name }).where(eq(interviewRounds.id, row.interviewRoundId)).run();
  });
}

/** Moves a step one place earlier (-1) or later (+1). Returns the job's id. */
export function moveStep(db: AppDatabase, stepId: string, by: -1 | 1): string {
  const row = stepRow(db, stepId);
  db.transaction((tx) => {
    const ids = orderedIds(tx, row.roleId);
    const i = ids.indexOf(stepId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const moved = [...ids];
    moved.splice(i, 1);
    moved.splice(j, 0, stepId);
    writeOrder(tx, moved);
  });
  return row.roleId;
}

export function skipStep(db: AppDatabase, stepId: string, reason: string | null): void {
  stepRow(db, stepId);
  db.update(hiringSteps)
    .set({ status: "skipped", skipReason: reason?.trim().slice(0, 300) || null })
    .where(eq(hiringSteps.id, stepId))
    .run();
}

/** Marks a round done by hand, with or without a date, people or an interview. Undo with restoreStep. */
export function markStepDone(db: AppDatabase, stepId: string): void {
  stepRow(db, stepId);
  db.update(hiringSteps).set({ status: "done", skipReason: null }).where(eq(hiringSteps.id, stepId)).run();
}

/**
 * Puts a round on hold: the process has stalled, or the company asked to wait.
 * It keeps its place, people and interview, and stays paused whatever the
 * date until restoreStep, or until an interview is booked for it.
 */
export function pauseStep(db: AppDatabase, stepId: string, now: Date = new Date()): void {
  if (stepRow(db, stepId).status === "paused") return; // Keep the date it was first paused.
  db.update(hiringSteps).set({ status: "paused", skipReason: null, pausedAt: now }).where(eq(hiringSteps.id, stepId)).run();
}

/** Undoes a skip, a pause or a done by hand. */
export function restoreStep(db: AppDatabase, stepId: string): void {
  stepRow(db, stepId);
  db.update(hiringSteps).set({ status: "planned", skipReason: null }).where(eq(hiringSteps.id, stepId)).run();
}

/** Removes a step from the plan. Its interview, if booked, stays on the Interviews table and gets a step again on the next read unless deleted too. */
export function deleteStep(db: AppDatabase, stepId: string, alsoInterview = false): string {
  const row = stepRow(db, stepId);
  db.transaction((tx) => {
    tx.delete(hiringSteps).where(eq(hiringSteps.id, stepId)).run();
    if (alsoInterview && row.interviewRoundId) tx.delete(interviewRounds).where(eq(interviewRounds.id, row.interviewRoundId)).run();
    writeOrder(tx, orderedIds(tx, row.roleId));
  });
  return row.roleId;
}

/** Books a planned step: adds its interview to the job, named like the step, and links the two. Returns the interview's id. */
export function bookStep(
  db: AppDatabase,
  stepId: string,
  input: Omit<RoundInput, "name">,
  /** Runs in the same transaction once the interview exists, such as linking a calendar invite. */
  onBooked?: (tx: DbExecutor, roundId: string, roleId: string) => void,
): string {
  const row = stepRow(db, stepId);
  if (row.interviewRoundId) throw new ProcessError("ALREADY_BOOKED");
  const round = roundInputSchema.parse({ ...input, name: row.name.slice(0, 80) });
  return db.transaction((tx) => {
    const roundId = insertRound(tx, row.roleId, jobRef(tx, row.roleId).companyId, round);
    tx.update(hiringSteps).set({ interviewRoundId: roundId, status: "planned", skipReason: null }).where(eq(hiringSteps.id, stepId)).run();
    onBooked?.(tx, roundId, row.roleId);
    return roundId;
  });
}

/**
 * Links a step to an interview already on the job's Interviews table. The
 * step that interview had (made for it when it was added) is merged away.
 */
export function linkStepToInterview(db: AppDatabase, stepId: string, roundId: string): void {
  const row = stepRow(db, stepId);
  if (row.interviewRoundId) throw new ProcessError("ALREADY_BOOKED");
  const round = db.select({ roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round || round.roleId !== row.roleId) throw new ProcessError("ROUND_OTHER_JOB");
  db.transaction((tx) => {
    const holder = tx.select().from(hiringSteps).where(eq(hiringSteps.interviewRoundId, roundId)).get();
    if (holder) {
      // Only a step made automatically for the interview may be merged; one the user planned stays theirs.
      if (holder.source !== "interview") throw new ProcessError("ROUND_TAKEN");
      tx.delete(hiringSteps).where(eq(hiringSteps.id, holder.id)).run();
    }
    tx.update(hiringSteps).set({ interviewRoundId: roundId, status: "planned", skipReason: null }).where(eq(hiringSteps.id, stepId)).run();
    writeOrder(tx, orderedIds(tx, row.roleId));
  });
}

// ── Claude's read ───────────────────────────────────────────────────────────

const MAX_PASTED = 20_000;

/** What Claude reads: the job's transcripts and notes, the debriefs' next steps, and pasted text. */
export function processSources(db: AppDatabase, roleId: string, pasted: string | null): ProcessDocument[] {
  const docs: ProcessDocument[] = [];
  const rounds = db
    .select({ id: interviewRounds.id, name: interviewRounds.name, date: interviewRounds.date, debrief: interviewRounds.debrief, draft: interviewRounds.debriefDraft })
    .from(interviewRounds)
    .where(eq(interviewRounds.roleId, roleId))
    .orderBy(asc(interviewRounds.date))
    .all();
  const roundName = new Map(rounds.map((r) => [r.id, `${r.name} (${r.date})`]));
  for (const d of db
    .select({ title: sourceDocuments.title, kind: sourceDocuments.kind, text: sourceDocuments.parsedText, roundId: sourceDocuments.roundId, status: sourceDocuments.status })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.roleId, roleId), inArray(sourceDocuments.kind, ["transcript", "notes"])))
    .orderBy(asc(sourceDocuments.createdAt))
    .all()) {
    if (d.status === "failed" || !d.text?.trim()) continue;
    const of = d.roundId ? roundName.get(d.roundId) : null;
    docs.push({ title: `${of ? `${of} ${d.kind}` : d.title}`.slice(0, 120), text: d.text });
  }
  for (const r of rounds) {
    const next = (r.debrief?.nextSteps || r.draft?.nextSteps || "").trim();
    if (next) docs.push({ title: `Your debrief of the ${r.name} (${r.date}): next steps`, text: next });
  }
  const p = pasted?.trim();
  if (p) docs.push({ title: "Text you pasted", text: p.slice(0, MAX_PASTED) });
  return docs;
}

/** Asks Claude to read the process and keeps its answer for the user to review. Returns how many new rounds it found. */
export async function readProcessWithClaude(db: AppDatabase, client: ClaudeClient, roleId: string, pasted: string | null, today: string): Promise<number> {
  const role = db
    .select({ title: roles.title, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!role) throw new ProcessError("STEP_NOT_FOUND");
  const documents = processSources(db, roleId, pasted);
  if (!documents.length) throw new ProcessError("NO_SOURCES");
  const steps = listProcess(db, roleId, today);
  const current: CurrentStep[] = steps.map((s) => ({ id: s.id, name: s.name, kind: s.kind?.key ?? null, who: s.who, state: STEP_STATE_LABELS[s.state].toLowerCase() }));
  const { steps: proposed, model } = await proposeProcess(client, {
    job: role.company ? `${role.title} at ${role.company}` : role.title,
    steps: current,
    documents,
  });
  const proposal: ProcessProposal = { steps: proposed, read: documents.map((d) => d.title), model };
  db.update(roles).set({ processProposal: proposal, processProposalAt: new Date() }).where(eq(roles.id, roleId)).run();
  return proposed.filter((s) => !s.matchesStepId).length;
}

export function getProposal(db: AppDatabase, roleId: string): ProcessProposal | null {
  return db.select({ p: roles.processProposal }).from(roles).where(eq(roles.id, roleId)).get()?.p ?? null;
}

export function discardProposal(db: AppDatabase, roleId: string): void {
  db.update(roles).set({ processProposal: null, processProposalAt: null }).where(eq(roles.id, roleId)).run();
}

export interface ProposalPick {
  /** Index into the proposal's steps. */
  index: number;
  /** For a new round: the kind and name as the user left them. */
  kind?: string | null;
  name?: string | null;
  who?: string | null;
}

/**
 * Adds the picked new rounds in the order Claude gave, each after the step
 * before it, and for picked matched rounds adds Claude's detail to the
 * round's notes (and who it is with, when the round had nobody). Then clears
 * the proposal. Returns how many rounds were added.
 */
export function applyProposal(db: AppDatabase, roleId: string, picks: readonly ProposalPick[]): number {
  const proposal = getProposal(db, roleId);
  if (!proposal) throw new ProcessError("NO_PROPOSAL");
  const picked = new Map(picks.filter((p) => Number.isInteger(p.index)).map((p) => [p.index, p]));
  return db.transaction((tx) => {
    const exists = new Set(orderedIds(tx, roleId));
    let prev: string | null = null;
    let prevIsNew = false;
    let added = 0;
    proposal.steps.forEach((s: ProposedStep, i) => {
      const pick = picked.get(i);
      if (s.matchesStepId) {
        if (!exists.has(s.matchesStepId)) return;
        prev = s.matchesStepId;
        prevIsNew = false;
        if (!pick) return;
        const row = tx.select().from(hiringSteps).where(eq(hiringSteps.id, s.matchesStepId)).get();
        if (!row) return;
        const add = [s.detail, s.when ? `Timing: ${s.when}` : ""].filter(Boolean).join(". ");
        tx.update(hiringSteps)
          .set({
            notes: add ? [row.notes, `From Claude: ${add}`].filter(Boolean).join("\n").slice(0, 2000) : row.notes,
            who: row.who || (row.interviewRoundId ? null : s.who) || null,
            format: row.format || s.format,
            kind: row.kind ?? s.kind,
          })
          .where(eq(hiringSteps.id, row.id))
          .run();
        return;
      }
      if (!pick) return;
      const v = stepInputSchema.parse({
        kind: pick.kind !== undefined ? pick.kind : s.kind,
        name: pick.name?.trim() || s.name,
        who: pick.who !== undefined ? pick.who : s.who,
        format: s.format,
        notes: s.when ? `Timing: ${s.when}` : null,
      });
      // The first new round after a match goes where the review said; later ones follow it.
      const anchor = !prevIsNew && s.afterStepId && exists.has(s.afterStepId) ? s.afterStepId : prev;
      const id = insertAt(tx, roleId, anchor ? { after: anchor } : "start", {
        ...v,
        source: "claude",
        sourceQuote: s.quote || null,
        sourceLabel: s.source || (s.quoteFound ? null : "Claude's guess, no source"),
      });
      prev = id;
      prevIsNew = true;
      added += 1;
    });
    tx.update(roles).set({ processProposal: null, processProposalAt: null }).where(eq(roles.id, roleId)).run();
    return added;
  });
}


