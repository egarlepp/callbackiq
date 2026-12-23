import { and, asc, desc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { companyKey, similarCompanies, similarPeople } from "../companies/match";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  personDetails,
  companies,
  hiringSteps,
  interviewers,
  JOB_STAGES,
  interviewRounds,
  questionSources,
  researchBriefs,
  roles,
  roundInterviewers,
  jobFilePeople,
  type InterviewerProfile,
  type JobOutcome,
  type JobStage,
} from "../db/schema";
import { renameInWho } from "../jobs/step-who";
import { companyLook, companyLookSchema, type CompanyLook } from "../jobs/company-look";
import {
  COMPANY_TEXT_DETAIL_KEYS,
  COMPANY_TEXT_DETAILS,
  detailUpdates,
  readDetails,
  RESEARCH_DETAIL_KEYS,
  type CompanyTextDetail,
  type ResearchDetailKey,
  type ResearchDetails,
} from "../companies/company-details";
import { DEFAULT_INTERVIEWER_ROLES, webLinkSchema } from "./jobs";
import { readInterviewerProfile } from "./cheat-sheets";
import { remapLikelyPerson } from "./likely-store";
import { detailsForPeople, type PersonDetailView } from "./person-details";
import { jobHolds, pausedInterviewIds, type JobHold } from "./paused-rounds";

/*
 * Companies and the people who work there. A company is the existing
 * `companies` row and its people are the existing `interviewers` rows, which
 * were already company-scoped: this module gives them a home of their own
 * (list, page, editor) so they can be set up once and then picked for jobs,
 * interviews and "Asked by", instead of being typed again each time.
 *
 * Other threads rely on these exports staying stable: companyOptions,
 * findOrCreateCompany, companyPeople, addPerson.
 */

export type CompanyErrorCode = "COMPANY_NOT_FOUND" | "NAME_TAKEN" | "HAS_JOBS" | "PERSON_NOT_FOUND" | "PERSON_EXISTS" | "SAME_PERSON";

const MESSAGES: Record<CompanyErrorCode, string> = {
  COMPANY_NOT_FOUND: "That company no longer exists.",
  NAME_TAKEN: "You already have a company with that name.",
  HAS_JOBS: "This company still has jobs. Move or delete them first.",
  PERSON_NOT_FOUND: "That person is no longer at this company.",
  PERSON_EXISTS: "Someone with that name is already at this company.",
  SAME_PERSON: "Pick a different person to merge into.",
};

export class CompanyError extends Error {
  readonly code: CompanyErrorCode;
  constructor(code: CompanyErrorCode, detail?: string) {
    super(detail ? `${MESSAGES[code]} ${detail}` : MESSAGES[code]);
    this.name = "CompanyError";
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
    .default(null)
    .transform((v) => (v ? v : null));

/** One About card text detail: undefined keeps the stored value, blank clears it. */
const detailText = (key: CompanyTextDetail) =>
  z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v.replace(/\s+/g, " ").trim().slice(0, COMPANY_TEXT_DETAILS[key].max) || null : null));

export const companyNameSchema = z.string().trim().min(1, "Enter the company's name").max(120, "Keep the name under 120 characters");

export const companyInputSchema = z.object({
  name: companyNameSchema,
  website: webLinkSchema.default(null),
  /** Undefined leaves the HQ as it is, so forms without the field never clear it. */
  hq: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v.replace(/\s+/g, " ").trim().slice(0, 120) || null : null)),
  notes: z
    .string()
    .nullable()
    .default(null)
    .transform((v) => (v ? v.replace(/\r\n/g, "\n").trim().slice(0, 20_000) || null : null)),
  /** Null leaves the look as it is (the picker was not touched). */
  look: companyLookSchema.nullable().default(null),
  /** The About card's text details; a key left out (undefined) keeps what is stored, like hq. */
  details: z
    .object({
      summary: detailText("summary"),
      founded: detailText("founded"),
      employees: detailText("employees"),
      ownership: detailText("ownership"),
      ceo: detailText("ceo"),
    })
    .default({ summary: undefined, founded: undefined, employees: undefined, ownership: undefined, ceo: undefined }),
});
export type CompanyInput = z.input<typeof companyInputSchema>;

