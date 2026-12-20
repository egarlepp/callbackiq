import { and, eq, isNotNull, or } from "drizzle-orm";
import { listProcess, processBriefLines } from "./hiring-process";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import {
  cheatSheets,
  companies,
  hiringSteps,
  interviewRounds,
  interviewers,
  practiceSessions,
  prepItems,
  questionSources,
  questions,
  researchBriefs,
  roles,
  roundInterviewers,
  sourceDocuments,
  type RoundDebrief,
} from "../db/schema";
import { daysBetween, localIsoDate } from "../jobs/calendar";
import { ARRANGEMENT_LABELS } from "../jobs/labels";
import { BRIEF_MODES, BRIEF_WEIGHTS, buildJobBrief, MAX_NOTES_CHARS, OPTIONAL_BRIEF_SECTIONS, type BriefSettings, type JobBrief, type JobBriefInput, type JobBriefSection } from "../jobs/brief";
import { interviewIsClose, PREP_TEMPLATE, prepSteps, type AutoCheck, type PrepStepView } from "../jobs/prep";
import { cleanOff, pickedMarkdown } from "../research/brief-picks";
import { JobError } from "./jobs";
import { latestBrief, latestBriefSections } from "./research";
import { importSource } from "./sources";

/*
 * What a job project adds on top of its record: the job brief Claude gets when
 * this job is selected, the prep countdown for each interview, and the debrief
 * and thank-you drafts after it.
 */

// ── Job brief ───────────────────────────────────────────────────────────────

/**
 * The brief for exactly one job. Every query below is filtered by this role
 * id (or its own company id), so another job's data cannot reach the brief.
 */
export function getJobBrief(db: AppDatabase, roleId: string, today: string = localIsoDate(new Date())): JobBrief | null {
  const input = jobBriefInput(db, roleId, today);
  return input ? buildJobBrief(input) : null;
}