export const personInputSchema = z.object({
  name: z.string().trim().min(1, "Enter the person's name").max(120),
  title: optionalText(160),
  interviewRole: optionalText(60),
  team: optionalText(80),
  linkedinUrl: webLinkSchema.default(null),
  notes: optionalText(4000),
});
export type PersonInput = z.input<typeof personInputSchema>;

// ── Companies ───────────────────────────────────────────────────────────────

/** A company as a choice in a picker, A to Z. */
export interface CompanyOption {
  id: string;
  name: string;
  look: CompanyLook;
  website: string | null;
}

export function companyOptions(db: DbExecutor): CompanyOption[] {
  return db
    .select({ id: companies.id, name: companies.name, icon: companies.icon, color: companies.color, website: companies.website })
    .from(companies)
    .orderBy(asc(companies.name))
    .all()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .map((c) => ({ id: c.id, name: c.name, look: companyLook(c.name, c.icon, c.color), website: c.website }));
}

/** The company with this name ignoring case, punctuation and "Inc." style suffixes. */
export function findCompanyByName(db: DbExecutor, name: string): { id: string; name: string } | null {
  const all = db.select({ id: companies.id, name: companies.name }).from(companies).all();
  const exact = all.find((c) => c.name === name.trim());
  if (exact) return exact;
  return similarCompanies(name, all).find((m) => m.level === "same")?.item ?? null;
}

/**
 * The company to file something under: the one already there by the same
 * name (ignoring case and "Inc."), or a new one. Never makes a second "Acme".
 */
export function findOrCreateCompany(db: DbExecutor, name: string, input: Omit<CompanyInput, "name"> = {}): { id: string; created: boolean } {
  const clean = companyNameSchema.parse(name);
  const found = findCompanyByName(db, clean);
  if (found) return { id: found.id, created: false };
  const data = companyInputSchema.parse({ ...input, name: clean });
  const id = db
    .insert(companies)
    .values({ name: data.name, website: data.website, hq: data.hq ?? null, notes: data.notes, ...definedDetails(data.details), ...(data.look ?? {}) })
    .returning({ id: companies.id })
    .get().id;
  return { id, created: true };
}

function definedDetails(details: Partial<Record<CompanyTextDetail, string | null | undefined>>): Partial<Record<CompanyTextDetail, string | null>> {
  const out: Partial<Record<CompanyTextDetail, string | null>> = {};
  for (const k of COMPANY_TEXT_DETAIL_KEYS) if (details[k] !== undefined) out[k] = details[k] ?? null;
  return out;
}

/** Edits a company. A rename onto another company's name is refused, so two records never share a name. */
export function updateCompany(db: AppDatabase, companyId: string, input: CompanyInput): void {
  const data = companyInputSchema.parse(input);
  db.transaction((tx) => {
    const current = tx.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).get();
    if (!current) throw new CompanyError("COMPANY_NOT_FOUND");
    const others = tx.select({ id: companies.id, name: companies.name }).from(companies).where(ne(companies.id, companyId)).all();
    const clash = others.find((c) => c.name === data.name || companyKey(c.name) === companyKey(data.name));
    if (clash) throw new CompanyError("NAME_TAKEN", `It is called ${clash.name}.`);
    tx.update(companies)
      .set({
        name: data.name,
        website: data.website,
        notes: data.notes,
        ...(data.hq !== undefined ? { hq: data.hq } : {}),
        ...definedDetails(data.details),
        ...(data.look ?? {}),
      })
      .where(eq(companies.id, companyId))
      .run();
  });
}

/**
 * Deletes a company that has no jobs. Its people, research briefs and notes
 * go with it; questions and sheets that named it keep their text but lose the
 * link (the schema's own on-delete rules).
 */
/** Sets the company's HQ to what a research brief found, when the user picks "Use it". */
export function applyResearchHq(db: AppDatabase, companyId: string, briefId: string): void {
  applyResearchDetails(db, companyId, briefId, ["hq"]);
}

/**
 * Sets the ticked details to what a research brief found, replacing the
 * company's own. Keys the brief found nothing for are skipped; a brief of
 * another company is refused.
 */
export function applyResearchDetails(db: AppDatabase, companyId: string, briefId: string, keys: readonly string[]): number {
  const brief = db
    .select({ hq: researchBriefs.hq, details: researchBriefs.details })
    .from(researchBriefs)
    .where(and(eq(researchBriefs.id, briefId), eq(researchBriefs.companyId, companyId)))
    .get();
  if (!brief) throw new CompanyError("COMPANY_NOT_FOUND");
  return setFound(db, companyId, readDetails(brief.details, brief.hq), keys);
}

/**
 * The details the latest research found for a company: what a brief or Fill
 * details saved on the company, else (for briefs written before that) the
 * latest brief's own.
 */
export function foundDetailsFor(db: AppDatabase, companyId: string): { details: ResearchDetails; at: Date } | null {
  const c = db.select({ found: companies.foundDetails, at: companies.foundDetailsAt }).from(companies).where(eq(companies.id, companyId)).get();
  if (!c) return null;
  if (c.found && c.at) return { details: readDetails(c.found), at: c.at };
  const brief = db
    .select({ hq: researchBriefs.hq, details: researchBriefs.details, at: researchBriefs.fetchedAt })
    .from(researchBriefs)
    .where(eq(researchBriefs.companyId, companyId))
    .orderBy(desc(researchBriefs.fetchedAt))
    .get();
  return brief ? { details: readDetails(brief.details, brief.hq), at: brief.at } : null;
}

/** Sets the ticked details to what the latest research found (foundDetailsFor). */
export function applyFoundDetails(db: AppDatabase, companyId: string, keys: readonly string[]): number {
  const found = foundDetailsFor(db, companyId);
  if (!found) throw new CompanyError("COMPANY_NOT_FOUND");
  return setFound(db, companyId, found.details, keys);
}

function setFound(db: AppDatabase, companyId: string, details: ResearchDetails, keys: readonly string[]): number {
  const picked = keys.filter((k): k is ResearchDetailKey => (RESEARCH_DETAIL_KEYS as string[]).includes(k));
  const updates = detailUpdates(details, picked);
  if (Object.keys(updates).length === 0) return 0;
  db.update(companies).set(updates).where(eq(companies.id, companyId)).run();
  return Object.keys(updates).length;
}

export function deleteCompany(db: AppDatabase, companyId: string): void {
  db.transaction((tx) => {
    if (!tx.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).get()) throw new CompanyError("COMPANY_NOT_FOUND");
    if (tx.select({ id: roles.id }).from(roles).where(eq(roles.companyId, companyId)).get()) throw new CompanyError("HAS_JOBS");
    tx.delete(interviewers).where(eq(interviewers.companyId, companyId)).run();
    tx.delete(companies).where(eq(companies.id, companyId)).run();
  });
}

export interface CompanyListItem {
  id: string;
  name: string;
  look: CompanyLook;
  website: string | null;
  hq: string | null;
  jobs: { roleId: string; title: string; stage: JobStage; regions: string[] }[];
  /** Jobs not closed. */
  activeJobs: number;
  people: number;
  lastBriefAt: Date | null;
  hasNotes: boolean;
}