/** Everything the brief is built from, for one job. */
export function jobBriefInput(db: AppDatabase, roleId: string, today: string = localIsoDate(new Date())): JobBriefInput | null {
  const row = db
    .select({ role: roles, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!row) return null;
  const { role } = row;
  const rounds = db.select().from(interviewRounds).where(eq(interviewRounds.roleId, roleId)).all();
  rounds.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
  const next = rounds.find((r) => r.date >= today) ?? null;
  const nextPeople = next
    ? db
        .select({ name: interviewers.name, title: interviewers.title, role: interviewers.interviewRole, profile: interviewers.profile, style: interviewers.styleNotes })
        .from(roundInterviewers)
        .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
        .where(eq(roundInterviewers.roundId, next.id))
        .all()
    : [];
  const brief = latestBrief(db, role.companyId);
  const parts = brief ? latestBriefSections(brief) : null;
  const researchOff = parts ? cleanOff(role.briefSettings?.researchOff, parts.sections) : [];

  return {
    title: role.title,
    company: row.company,
    stage: role.stage,
    workArrangement: role.workArrangement ? ARRANGEMENT_LABELS[role.workArrangement] : null,
    about: role.about,
    nextRound: next ? { name: next.name, date: next.date, time: next.time, interviewers: nextPeople.map((p) => p.name) } : null,
    process: processBriefLines(listProcess(db, roleId, today)),
    analysis: role.jdAnalysis
      ? { summary: role.jdAnalysis.summary, competencies: role.jdAnalysis.competencies.map((c) => ({ name: c.name, weight: c.weight })) }
      : null,
    competencies: role.competencies,
    researchMarkdown: parts ? pickedMarkdown(parts, researchOff) || null : null,
    researchSections: parts?.sections.map((p) => ({ key: p.key, title: p.title, added: p.added, chars: p.chars, on: !researchOff.includes(p.key) })) ?? [],
    debriefs: rounds
      .filter((r) => r.debrief)
      .map((r) => ({
        roundId: r.id,
        round: r.name,
        date: r.date,
        topics: r.debrief?.topics ?? "",
        wentWell: r.debrief?.wentWell ?? "",
        improve: r.debrief?.improve ?? "",
        nextSteps: r.debrief?.nextSteps ?? "",
      })),
    questions: askedQuestions(db, roleId, rounds),
    people: nextPeople.map((p) => ({ name: p.name, title: p.title, role: p.role, summary: p.profile?.summary?.trim() || p.style?.trim() || null })),
    notes: role.briefNotes,
    settings: role.briefSettings,
    excluded: role.briefExcluded,
    digests: role.briefDigests,
  };
}

/** Most questions the brief lists from a job's interviews. */
const MAX_BRIEF_QUESTIONS = 60;

/**
 * The questions asked in this job's interviews (from transcripts, or tagged
 * to one of its interviews by hand), newest round first. Predicted questions
 * (tagged to the job with no interview) are left out.
 */
function askedQuestions(db: AppDatabase, roleId: string, rounds: readonly { id: string; name: string; date: string }[]): { round: string | null; text: string }[] {
  const rows = db
    .select({ text: questions.text, roundId: questionSources.roundId, docRound: sourceDocuments.roundId, at: questionSources.createdAt })
    .from(questionSources)
    .innerJoin(questions, eq(questionSources.questionId, questions.id))
    .leftJoin(sourceDocuments, eq(questionSources.sourceDocId, sourceDocuments.id))
    .where(and(eq(questionSources.roleId, roleId), or(isNotNull(questionSources.roundId), isNotNull(questionSources.sourceDocId))))
    .all();
  const byId = new Map(rounds.map((r) => [r.id, r]));
  const seen = new Set<string>();
  return rows
    .map((r) => ({ text: r.text, round: byId.get(r.roundId ?? r.docRound ?? "") ?? null, at: r.at?.getTime() ?? 0 }))
    .sort((a, b) => (b.round?.date ?? "").localeCompare(a.round?.date ?? "") || b.at - a.at)
    .filter((r) => {
      const key = r.text.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_BRIEF_QUESTIONS)
    .map((r) => ({ round: r.round?.name ?? null, text: r.text }));
}

/** The brief text for a Claude call, or null when no job is selected. */
export function jobBriefText(db: AppDatabase, roleId: string | null | undefined): string | null {
  if (!roleId) return null;
  return getJobBrief(db, roleId)?.text ?? null;
}

const sectionKey = z.enum(OPTIONAL_BRIEF_SECTIONS as [JobBriefSection, ...JobBriefSection[]]);

export const briefSettingsSchema = z.object({
  notes: z
    .string()
    .max(MAX_NOTES_CHARS, `Keep your notes under ${MAX_NOTES_CHARS} characters`)
    .transform((v) => v.trim() || null),
  weights: z.partialRecord(sectionKey, z.enum(BRIEF_WEIGHTS)).default({}),
  modes: z.partialRecord(sectionKey, z.enum(BRIEF_MODES)).default({}),
  /** Company brief sections to leave out; absent keeps the saved choice. */
  researchOff: z.array(z.string().max(80)).max(60).optional(),
});

export function updateBriefSettings(db: AppDatabase, roleId: string, input: z.input<typeof briefSettingsSchema>): void {
  const { notes, weights, modes, researchOff } = briefSettingsSchema.parse(input);
  const saved = db.select({ settings: roles.briefSettings }).from(roles).where(eq(roles.id, roleId)).get()?.settings;
  const off = researchOff ?? saved?.researchOff;
  const res = db
    .update(roles)
    .set({
      briefNotes: notes,
      briefSettings: { weights, modes, ...(off?.length ? { researchOff: [...new Set(off)] } : {}), ...(saved?.sheetOff?.length ? { sheetOff: saved.sheetOff } : {}) },
      // Kept in step for anything still reading the old on/off list.
      briefExcluded: Object.entries(weights)
        .filter(([, w]) => w === "off")
        .map(([k]) => k),
    })
    .where(eq(roles.id, roleId))
    .run();
  if (res.changes === 0) throw new JobError("JOB_NOT_FOUND");
}

export const BRIEF_USES = ["claude", "sheet"] as const;
export type BriefUse = (typeof BRIEF_USES)[number];

/** Turns one company brief section on or off for this job: in what Claude sees, or as material for its cheat sheets. */
export function setBriefSectionUse(db: AppDatabase, roleId: string, use: BriefUse, key: string, on: boolean): void {
  const role = db.select({ settings: roles.briefSettings, companyId: roles.companyId }).from(roles).where(eq(roles.id, roleId)).get();
  if (!role) throw new JobError("JOB_NOT_FOUND");
  const brief = latestBrief(db, role.companyId);
  const sections = brief ? latestBriefSections(brief).sections : [];
  if (!sections.some((s) => s.key === key)) return;
  const field = use === "claude" ? "researchOff" : "sheetOff";
  const off = new Set(cleanOff(role.settings?.[field], sections));
  if (on) off.delete(key);
  else off.add(key);
  const next: BriefSettings = { ...role.settings, [field]: [...off] };
  if (!next.researchOff?.length) delete next.researchOff;
  if (!next.sheetOff?.length) delete next.sheetOff;
  db.update(roles)
    .set({ briefSettings: next })
    .where(eq(roles.id, roleId))
    .run();
}

// ── Prep countdown ──────────────────────────────────────────────────────────

/** Practice or a mock counts towards an interview if it happened in the 30 days up to it. */
const PREP_WINDOW_DAYS = 30;

function roundRow(db: AppDatabase, roundId: string) {
  const round = db.select().from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) throw new JobError("ROUND_NOT_FOUND");
  return round;
}

/**
 * The prep checklist for one interview. `now` makes the 24-hour overdue rule
 * exact to the hour; without it (or when `today` is not now's date, as in a
 * test), "today or tomorrow" counts as under 24 hours.
 */
export function roundPrep(db: AppDatabase, roundId: string, today: string = localIsoDate(new Date()), now?: Date): PrepStepView[] {
  const round = roundRow(db, roundId);
  const role = db.select({ analyzedAt: roles.analyzedAt, companyId: roles.companyId, cvDocId: roles.cvDocId }).from(roles).where(eq(roles.id, round.roleId)).get();
  const auto = new Set<AutoCheck>();
  if (role?.analyzedAt) auto.add("analyzed");
  if (role?.cvDocId) auto.add("cv");
  if (role?.companyId && db.select({ id: researchBriefs.id }).from(researchBriefs).where(eq(researchBriefs.companyId, role.companyId)).get()) {
    auto.add("research");
  }
  const inWindow = (d: Date) => {
    const n = daysBetween(localIsoDate(d), round.date);
    return n >= 0 && n <= PREP_WINDOW_DAYS;
  };
  for (const s of db
    .select({ mode: practiceSessions.mode, startedAt: practiceSessions.startedAt, endedAt: practiceSessions.endedAt })
    .from(practiceSessions)
    .where(eq(practiceSessions.roleId, round.roleId))
    .all()) {
    if (!inWindow(s.startedAt)) continue;
    if (s.mode === "practice") auto.add("practiced");
    if (s.mode === "mock" && s.endedAt) auto.add("mock");
  }
  if (round.debriefedAt) auto.add("debriefed");
  // A cheat sheet for this interview, or one attached to the round it was booked as.
  const step = db.select({ id: hiringSteps.id }).from(hiringSteps).where(eq(hiringSteps.interviewRoundId, roundId)).get();
  const sheet = db
    .select({ id: cheatSheets.id })
    .from(cheatSheets)
    .where(step ? or(eq(cheatSheets.roundId, roundId), eq(cheatSheets.hiringStepId, step.id)) : eq(cheatSheets.roundId, roundId))
    .get();
  if (sheet) auto.add("sheet");
  const stored = db.select().from(prepItems).where(eq(prepItems.roundId, roundId)).all();
  const clock = now ?? (today === localIsoDate(new Date()) ? new Date() : undefined);
  return prepSteps(round.date, today, stored, auto, interviewIsClose(round.date, round.time, today, clock));
}

const TEMPLATE_KEYS = new Set(PREP_TEMPLATE.map((t) => t.key));

/** Ticks or unticks a built-in step (by key) or a custom one (by id). Returns the job's id. */
export function setPrepDone(db: AppDatabase, roundId: string, stepId: string, done: boolean, now: Date = new Date()): string {
  const round = roundRow(db, roundId);
  const doneAt = done ? now : null;
  if (TEMPLATE_KEYS.has(stepId)) {
    db.insert(prepItems)
      .values({ roundId, key: stepId, doneAt })
      .onConflictDoUpdate({ target: [prepItems.roundId, prepItems.key], set: { doneAt } })
      .run();
  } else {
    const res = db
      .update(prepItems)
      .set({ doneAt })
      .where(and(eq(prepItems.id, stepId), eq(prepItems.roundId, roundId)))
      .run();
    if (res.changes === 0) throw new JobError("ROUND_NOT_FOUND");
  }
  return round.roleId;
}

export const customStepSchema = z.object({
  title: z.string().trim().min(1, "Describe the step").max(200),
  offsetDays: z.number().int().min(-30).max(60),
});

export function addPrepStep(db: AppDatabase, roundId: string, input: z.input<typeof customStepSchema>): string {
  const { title, offsetDays } = customStepSchema.parse(input);
  roundRow(db, roundId);
  return db.insert(prepItems).values({ roundId, title, offsetDays }).returning({ id: prepItems.id }).get().id;
}

export function deletePrepStep(db: AppDatabase, roundId: string, stepId: string): void {
  db.delete(prepItems)
    .where(and(eq(prepItems.id, stepId), eq(prepItems.roundId, roundId), isNotNull(prepItems.title)))
    .run();
}

// ── Debrief and thank-you ───────────────────────────────────────────────────

export const debriefSchema = z.object({
  rating: z.number().int().min(1).max(5).nullable(),
  topics: z.string().trim().max(8000),
  wentWell: z.string().trim().max(4000),
  improve: z.string().trim().max(4000),
  nextSteps: z.string().trim().max(2000),
});

function roundInterviewerNames(db: AppDatabase, roundId: string): string[] {
  return db
    .select({ name: interviewers.name })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(eq(roundInterviewers.roundId, roundId))
    .all()
    .map((r) => r.name)
    .sort();
}

/**
 * Saves the debrief. With `importAsNotes`, the topics also become a notes
 * source for this role and its interviewers, so questions can be extracted
 * from it on the Sources page; returns that source's id.
 */
export async function saveDebrief(
  ctx: UnlockedContext,
  roundId: string,
  input: z.input<typeof debriefSchema>,
  opts: { importAsNotes?: boolean; now?: Date } = {},
): Promise<{ roleId: string; sourceId: string | null }> {
  const data: RoundDebrief = debriefSchema.parse(input);
  const { db } = ctx.database;
  const round = roundRow(db, roundId);
  db.update(interviewRounds)
    .set({ debrief: data, debriefedAt: opts.now ?? new Date(), debriefDraft: null })
    .where(eq(interviewRounds.id, roundId))
    .run();
  let sourceId: string | null = null;
  if (opts.importAsNotes && data.topics.length >= 20) {
    const role = db
      .select({ title: roles.title, company: companies.name })
      .from(roles)
      .leftJoin(companies, eq(roles.companyId, companies.id))
      .where(eq(roles.id, round.roleId))
      .get();
    sourceId = await importSource(ctx, {
      title: `${round.name} notes${role?.company ? `, ${role.company}` : ""}`,
      kind: "notes",
      text: data.topics,
      fileName: null,
      roleId: round.roleId,
      interviewDate: round.date,
      interviewers: roundInterviewerNames(db, roundId),
      consentConfirmed: true,
    });
  }
  return { roleId: round.roleId, sourceId };
}

// Thank-you notes: see ./thank-you-notes.ts.