export function listCompanies(db: AppDatabase): CompanyListItem[] {
  const rows = db.select().from(companies).all();
  if (rows.length === 0) return [];
  const jobs = db
    .select({ roleId: roles.id, companyId: roles.companyId, title: roles.title, stage: roles.stage, regions: roles.regions })
    .from(roles)
    .where(isNotNull(roles.companyId))
    .orderBy(asc(roles.title))
    .all();
  const people = new Map(
    db
      .select({ companyId: interviewers.companyId, n: sql<number>`count(*)` })
      .from(interviewers)
      .where(isNotNull(interviewers.companyId))
      .groupBy(interviewers.companyId)
      .all()
      .map((r) => [r.companyId, Number(r.n)]),
  );
  const latest = new Map<string, Date>();
  for (const b of db
    .select({ companyId: researchBriefs.companyId, at: researchBriefs.fetchedAt })
    .from(researchBriefs)
    .orderBy(desc(researchBriefs.fetchedAt))
    .all()) {
    if (!latest.has(b.companyId)) latest.set(b.companyId, b.at);
  }
  return rows
    .map((c) => {
      const mine = jobs.filter((j) => j.companyId === c.id).map(({ roleId, title, stage, regions }) => ({ roleId, title, stage, regions }));
      return {
        id: c.id,
        name: c.name,
        look: companyLook(c.name, c.icon, c.color),
        website: c.website,
        hq: c.hq,
        jobs: mine,
        activeJobs: mine.filter((j) => j.stage !== "closed").length,
        people: people.get(c.id) ?? 0,
        lastBriefAt: latest.get(c.id) ?? null,
        hasNotes: Boolean(c.notes?.trim()),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

// ── People ──────────────────────────────────────────────────────────────────

export interface PersonRound {
  roundId: string;
  roleId: string;
  roleTitle: string;
  name: string;
  date: string;
}

export interface PersonView {
  id: string;
  name: string;
  title: string | null;
  interviewRole: string | null;
  team: string | null;
  linkedinUrl: string | null;
  notes: string | null;
  profile: InterviewerProfile | null;
  profileAt: Date | null;
  rounds: PersonRound[];
  /** Questions in the bank they asked. */
  questionsAsked: number;
  /** What they said about themselves in calls, kept by the user. */
  details: PersonDetailView[];
}

/** Everyone at a company, A to Z, with the interviews they were in. */
export function companyPeople(db: DbExecutor, companyId: string): PersonView[] {
  const people = db.select().from(interviewers).where(eq(interviewers.companyId, companyId)).all();
  if (people.length === 0) return [];
  const ids = people.map((p) => p.id);
  const rounds = db
    .select({
      interviewerId: roundInterviewers.interviewerId,
      roundId: interviewRounds.id,
      roleId: roles.id,
      roleTitle: roles.title,
      name: interviewRounds.name,
      date: interviewRounds.date,
    })
    .from(roundInterviewers)
    .innerJoin(interviewRounds, eq(roundInterviewers.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .where(inArray(roundInterviewers.interviewerId, ids))
    .orderBy(asc(interviewRounds.date))
    .all();
  const asked = new Map(
    db
      .select({ id: questionSources.interviewerId, n: sql<number>`count(distinct ${questionSources.questionId})` })
      .from(questionSources)
      .where(inArray(questionSources.interviewerId, ids))
      .groupBy(questionSources.interviewerId)
      .all()
      .map((r) => [r.id, Number(r.n)]),
  );
  const details = detailsForPeople(db, ids);
  return people
    .map((p) => ({
      id: p.id,
      name: p.name,
      title: p.title,
      interviewRole: p.interviewRole,
      team: p.team,
      linkedinUrl: p.linkedinUrl,
      notes: p.styleNotes,
      profile: p.profile,
      profileAt: p.profileAt,
      rounds: rounds.filter((r) => r.interviewerId === p.id).map(({ interviewerId: _drop, ...r }) => r),
      questionsAsked: asked.get(p.id) ?? 0,
      details: details.get(p.id) ?? [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export interface PeopleGroup {
  /** The part in the hiring process, or null for people with none yet. */
  role: string | null;
  people: PersonView[];
}

/**
 * People grouped by their part in the hiring process, in the order a process
 * usually runs (recruiter first), then any other roles A to Z, then people
 * with no role yet.
 */
export function groupPeopleByRole(people: readonly PersonView[]): PeopleGroup[] {
  const order = DEFAULT_INTERVIEWER_ROLES.map((r) => r.toLowerCase()) as string[];
  const groups = new Map<string, PeopleGroup>();
  for (const p of people) {
    const role = p.interviewRole?.trim() || null;
    const key = role?.toLowerCase() ?? "";
    const g = groups.get(key) ?? { role, people: [] };
    g.people.push(p);
    groups.set(key, g);
  }
  const rank = (key: string) => (key === "" ? 1000 : order.includes(key) ? order.indexOf(key) : 100);
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([, g]) => g);
}

function companyExists(db: DbExecutor, companyId: string): void {
  if (!db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).get()) throw new CompanyError("COMPANY_NOT_FOUND");
}

function personAt(db: DbExecutor, companyId: string, personId: string) {
  const p = db
    .select()
    .from(interviewers)
    .where(and(eq(interviewers.id, personId), eq(interviewers.companyId, companyId)))
    .get();
  if (!p) throw new CompanyError("PERSON_NOT_FOUND");
  return p;
}

const personValues = (d: z.output<typeof personInputSchema>) => ({
  name: d.name,
  title: d.title,
  interviewRole: d.interviewRole,
  team: d.team,
  linkedinUrl: d.linkedinUrl,
  styleNotes: d.notes,
});

/** Adds a person to a company. The same name at the same company is refused, since rounds link people by name. */
export function addPerson(db: DbExecutor, companyId: string, input: PersonInput): string {
  const data = personInputSchema.parse(input);
  companyExists(db, companyId);
  const same = similarPeople(
    data.name,
    db.select({ id: interviewers.id, name: interviewers.name }).from(interviewers).where(eq(interviewers.companyId, companyId)).all(),
  ).find((m) => m.level === "same");
  if (same) throw new CompanyError("PERSON_EXISTS", `Open ${same.item.name} to edit them.`);
  return db
    .insert(interviewers)
    .values({ companyId, ...personValues(data) })
    .returning({ id: interviewers.id })
    .get().id;
}

/** Edits a person. Their interviews and the questions they asked stay linked. */
export function updatePerson(db: AppDatabase, companyId: string, personId: string, input: PersonInput): void {
  const data = personInputSchema.parse(input);
  db.transaction((tx) => {
    const before = personAt(tx, companyId, personId);
    const others = tx
      .select({ id: interviewers.id, name: interviewers.name })
      .from(interviewers)
      .where(and(eq(interviewers.companyId, companyId), ne(interviewers.id, personId)))
      .all();
    const same = similarPeople(data.name, others).find((m) => m.level === "same");
    if (same) throw new CompanyError("PERSON_EXISTS", `Merge into ${same.item.name} instead.`);
    tx.update(interviewers).set(personValues(data)).where(eq(interviewers.id, personId)).run();
    if (before.name !== data.name) renameInRounds(tx, companyId, before.name, data.name);
  });
}

/** Removes a person: they leave every interview they were in; questions they asked keep their text but lose "Asked by". */
export function deletePerson(db: AppDatabase, companyId: string, personId: string): void {
  db.transaction((tx) => {
    personAt(tx, companyId, personId);
    tx.delete(interviewers).where(eq(interviewers.id, personId)).run();
  });
}

/**
 * Folds a duplicate into the person they really are ("Dana Ko" into "Dana J.
 * Ko"): their interviews, files and the questions they asked move over, blank fields
 * on the kept person are filled from the duplicate, and the duplicate goes.
 */
export function mergePerson(db: AppDatabase, companyId: string, fromId: string, intoId: string): void {
  if (fromId === intoId) throw new CompanyError("SAME_PERSON");
  db.transaction((tx) => {
    const from = personAt(tx, companyId, fromId);
    const into = personAt(tx, companyId, intoId);
    for (const { roundId } of tx.select({ roundId: roundInterviewers.roundId }).from(roundInterviewers).where(eq(roundInterviewers.interviewerId, fromId)).all()) {
      tx.insert(roundInterviewers).values({ roundId, interviewerId: intoId }).onConflictDoNothing().run();
    }
    for (const { jobFileId } of tx.select({ jobFileId: jobFilePeople.jobFileId }).from(jobFilePeople).where(eq(jobFilePeople.interviewerId, fromId)).all()) {
      tx.insert(jobFilePeople).values({ jobFileId, interviewerId: intoId }).onConflictDoNothing().run();
    }
    tx.update(questionSources).set({ interviewerId: intoId }).where(eq(questionSources.interviewerId, fromId)).run();
    tx.update(personDetails).set({ interviewerId: intoId }).where(eq(personDetails.interviewerId, fromId)).run();
    const fill = {
      title: into.title ?? from.title,
      interviewRole: into.interviewRole ?? from.interviewRole,
      team: into.team ?? from.team,
      linkedinUrl: into.linkedinUrl ?? from.linkedinUrl,
      styleNotes: into.styleNotes ?? from.styleNotes,
      profile: into.profile ?? from.profile,
      profileAt: into.profile ? into.profileAt : from.profileAt,
    };
    tx.update(interviewers).set(fill).where(eq(interviewers.id, intoId)).run();
    tx.delete(interviewers).where(eq(interviewers.id, fromId)).run();
    renameInRounds(tx, companyId, from.name, into.name);
    remapLikelyPerson(tx, fromId, intoId);
  });
}

/** Planned rounds name who they are with as text: a renamed or merged person keeps their place on them. */
function renameInRounds(db: DbExecutor, companyId: string, from: string, to: string): void {
  const steps = db
    .select({ id: hiringSteps.id, who: hiringSteps.who })
    .from(hiringSteps)
    .innerJoin(roles, eq(hiringSteps.roleId, roles.id))
    .where(and(eq(roles.companyId, companyId), isNotNull(hiringSteps.who)))
    .all();
  for (const s of steps) {
    const who = renameInWho(s.who, from, to);
    if (who !== s.who) db.update(hiringSteps).set({ who }).where(eq(hiringSteps.id, s.id)).run();
  }
}

/** Reads a person's LinkedIn "Save to PDF" into their summary, from the company page. */
export async function importPersonProfile(
  db: AppDatabase,
  client: ClaudeClient,
  companyId: string,
  personId: string,
  file: { fileName: string; data: Buffer },
): Promise<InterviewerProfile> {
  const person = personAt(db, companyId, personId);
  return readInterviewerProfile(db, client, { id: person.id, name: person.name }, file);
}

export function removePersonProfile(db: AppDatabase, companyId: string, personId: string): void {
  personAt(db, companyId, personId);
  db.update(interviewers).set({ profile: null, profileAt: null }).where(eq(interviewers.id, personId)).run();
}

// ── The company page ────────────────────────────────────────────────────────

export interface CompanyJob {
  roleId: string;
  title: string;
  stage: JobStage;
  outcome: JobOutcome | null;
  /** Regions the job covers, such as "EMEA" or "NAM East". */
  regions: string[];
  interviews: number;
  /** Set while the job, or one of its rounds, is on hold. */
  hold: JobHold | null;
  nextInterview: { name: string; date: string } | null;
}

export interface CompanyPage {
  id: string;
  name: string;
  website: string | null;
  hq: string | null;
  notes: string | null;
  icon: string | null;
  color: string | null;
  summary: string | null;
  founded: string | null;
  employees: string | null;
  ownership: string | null;
  ceo: string | null;
  look: CompanyLook;
  jobs: CompanyJob[];
  people: PersonView[];
}

export function getCompanyPage(db: AppDatabase, companyId: string, today: string): CompanyPage | null {
  const c = db.select().from(companies).where(eq(companies.id, companyId)).get();
  if (!c) return null;
  const jobRows = db.select().from(roles).where(eq(roles.companyId, companyId)).all();
  const rounds = jobRows.length
    ? db
        .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date })
        .from(interviewRounds)
        .where(
          inArray(
            interviewRounds.roleId,
            jobRows.map((j) => j.id),
          ),
        )
        .orderBy(asc(interviewRounds.date))
        .all()
    : [];
  const onHold = jobHolds(db);
  const paused = pausedInterviewIds(db);
  const jobs = jobRows
    .map((j): CompanyJob => {
      const mine = rounds.filter((r) => r.roleId === j.id);
      const next = mine.find((r) => r.date >= today && !paused.has(r.id)) ?? null;
      return {
        roleId: j.id,
        title: j.title,
        stage: j.stage,
        outcome: j.outcome,
        regions: j.regions,
        interviews: mine.length,
        hold: onHold.get(j.id) ?? null,
        nextInterview: next ? { name: next.name, date: next.date } : null,
      };
    })
    .sort((a, b) => Number(a.stage === "closed") - Number(b.stage === "closed") || a.title.localeCompare(b.title));
  return {
    id: c.id,
    name: c.name,
    website: c.website,
    hq: c.hq,
    notes: c.notes,
    icon: c.icon,
    color: c.color,
    summary: c.summary,
    founded: c.founded,
    employees: c.employees,
    ownership: c.ownership,
    ceo: c.ceo,
    look: companyLook(c.name, c.icon, c.color),
    jobs,
    people: companyPeople(db, companyId),
  };
}

// ── Company KPIs ────────────────────────────────────────────────────────────

export interface CompanyKpis {
  /** Jobs not closed, and all jobs. */
  openJobs: number;
  totalJobs: number;
  /** The furthest stage any open job has reached, or null with no open jobs. */
  furthestStage: JobStage | null;
  /** Interviews dated before today, and those today or later. */
  interviewsDone: number;
  interviewsAhead: number;
  /** The soonest interview today or later, across this company's jobs. */
  next: { roleId: string; roundId: string; name: string; date: string; time: string | null } | null;
  /** People on file, and how many of them were on an interview's panel. */
  people: number;
  peopleMet: number;
  /** Questions in the bank asked at this company (by job, company tag or one of its people). */
  questionsAsked: number;
}

/** The numbers shown in the strip at the top of a company page. */
export function companyKpis(db: AppDatabase, companyId: string, today: string): CompanyKpis {
  const jobRows = db.select({ id: roles.id, stage: roles.stage }).from(roles).where(eq(roles.companyId, companyId)).all();
  const jobIds = jobRows.map((j) => j.id);
  const open = jobRows.filter((j) => j.stage !== "closed");
  const furthestStage = open.reduce<JobStage | null>((best, j) => (best === null || JOB_STAGES.indexOf(j.stage) > JOB_STAGES.indexOf(best) ? j.stage : best), null);
  const rounds = jobIds.length
    ? db
        .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date, time: interviewRounds.time })
        .from(interviewRounds)
        .where(inArray(interviewRounds.roleId, jobIds))
        .all()
    : [];
  const ahead = rounds.filter((r) => r.date >= today).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
  const first = ahead[0];
  const personIds = db.select({ id: interviewers.id }).from(interviewers).where(eq(interviewers.companyId, companyId)).all().map((p) => p.id);
  const met = personIds.length
    ? new Set(
        db
          .select({ id: roundInterviewers.interviewerId })
          .from(roundInterviewers)
          .where(inArray(roundInterviewers.interviewerId, personIds))
          .all()
          .map((r) => r.id),
      ).size
    : 0;
  const conditions = [eq(questionSources.companyId, companyId)];
  if (jobIds.length) conditions.push(inArray(questionSources.roleId, jobIds));
  if (personIds.length) conditions.push(inArray(questionSources.interviewerId, personIds));
  const questionsAsked = Number(
    db
      .select({ n: sql<number>`count(distinct ${questionSources.questionId})` })
      .from(questionSources)
      .where(or(...conditions))
      .get()?.n ?? 0,
  );
  return {
    openJobs: open.length,
    totalJobs: jobRows.length,
    furthestStage,
    interviewsDone: rounds.length - ahead.length,
    interviewsAhead: ahead.length,
    next: first ? { roleId: first.roleId, roundId: first.id, name: first.name, date: first.date, time: first.time } : null,
    people: personIds.length,
    peopleMet: met,
    questionsAsked,
  };
}
