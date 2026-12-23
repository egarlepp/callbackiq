import { detailsForPeople } from "./person-details";
import { PERSON_DETAIL_LABELS } from "../people/detail-kinds";
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { UnlockedContext } from "../app/runtime";
import { z } from "zod";
import {
  checkSheetWithClaude,
  composeSheet,
  MAX_RESEARCH_ITEMS,
  MAX_RESEARCH_SOURCES,
  MAX_SORT_INPUT_CHARS,
  mergeExtraResearch,
  mergeOrgResearch,
  orgKey,
  researchExtrasForSheet,
  researchForSheet,
  researchOrgForSheet,
  shortenSheetText,
  MAX_SHORTEN_INPUT_CHARS,
  sortSheetText,
  uncoveredTopics,
  type ResearchAsk,
  type ResearchPerson,
} from "../ai/cheat-sheet";
import { CUSTOM_KEY, emptyExtras, normalizeExtras, type SheetExtras } from "../cheatsheet/extras";
import type { ClaudeClient } from "../ai/client";
import { namesMatch, summarizeInterviewerProfile } from "../ai/interviewer-profile";
import { fileTooBig, parseSheetText, SheetImportError, type ParsedSheet } from "../cheatsheet/import";
import { clip, enforceRules, hasCompanyLines, isClipped, item, markedLines, normalizeContent, normalizeSources, opensAsFile, pruneSources, OTHER_SECTION, SECTIONS } from "../cheatsheet/model";
import type { SheetContext, SheetInterviewer } from "../cheatsheet/prompt";
import { earlierClaims, numbersIn, type EarlierAnswer } from "../cheatsheet/said";
import { profileBrief } from "../cheatsheet/role-profile";
import { stageOf, type SheetStage } from "../cheatsheet/stage";
import { codeChecks, mergeProblems } from "../cheatsheet/checks";
import { ARRANGEMENT_LABELS } from "../jobs/labels";
import { roundFormatsLabel } from "../jobs/round-catalog";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  answerLibrary,
  cheatSheets,
  companies,
  encryptedFiles,
  facts,
  hiringSteps,
  interviewRounds,
  interviewers,
  questions,
  questionSources,
  roles,
  sourceDocuments,
  roundInterviewers,
  type CheatSheetContent,
  type CheatSheetMode,
  type CitedSentence,
  type JobOutcome,
  type JobStage,
  type InterviewerProfile,
  type SheetItem,
  type SheetProblem,
  type SheetResearch,
  type SheetSource,
} from "../db/schema";
import { extractDocumentText } from "../ingest/parse";
import { localIsoDate } from "../jobs/calendar";
import { cleanOff } from "../research/brief-picks";
import { jobBriefText } from "./job-prep";
import { latestBrief, latestBriefSections } from "./research";
import { getJobProfile } from "./role-profiles";
import { saveSheetDraft, verifiedFactIds } from "./library";
import { upsertCompany } from "./sources";
import { redactContactDetails } from "./linkedin-import";
import { findSimilar, type DuplicateMatch } from "./dedup";
import { inheritJobRegions } from "../jobs/job-regions";

/*
 * Interview cheat sheets and interviewer profiles.
 *
 * A sheet belongs to one interview round and is made one of three ways the
 * user picks each time: generated here (research + compose), brought back
 * from claude.ai (prompt pack), or composed from the app's own data with no
 * web search. Every way ends in the same record and passes the same rules
 * (cheatsheet/model.ts) before it is saved. Every query below is filtered by
 * the round's own role, so another job's data cannot reach a sheet.
 */

/** Generated research is reused by the company's later sheets for this long; the interviewers' part only by rounds with the same interviewers. */
export const RESEARCH_FRESH_DAYS = 7;
const DAY_MS = 86_400_000;

export type SheetErrorCode = "ROUND_NOT_FOUND" | "INTERVIEWER_NOT_FOUND" | "NO_COMPANY" | "NO_SHEET" | "WRONG_PERSON" | "NOTHING_TO_UNDO";

const SHEET_MESSAGES: Record<SheetErrorCode, string> = {
  ROUND_NOT_FOUND: "That interview no longer exists.",
  INTERVIEWER_NOT_FOUND: "That interviewer is not on this interview.",
  NO_COMPANY: "Add the company to this job first: research needs its name.",
  NO_SHEET: "This interview has no cheat sheet yet.",
  WRONG_PERSON: "That PDF looks like someone else's profile. Check you saved the right person's page.",
  NOTHING_TO_UNDO: "There is no earlier version to go back to.",
};

export class SheetError extends Error {
  readonly code: SheetErrorCode;
  constructor(code: SheetErrorCode, detail?: string) {
    super(detail ? `${SHEET_MESSAGES[code]} ${detail}` : SHEET_MESSAGES[code]);
    this.name = "SheetError";
    this.code = code;
  }
}

interface RoundRef {
  id: string;
  roleId: string;
  name: string;
  date: string;
  time: string | null;
  notes: string | null;
  roleTitle: string;
  companyId: string | null;
  company: string | null;
}

/** The round, checked to belong to the job in the URL. */
export function roundRef(db: AppDatabase, roleId: string, roundId: string): RoundRef {
  const row = db
    .select({ round: interviewRounds, roleTitle: roles.title, companyId: roles.companyId, company: companies.name })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId)))
    .get();
  if (!row) throw new SheetError("ROUND_NOT_FOUND");
  const r = row.round;
  return { id: r.id, roleId: r.roleId, name: r.name, date: r.date, time: r.time, notes: r.notes, roleTitle: row.roleTitle, companyId: row.companyId, company: row.company };
}

export interface RoundInterviewerView extends SheetInterviewer {
  id: string;
  profileAt: Date | null;
}

/** Common ground stops showing once the fact it rests on is deleted or no longer verified. */
function withVerifiedCommon(profile: InterviewerProfile | null, verified: ReadonlySet<string>): InterviewerProfile | null {
  if (!profile?.insights) return profile;
  return { ...profile, insights: { ...profile.insights, common: profile.insights.common.filter((c) => verified.has(c.factId)) } };
}

export function roundInterviewerViews(db: AppDatabase, roundId: string): RoundInterviewerView[] {
  const verified = verifiedFactIds(db);
  return db
    .select({ i: interviewers })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(eq(roundInterviewers.roundId, roundId))
    .all()
    .map(({ i }) => ({ id: i.id, name: i.name, title: i.title, role: i.interviewRole, profile: withVerifiedCommon(i.profile, verified), profileAt: i.profileAt }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Interviewer profiles ────────────────────────────────────────────────────

export const MAX_PROFILE_PDF_BYTES = 10 * 1024 * 1024;

/**
 * Reads an interviewer's LinkedIn "Save to PDF" into a short summary on their
 * record. Contact details are removed before Claude sees the text; the PDF
 * itself is not kept. A profile under another person's name is refused.
 */
export async function importInterviewerProfile(
  db: AppDatabase,
  client: ClaudeClient,
  ref: { roleId: string; roundId: string; interviewerId: string },
  file: { fileName: string; data: Buffer },
  now: Date = new Date(),
): Promise<InterviewerProfile> {
  roundRef(db, ref.roleId, ref.roundId);
  const person = roundInterviewerViews(db, ref.roundId).find((p) => p.id === ref.interviewerId);
  if (!person) throw new SheetError("INTERVIEWER_NOT_FOUND");
  return readInterviewerProfile(db, client, person, file, now);
}

/**
 * Reads a LinkedIn "Save to PDF" into a person's summary. The caller has
 * already checked the person belongs where the upload came from (a round, or
 * a company page).
 */
export async function readInterviewerProfile(
  db: DbExecutor,
  client: ClaudeClient,
  person: { id: string; name: string },
  file: { fileName: string; data: Buffer },
  now: Date = new Date(),
): Promise<InterviewerProfile> {
  if (!file.fileName.toLowerCase().endsWith(".pdf")) throw new SheetImportError("Choose the PDF from LinkedIn's Save to PDF.");
  if (file.data.byteLength > MAX_PROFILE_PDF_BYTES) throw new SheetImportError("That PDF is larger than a LinkedIn profile (10 MB at most).");
  const { text } = await extractDocumentText(file.data, file.fileName);
  if (text.trim().length < 40) throw new SheetImportError("No text could be read from that PDF.");
  const { name, profile } = await summarizeInterviewerProfile(client, redactContactDetails(text));
  if (name && !namesMatch(name, person.name)) throw new SheetError("WRONG_PERSON", `It reads as ${clip(name, 60)}.`);
  db.update(interviewers).set({ profile, profileAt: now }).where(eq(interviewers.id, person.id)).run();
  return profile;
}

export function removeInterviewerProfile(db: AppDatabase, ref: { roleId: string; roundId: string; interviewerId: string }): void {
  roundRef(db, ref.roleId, ref.roundId);
  if (!roundInterviewerViews(db, ref.roundId).some((p) => p.id === ref.interviewerId)) throw new SheetError("INTERVIEWER_NOT_FOUND");
  db.update(interviewers).set({ profile: null, profileAt: null }).where(eq(interviewers.id, ref.interviewerId)).run();
}

// ── What a sheet is built from ──────────────────────────────────────────────

const sentencesText = (s: readonly CitedSentence[]) => s.map((x) => x.text).join(" ");

export function sheetContext(db: AppDatabase, round: RoundRef): SheetContext {
  const verified = db
    .select({ id: facts.id, type: facts.type, text: facts.text })
    .from(facts)
    .where(eq(facts.verified, true))
    .orderBy(desc(facts.createdAt))
    .all();
  const bestAnswers = db
    .select({ question: questions.text, answer: answerLibrary.answer })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .where(and(eq(answerLibrary.status, "verified"), eq(answerLibrary.methodology, "classic")))
    .orderBy(desc(answerLibrary.updatedAt))
    .all()
    .map((a) => ({ question: a.question, answer: sentencesText(a.answer) }));
  const bank = [
    ...new Set(
      db
        .select({ text: questions.text })
        .from(questionSources)
        .innerJoin(questions, eq(questionSources.questionId, questions.id))
        .where(eq(questionSources.roleId, round.roleId))
        .orderBy(desc(questionSources.createdAt))
        .all()
        .map((q) => q.text),
    ),
  ];
  // The job's saved role profile decides the band (kind, heading, steps) and which sections are off, in code.
  const roundStage = sheetStage(db, round);
  const profile = profileBrief(getJobProfile(db, round.roleId), { kindKey: roundStage.kindKey, group: roundStage.group, plan: roundStage.plan === "pov" ? "ninety" : roundStage.plan });
  const stage: SheetStage =
    profile?.band === undefined ? roundStage : profile.band ? { ...roundStage, plan: profile.band.kind, band: { title: profile.band.title, steps: profile.band.steps } } : { ...roundStage, plan: null };
  return {
    earlierClaims: earlierClaims(earlierAnswers(db, round)),
    stage,
    profile,
    company: round.company,
    roleTitle: round.roleTitle,
    round: { name: round.name, date: round.date, time: round.time, notes: round.notes },
    interviewers: withShared(db, roundInterviewerViews(db, round.id)),
    jobBrief: jobBriefText(db, round.roleId),
    verifiedFacts: verified,
    bestAnswers,
    bankQuestions: bank,
  };
}

/** The round's kind and place in its job's hiring process (skipped rounds are not counted). */
export function sheetStage(db: AppDatabase, round: Pick<RoundRef, "id" | "roleId" | "name">): SheetStage {
  const steps = db
    .select({ kind: hiringSteps.kind, name: hiringSteps.name, isFinal: hiringSteps.isFinal, status: hiringSteps.status, interviewRoundId: hiringSteps.interviewRoundId })
    .from(hiringSteps)
    .where(eq(hiringSteps.roleId, round.roleId))
    .orderBy(hiringSteps.position)
    .all()
    .filter((s) => s.status !== "skipped" || s.interviewRoundId === round.id);
  const at = steps.findIndex((s) => s.interviewRoundId === round.id);
  return stageOf(round, at >= 0 ? (steps[at] ?? null) : null, at >= 0 ? at + 1 : null, at >= 0 ? steps.map((s) => s.name) : []);
}

/**
 * The candidate's answers in this job's other interviews held before this
 * one, from the transcripts and notes imported for them, newest first. Only
 * this job's documents: another job's transcript never reaches a sheet.
 */
export function earlierAnswers(db: AppDatabase, round: RoundRef): EarlierAnswer[] {
  const docs = db
    .select({ id: sourceDocuments.id, title: sourceDocuments.title, roundId: sourceDocuments.roundId, interviewDate: sourceDocuments.interviewDate, extraction: sourceDocuments.extraction, roundName: interviewRounds.name, roundDate: interviewRounds.date, createdAt: sourceDocuments.createdAt })
    .from(sourceDocuments)
    .leftJoin(interviewRounds, eq(sourceDocuments.roundId, interviewRounds.id))
    .where(and(eq(sourceDocuments.roleId, round.roleId), inArray(sourceDocuments.kind, ["transcript", "notes"]), isNotNull(sourceDocuments.extraction)))
    .all()
    .map((d) => ({ ...d, date: d.roundDate ?? d.interviewDate }))
    // Not this interview's own transcript, and nothing dated after it.
    .filter((d) => d.roundId !== round.id && (d.date === null || d.date <= round.date))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.createdAt.getTime() - a.createdAt.getTime());
  return docs.flatMap((d) =>
    (d.extraction?.questions ?? [])
      .filter((q) => q.answer.trim().length > 0)
      .map((q) => ({ round: d.roundName ?? d.title, date: d.date, question: q.question, answer: q.answer })),
  );
}

/** Every generated research run saved for the company that found something, newest first. */
function savedResearch(db: AppDatabase, companyId: string): { research: SheetResearch; at: Date }[] {
  return db
    .select({ research: cheatSheets.research, at: cheatSheets.researchAt })
    .from(cheatSheets)
    .innerJoin(interviewRounds, eq(cheatSheets.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .where(and(eq(roles.companyId, companyId), isNotNull(cheatSheets.research), isNotNull(cheatSheets.researchAt)))
    .orderBy(desc(cheatSheets.researchAt))
    .all()
    // A search that found nothing is never worth reusing.
    .flatMap((r) => (r.research && r.at && r.research.items.length > 0 ? [{ research: r.research, at: r.at }] : []));
}

/**
 * The newest generated research for the company, as one round sees it: the
 * company statements, plus the statements about the interviewers and their
 * org only when they were researched for these interviewers (`key`).
 * `covered` says whether they were, so the caller knows to top up.
 */
function latestResearch(db: AppDatabase, companyId: string, key: string, freshAfter: number = 0): { research: SheetResearch; at: Date; covered: boolean } | null {
  const saved = savedResearch(db, companyId).filter((r) => r.at.getTime() >= freshAfter);
  // A top-up for added sections is saved under the time of the research it extends: of the newest runs, take the one that covers most.
  const newest = saved.filter((r) => r.at.getTime() === saved[0]?.at.getTime()).sort((a, b) => (b.research.extras?.length ?? 0) - (a.research.extras?.length ?? 0))[0];
  if (!newest) return null;
  const same = key ? saved.find((r) => r.research.orgKey === key) : undefined;
  return { research: mergeOrgResearch(newest.research, same?.research ?? null, key), at: newest.at, covered: !key || same !== undefined };
}

/** The interviewers as research is told about them: name and public role, never contact details. */
export function researchPeople(people: readonly SheetInterviewer[]): ResearchPerson[] {
  return people.map((p) => ({ name: p.name, title: p.title, role: p.role, currentRole: wholeRole(p.profile?.roles[0]) }));
}

/** A profile role as stored, or null when it was cut short (it ends in "…"). */
function wholeRole(role: string | undefined): string | null {
  const t = role?.trim();
  return t && !isClipped(t) ? t : null;
}

/** The added sheet sections a brief section already covers, matched on the section's title. */
const BRIEF_COVERS: Record<string, RegExp> = {
  competitors: /competitor/i,
  customers: /customer|case stud/i,
  compliance: /regulat|complian|legal/i,
  stack: /tech stack|technology|engineering/i,
};
/** Most lines taken from one brief section, so a long section never crowds out the rest. */
const BRIEF_LINES_PER_SECTION = 14;
const BRIEF_URLS_PER_LINE = 12;

export interface BriefResearch {
  research: SheetResearch;
  /** When the brief was written. */
  at: Date;
  /** The brief sections it draws on, by title. */
  sections: string[];
}

/**
 * The company's research brief as sheet research, with no search: every
 * section of the newest brief and of what Dig deeper added to it, less the
 * ones the job keeps out of cheat sheets (`off`). Each line names its section
 * and carries the pages its part of the brief cites. A section about
 * competitors, customers, regulation or the tech stack counts as covering the
 * matching added sheet section, so that one is not searched again. Null when
 * there is no brief or it cites no page.
 */
export function briefResearch(db: AppDatabase, companyId: string | null, off: readonly string[] = []): BriefResearch | null {
  const brief = latestBrief(db, companyId);
  if (!brief) return null;
  const parts = latestBriefSections(brief);
  const skip = new Set(cleanOff(off, parts.sections));
  const cited = (list: readonly { title: string; url: string; cited?: boolean }[]) => normalizeSources(list.filter((x) => x.cited ?? true)).sources;
  const own = cited(brief.sources);
  const perPart = [own, ...brief.additions.map((a) => cited(a.sources))];
  const { sources } = normalizeSources(perPart.flat(), MAX_RESEARCH_SOURCES);
  const known = new Set(sources.map((x) => x.url));
  const items: SheetResearch["items"] = [];
  const used: string[] = [];
  const covers = new Set<string>();
  for (const sec of parts.sections) {
    if (skip.has(sec.key)) continue;
    const urls = ((perPart[sec.part]?.length ? perPart[sec.part] : own) ?? []).map((x) => x.url).filter((u) => known.has(u)).slice(0, BRIEF_URLS_PER_LINE);
    if (!urls.length) continue;
    const lines = sec.body
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim())
      .filter((l) => l.length >= 12 && !l.startsWith("#"))
      .slice(0, BRIEF_LINES_PER_SECTION);
    if (!lines.length) continue;
    used.push(sec.title);
    for (const line of lines) items.push({ text: clip(`${sec.title}: ${line}`, 400), urls });
    if (lines.length >= 2) for (const [key, re] of Object.entries(BRIEF_COVERS)) if (re.test(sec.title)) covers.add(key);
  }
  if (!items.length) return null;
  const stamp = [brief.id, brief.additions.length, [...skip].sort().join(",")].join(":");
  return {
    research: { items: items.slice(0, MAX_RESEARCH_ITEMS), sources, searchCount: 0, brief: stamp, ...(covers.size ? { extras: [...covers] } : {}) },
    at: brief.fetchedAt,
    sections: used,
  };
}

/** The brief sections a job keeps out of its cheat sheets. */
export function sheetOffFor(db: AppDatabase, roleId: string): string[] {
  return db.select({ s: roles.briefSettings }).from(roles).where(eq(roles.id, roleId)).get()?.s?.sheetOff ?? [];
}

/**
 * Research from the app's own data, for "From what's in the app": the newest
 * generated research for the company, else its research brief section by
 * section (less the sections in `off`). Null when there is neither.
 */
export function storedResearch(db: AppDatabase, companyId: string | null, key: string = "", off: readonly string[] = []): { research: SheetResearch; at: Date } | null {
  if (!companyId) return null;
  const onFile = briefResearch(db, companyId, off);
  // Research a sheet took from the brief is only as good as the brief it was taken from: read the brief again instead.
  const generated = latestResearch(db, companyId, key);
  if (generated && (generated.research.brief === undefined || generated.research.brief === onFile?.research.brief)) return { research: generated.research, at: generated.at };
  if (!onFile) return generated ? { research: generated.research, at: generated.at } : null;
  return { research: generated ? mergeOrgResearch(onFile.research, generated.research, key) : onFile.research, at: onFile.at };
}

const PEOPLE_MAX_CHARS = SECTIONS.find((d) => d.key === "people")?.maxChars ?? 300;

/**
 * The people section, built from the interviewers' records rather than by
 * Claude: the factual line (part in the process, headline or title, earlier
 * roles). A part that was cut short upstream is left out, and the line keeps
 * only the whole parts that fit, so it never prints a clipped string.
 */
export function peopleItems(people: readonly SheetInterviewer[]): SheetItem[] {
  return [...profileItems(people), ...sharedItems(people)];
}

/** The people a round's sheet is for, with what each has shared in calls (for the sheet itself, never the prompt). */
function withShared(db: AppDatabase, people: readonly RoundInterviewerView[]): SheetInterviewer[] {
  const shared = detailsForPeople(db, people.map((p) => p.id));
  return people.map(({ id, name, title, role, profile }) => {
    const lines = (shared.get(id) ?? []).map((d) => `${PERSON_DETAIL_LABELS[d.kind]}: ${d.detail}`);
    return lines.length ? { name, title, role, profile, shared: lines } : { name, title, role, profile };
  });
}

/** Up to four lines each person shared in earlier calls, follow-ups first, labeled by kind. A line too long to print whole is left out. */
function sharedItems(people: readonly SheetInterviewer[]): SheetItem[] {
  const many = people.filter((p) => p.shared?.length).length > 1;
  return people.flatMap((p) =>
    (p.shared ?? [])
      .map((line) => {
        const [label = "", ...rest] = line.split(": ");
        const text = rest.join(": ").replace(/\s+/g, " ").trim();
        return { label, text: many ? `${p.name.split(/\s+/)[0]}: ${text}` : text };
      })
      .filter((l) => l.text && l.text.length <= PEOPLE_MAX_CHARS)
      .slice(0, 4)
      .map((l) => item(l.text, { label: l.label })),
  );
}

function profileItems(people: readonly SheetInterviewer[]): SheetItem[] {
  const only = people.length === 1 ? people[0] : undefined;
  if (only?.profile) return personRows(only);
  return people.map((p) => {
    const bits = [p.role, p.profile?.headline || p.title, ...(p.profile?.roles.slice(1, 3) ?? []).map((r) => (isClipped(r) ? null : `before: ${r}`))]
      .map((b) => b?.replace(/\s+/g, " ").trim())
      .filter((b): b is string => Boolean(b) && !isClipped(b ?? ""));
    let line = "";
    for (const bit of bits) {
      const next = line ? `${line} · ${bit}` : bit;
      if (next.length > PEOPLE_MAX_CHARS) break;
      line = next;
    }
    return item(line || "No profile yet", { label: p.name });
  });
}

/**
 * One interviewer with a profile, as labeled rows (Now, Before, Education),
 * the way a hand-built sheet lays out "Who … is". Whole roles only.
 */
function personRows(p: SheetInterviewer): SheetItem[] {
  const roles = (p.profile?.roles ?? []).filter((r) => !isClipped(r) && r.length <= PEOPLE_MAX_CHARS);
  const now = roles[0] ?? [p.profile?.headline, p.title].find((v) => v && !isClipped(v)) ?? "";
  const education = (p.profile?.education ?? []).filter((e) => !isClipped(e)).join("; ");
  const rows = [
    now ? item([p.role, now].filter(Boolean).join(" · "), { label: "Now" }) : null,
    ...roles.slice(1, 4).map((r) => item(r, { label: "Before" })),
    education && education.length <= PEOPLE_MAX_CHARS ? item(education, { label: "Education" }) : null,
  ].filter((r): r is SheetItem => r !== null);
  return rows.length ? rows : [item("No profile yet", { label: p.name })];
}

/** The interviewer a sheet is about, when there is exactly one with a profile: their name goes in the title. */
export function sheetPerson(people: readonly SheetInterviewer[]): string | null {
  return people.length === 1 && people[0]?.profile ? people[0].name : null;
}

/**
 * "Check what you said", checked in code. With nothing from earlier rounds
 * given, there is nothing to check, so any line is dropped. A line that cites
 * a fact as "the verified figure" must print a figure that fact really has;
 * otherwise the citation is removed and the line prints as a fill-in.
 */
export function checkedSaid(lines: readonly SheetItem[], ctx: Pick<SheetContext, "earlierClaims" | "jobBrief" | "verifiedFacts">): SheetItem[] {
  const hasDebriefs = /\[you\] After the /.test(ctx.jobBrief ?? "");
  if (!ctx.earlierClaims.length && !hasDebriefs) return [];
  const factText = new Map(ctx.verifiedFacts.map((f) => [f.id, f.text]));
  return lines.map((it) => {
    const figures = numbersIn(it.text);
    if (!it.factIds.length || !figures.length) return it;
    const backed = new Set(it.factIds.flatMap((id) => numbersIn(factText.get(id) ?? "")));
    return figures.some((n) => backed.has(n)) ? it : { ...it, factIds: [], note: it.note ?? "the verified figure" };
  });
}

// ── Saving ──────────────────────────────────────────────────────────────────

export interface SheetView {
  id: string;
  mode: CheatSheetMode;
  content: CheatSheetContent;
  sources: SheetSource[];
  researchAt: Date | null;
  model: string | null;
  canUndo: boolean;
  updatedAt: Date;
}

export function getSheet(db: AppDatabase, roundId: string): SheetView | null {
  const row = db.select().from(cheatSheets).where(eq(cheatSheets.roundId, roundId)).get();
  if (!row) return null;
  return {
    id: row.id,
    mode: row.mode,
    content: row.content,
    sources: row.sources,
    researchAt: row.researchAt,
    model: row.model,
    canUndo: row.previous !== null,
    updatedAt: row.updatedAt,
  };
}

interface SaveInput {
  mode: CheatSheetMode;
  content: CheatSheetContent;
  sources: SheetSource[];
  research?: SheetResearch | null;
  researchAt?: Date | null;
  model?: string | null;
  /** The new version does not come from the file the sheet has: that file goes with the version Undo brings back. */
  ownFile?: boolean;
}

/** Saves a sheet, keeping the one it replaces as the version Undo goes back to. */
function saveSheet(db: AppDatabase, roundId: string, input: SaveInput): string {
  return db.transaction((tx) => {
    const existing = tx.select().from(cheatSheets).where(eq(cheatSheets.roundId, roundId)).get();
    const values = {
      mode: input.mode,
      content: input.content,
      sources: input.sources,
      research: input.research ?? null,
      researchAt: input.researchAt ?? null,
      model: input.model ?? null,
    };
    if (existing) {
      tx.update(cheatSheets)
        .set({
          ...values,
          ...(input.ownFile ? { originalFileId: null } : {}),
          previous: { mode: existing.mode, content: existing.content, sources: existing.sources, ...(input.ownFile ? { fileId: existing.originalFileId } : {}) },
        })
        .where(eq(cheatSheets.id, existing.id))
        .run();
      return existing.id;
    }
    const roleId = tx.select({ roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()?.roleId ?? null;
    return tx.insert(cheatSheets).values({ roundId, roleId, ...values }).returning({ id: cheatSheets.id }).get().id;
  });
}

/** Caps and the sheet rules, then save. */
function finishAndSave(
  db: AppDatabase,
  roundId: string,
  input: SaveInput,
  strictness: "generated" | "imported",
): { id: string; dropped: number; flagged: number } {
  const checked = checkSheet(db, input, strictness);
  const id = saveSheet(db, roundId, { ...input, content: checked.content, sources: checked.sources });
  return { id, dropped: checked.dropped, flagged: checked.flagged };
}

/** Caps, source renumbering and the sheet rules, without saving. */
function checkSheet(
  db: AppDatabase,
  input: Pick<SaveInput, "content" | "sources">,
  strictness: "generated" | "imported",
): { content: CheatSheetContent; sources: SheetSource[]; dropped: number; flagged: number } {
  const { sources, remap } = normalizeSources(input.sources);
  const remapped: CheatSheetContent = {
    ...input.content,
    sections: Object.fromEntries(
      Object.entries(input.content.sections).map(([k, list]) => [
        k,
        list.map((it) => ({
          ...it,
          sources: it.sources.flatMap((n) => {
            const m = remap(n);
            return m === null ? [] : [m];
          }),
        })),
      ]),
    ),
  };
  const checked = enforceRules(normalizeContent(remapped, sources.length, strictness), verifiedFactIds(db), strictness);
  return { content: checked.content, sources, dropped: checked.dropped, flagged: checked.flagged };
}

// ── The three ways ──────────────────────────────────────────────────────────

export interface BuildOutcome {
  id: string;
  /** Company lines removed for having a number and no source. */
  dropped: number;
  /** Lines marked fill in, unverified or unsourced. */
  flagged: number;
  /** True when research was reused rather than searched again. */
  reusedResearch: boolean;
  /** True when the company research was reused and only the interviewers and their org were searched. */
  toppedUp: boolean;
  /** True when a short search ran for sections the user added that the saved research did not cover. */
  extrasSearched: boolean;
  /** True when the company statements came from the research brief on file instead of a search. */
  fromBrief: boolean;
  /** True when the brief on file was older than RESEARCH_FRESH_DAYS, so a short search ran for what changed since. */
  newsSearched: boolean;
  /** The added sections that came back with no lines, as the page names them. */
  emptyExtras: string[];
  /**
   * Set when the sheet was written with no company research behind it, so its
   * company sections are empty: the web search came back with nothing
   * ("no_research"), or nothing is saved in the app to build from
   * ("no_stored_research").
   */
  warning: BuildWarning | null;
  /** Lines the checks after the build would have the user look at (see cheatsheet/checks.ts). */
  problems: number;
  /** True when the Claude check could not run; the sheet is saved all the same, with code's own checks. */
  checkFailed: boolean;
}

export type BuildWarning = "no_research" | "no_stored_research";

/** What the page says for each warning. */
export const BUILD_WARNINGS: Record<BuildWarning, string> = {
  no_research: "No company research. Run Generate, or add a research brief.",
  no_stored_research: "No company research. Nothing is saved in the app for this company yet: run research with Generate, or add a research brief.",
};

/**
 * Why a built sheet has no company sections, or null when it has some (or was
 * not built here: an imported or attached sheet is the user's own).
 */
export function researchWarning(sheet: { mode: CheatSheetMode; content: CheatSheetContent }): BuildWarning | null {
  if (sheet.mode !== "generate" && sheet.mode !== "app_data") return null;
  if (hasCompanyLines(sheet.content)) return null;
  return sheet.mode === "generate" ? "no_research" : "no_stored_research";
}

/**
 * Generate (web research, reused for a week, then compose) or, with
 * "app_data", compose from stored research only. Throws AiError on Claude failures.
 */
export async function buildSheet(
  db: AppDatabase,
  client: ClaudeClient,
  ref: { roleId: string; roundId: string },
  mode: "generate" | "app_data",
  opts: { refreshResearch?: boolean; now?: Date; extras?: SheetExtras; /** "fresh" searches the web for everything; the default takes the research brief on file first and searches only for what it lacks. */ source?: "brief" | "fresh" } = {},
): Promise<BuildOutcome> {
  const now = opts.now ?? new Date();
  const round = roundRef(db, ref.roleId, ref.roundId);
  // The sections the user added: this build's choice, or with none given (a rebuild from a banner) the ones the sheet already has.
  const before = getSheet(db, ref.roundId)?.content;
  const base = sheetContext(db, round);
  // With no choice made and no sheet yet, a job with a role profile starts from the sections the profile turns on.
  const extras = opts.extras ? normalizeExtras(opts.extras) : before ? normalizeExtras({ keys: before.extras, custom: before.custom }) : (base.profile?.extras ?? normalizeExtras(null));
  const ctx: SheetContext = { ...base, extras };
  let extrasSearched = false;
  let research: SheetResearch = { items: [], sources: [], searchCount: 0 };
  let researchAt: Date | null = null;
  let reusedResearch = false;
  let toppedUp = false;
  let fromBrief = false;
  let newsSearched = false;
  const off = sheetOffFor(db, ref.roleId);
  const people = researchPeople(ctx.interviewers);
  const key = orgKey(people);
  if (mode === "generate") {
    if (!round.company || !round.companyId) throw new SheetError("NO_COMPANY");
    const ask: ResearchAsk = { company: round.company, roleTitle: round.roleTitle, roundName: round.name, people, extras };
    const freshAfter = now.getTime() - RESEARCH_FRESH_DAYS * DAY_MS + 1;
    const onFile = opts.refreshResearch || opts.source === "fresh" ? null : briefResearch(db, round.companyId, off);
    const saved = opts.refreshResearch ? null : latestResearch(db, round.companyId, key, freshAfter);
    // Saved research that was taken from the brief counts only while the brief (and the job's choice of sections) is the same.
    const cached = saved && (saved.research.brief === undefined || saved.research.brief === onFile?.research.brief) ? saved : null;
    if (cached?.covered) {
      research = cached.research;
      researchAt = cached.at;
      reusedResearch = true;
      fromBrief = cached.research.brief !== undefined;
    } else if (cached) {
      // The company research is fresh, but not for these interviewers: search for them and their org only.
      const topUp = await researchOrgForSheet(client, ask);
      research = mergeOrgResearch(cached.research, topUp, key);
      researchAt = cached.at;
      reusedResearch = true;
      toppedUp = true;
      fromBrief = cached.research.brief !== undefined;
    } else if (onFile) {
      // The brief on file is the company research: search only for what it cannot hold.
      research = { ...onFile.research, orgKey: key };
      researchAt = now;
      reusedResearch = true;
      fromBrief = true;
      if (onFile.at.getTime() < freshAfter) {
        const since = localIsoDate(onFile.at);
        const news = await researchExtrasForSheet(client, ask, {
          keys: [],
          custom: { title: "Recent news", ask: `What changed at this company since ${since}: news, launches, funding, leadership changes and layoffs dated after ${since}.` },
        });
        // Only its statements are kept: it covers no added section.
        research = mergeExtraResearch(research, { items: news.items, sources: news.sources, searchCount: news.searchCount });
        newsSearched = true;
      }
      if (key) {
        // Statements about these interviewers and their org: from an earlier sheet for the same people, else a short search.
        const org = saved?.covered ? saved.research : await researchOrgForSheet(client, ask);
        research = mergeOrgResearch(research, org, key);
        toppedUp = !saved?.covered;
      }
    } else {
      const fresh = await researchForSheet(client, ask);
      research = { items: fresh.items, sources: fresh.sources, searchCount: fresh.searchCount, orgKey: key, ...(fresh.extras ? { extras: fresh.extras } : {}) };
      researchAt = now;
    }
    // Reused research was written before these sections were asked for: search for the missing ones only.
    const missing = research.items.length ? uncoveredTopics(research, extras) : [];
    if (missing.length) {
      const need: SheetExtras = { keys: extras.keys.filter((k) => missing.includes(k)), custom: missing.some((t) => t.startsWith(`${CUSTOM_KEY}:`)) ? extras.custom : null };
      research = mergeExtraResearch(research, await researchExtrasForSheet(client, ask, need));
      extrasSearched = true;
    }
  } else {
    const stored = storedResearch(db, round.companyId, key, off);
    if (stored) {
      research = stored.research;
      researchAt = stored.at;
      reusedResearch = true;
    }
  }
  // No research is never passed over quietly: the sheet is still written (the
  // parts about the candidate need none), and the outcome carries a warning.
  const warning: BuildWarning | null = research.items.length ? null : mode === "generate" ? "no_research" : "no_stored_research";
  const composed = await composeSheet(client, ctx, research);
  composed.content.sections.people = peopleItems(ctx.interviewers);
  const person = sheetPerson(ctx.interviewers);
  if (person) composed.content.person = person;
  // The read of an interviewer must rest on their profile: with none uploaded, there is nothing to read.
  if (!ctx.interviewers.some((p) => p.profile)) delete composed.content.sections.read;
  composed.content.sections.said = checkedSaid(composed.content.sections.said ?? [], ctx);
  // A long research run finds more pages than one sheet cites: print only the cited ones.
  const cited = pruneSources(composed.content, composed.sources);
  const saved = finishAndSave(
    db,
    ref.roundId,
    {
      mode,
      content: cited.content,
      sources: cited.sources,
      // An empty search result is not kept, so the next build searches again.
      research: mode === "generate" && research.items.length ? research : null,
      researchAt: research.items.length ? researchAt : null,
      model: composed.model,
    },
    "generated",
  );
  // The check runs after the save, so a sheet that is paid for is never lost to a failed check.
  const stored = db.select({ content: cheatSheets.content }).from(cheatSheets).where(eq(cheatSheets.id, saved.id)).get()?.content;
  const factText = new Map(ctx.verifiedFacts.map((f) => [f.id, f.text]));
  let problems = stored ? codeChecks(stored, factText).length : 0;
  let checkFailed = false;
  if (stored) {
    try {
      const found = await checkSheetWithClaude(client, stored, factText);
      db.update(cheatSheets).set({ content: { ...stored, checks: found.problems } }).where(eq(cheatSheets.id, saved.id)).run();
      problems = mergeProblems(codeChecks(stored, factText), found.problems).length;
    } catch {
      checkFailed = true;
    }
  }
  return { ...saved, reusedResearch, toppedUp, extrasSearched, fromBrief, newsSearched, emptyExtras: stored ? emptyExtras(stored) : [], warning, problems, checkFailed };
}

/** The warnings for a sheet as it stands: what code finds now, plus what the last build's check stored. */
export function sheetProblems(db: AppDatabase, content: CheatSheetContent): SheetProblem[] {
  const ids = [...new Set(Object.values(content.sections).flatMap((list) => list.flatMap((it) => it.factIds)))];
  const rows = ids.length ? db.select({ id: facts.id, text: facts.text }).from(facts).where(inArray(facts.id, ids)).all() : [];
  return mergeProblems(codeChecks(content, new Map(rows.map((f) => [f.id, f.text]))), content.checks ?? []);
}

/**
 * The sheet's second logistics line, from the app's own records only and
 * never sent to Claude: how the round is held, how long, the company's
 * office, and the role's posted pay range when research found one on the
 * company's own posting.
 */
export function sheetLogistics(db: AppDatabase, round: RoundRef): string | null {
  const step = db.select({ format: hiringSteps.format, minutes: hiringSteps.minutes }).from(hiringSteps).where(eq(hiringSteps.interviewRoundId, round.id)).get();
  const role = db.select({ arrangement: roles.workArrangement }).from(roles).where(eq(roles.id, round.roleId)).get();
  const company = round.companyId ? db.select({ hq: companies.hq }).from(companies).where(eq(companies.id, round.companyId)).get() : undefined;
  const format = roundFormatsLabel(step?.format);
  const pay = round.companyId
    ? savedResearch(db, round.companyId)
        .flatMap((r) => r.research.items)
        .find((it) => it.scope === "pay")
    : undefined;
  const bits = [
    format,
    step?.minutes ? `${step.minutes} min` : null,
    company?.hq?.trim() ? `Office: ${company.hq.trim()}` : null,
    role?.arrangement ? ARRANGEMENT_LABELS[role.arrangement] : null,
    pay ? `Posted pay range: ${pay.text}` : null,
  ].filter(Boolean);
  return bits.length ? bits.join(" · ") : null;
}

export const IMPORT_EXTENSIONS = [".html", ".htm", ".md", ".markdown", ".txt", ".json", ".pdf"] as const;
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

export interface ImportOutcome extends BuildOutcome {
  format: ParsedSheet["format"] | "sorted";
  unsorted: number;
  /** The file to keep with the sheet: the upload, or long pasted text the layout could not hold. */
  original: SheetFile | null;
  /** Too long for the one-page layout, so it opens as the file. */
  long: boolean;
}

interface SheetFile {
  fileName: string;
  data: Buffer;
}

/**
 * Brings a sheet back: the claude.ai reply pasted in, or a saved HTML, PDF,
 * Markdown or text file. Read on this computer; only when the text has no
 * sections (a PDF, say) and the user ticks the box is it sent to Claude to be
 * sorted, word for word. Imported lines are flagged, not removed.
 */
export async function importSheet(
  db: AppDatabase,
  ref: { roleId: string; roundId: string },
  /** `title` names the sheet; blank keeps the name it had, or the interview's. */
  input: { text?: string | null; file?: { fileName: string; data: Buffer } | null; title?: string | null },
  sorter: ClaudeClient | null,
): Promise<ImportOutcome> {
  roundRef(db, ref.roleId, ref.roundId);
  const read = await readSheetInput(db, input, sorter);
  // A reply to the prompt pack answers for the sections the user had added: their choice, and their own section's title, stay with the sheet.
  const before = getSheet(db, ref.roundId)?.content;
  const content: CheatSheetContent = { ...read.parsed.content, ...(before?.extras ? { extras: before.extras } : {}), ...(before?.custom ? { custom: before.custom } : {}) };
  const saved = finishAndSave(db, ref.roundId, { mode: "prompt_pack", content, sources: read.parsed.sources, model: read.model, ownFile: true }, "imported");
  const title = input.title?.trim();
  if (title) db.update(cheatSheets).set({ title: clip(title, 160) }).where(eq(cheatSheets.id, saved.id)).run();
  return { ...saved, flagged: opensAsFile(content) ? 0 : saved.flagged, reusedResearch: false, toppedUp: false, extrasSearched: false, fromBrief: false, newsSearched: false, emptyExtras: [], warning: null, problems: 0, checkFailed: false, format: read.format, unsorted: read.parsed.content.sections.other?.length ?? 0, original: read.original, long: opensAsFile(content) };
}

async function fileText(data: Buffer, name: string): Promise<string> {
  return name.toLowerCase().endsWith(".pdf") ? (await extractDocumentText(data, name)).text : data.toString("utf8");
}

/** Reads pasted text or an uploaded file into sheet sections, with Claude sorting it only when asked and needed. */
async function readSheetInput(
  db: AppDatabase,
  input: { text?: string | null; file?: { fileName: string; data: Buffer } | null },
  sorter: ClaudeClient | null,
): Promise<{ parsed: Pick<ParsedSheet, "content" | "sources">; format: ImportOutcome["format"]; model: string | null; original: SheetFile | null }> {
  let text = input.text?.trim() ?? "";
  if (!text && input.file) {
    const name = input.file.fileName.toLowerCase();
    if (!IMPORT_EXTENSIONS.some((e) => name.endsWith(e))) throw new SheetImportError("Use an .html, .pdf, .md, .txt or .json file.");
    if (input.file.data.byteLength > MAX_IMPORT_FILE_BYTES) throw fileTooBig(input.file.data.byteLength, MAX_IMPORT_FILE_BYTES);
    text = await fileText(input.file.data, input.file.fileName);
  }
  const factIds = [...verifiedFactIds(db)];
  const read = parseSheetText(text, factIds);
  let parsed: Pick<ParsedSheet, "content" | "sources" | "lines"> = read;
  let format: ImportOutcome["format"] = read.format;
  let model: string | null = null;
  const sectioned = Object.keys(parsed.content.sections).filter((k) => k !== "other").length;
  // Text too long to send whole is not sent at all: sorting part of it would lose the rest.
  if (sorter && !read.fileOnly && read.format !== "json" && read.readable.length <= MAX_SORT_INPUT_CHARS && (sectioned === 0 || read.unsorted > 5)) {
    const sorted = await sortSheetText(sorter, read.readable);
    const again = parseSheetText(`\`\`\`json\n${JSON.stringify(sorted.json)}\n\`\`\``, factIds);
    parsed = { ...again, sources: again.sources.length ? again.sources : parsed.sources };
    format = "sorted";
    model = sorted.model;
  }
  if (read.format === "json" && !read.fileOnly) return { parsed, format, model, original: input.file ?? null };
  const kept = Object.values(parsed.content.sections).reduce((n, list) => n + list.length, 0);
  const content: CheatSheetContent = { ...parsed.content, imported: { lines: parsed.lines, kept, scripts: read.scripts, chars: read.readable.length, ...(read.fileOnly ? { fileOnly: read.fileOnly } : {}) } };
  const pasted = read.fileOnly || kept < parsed.lines ? { fileName: read.format === "html" ? "Pasted sheet.html" : "Pasted sheet.txt", data: Buffer.from(text, "utf8") } : null;
  return { parsed: { content, sources: parsed.sources }, format, model, original: input.text?.trim() ? pasted : (input.file ?? null) };
}

// ── Editing ─────────────────────────────────────────────────────────────────

export const sheetEditSchema = z.object({
  headline: z.string().max(400).default(""),
  pills: z.string().max(400).default(""),
  sections: z.record(z.string(), z.string().max(20_000)),
});

/** One line per item, as the editor shows them: "label :: text", or just the text. */
export function itemsToLines(list: readonly SheetItem[]): string {
  return list.map((it) => (it.label ? `${it.label} :: ${it.text}` : it.text)).join("\n");
}

/**
 * Saves the user's edits. Lines left as they were keep their facts, sources
 * and marks; changed or new lines are the user's own words and carry no
 * mark. The rules do not run again: the user is the author here.
 */
export function saveSheetEdits(db: AppDatabase, ref: { roleId: string; roundId: string }, input: z.input<typeof sheetEditSchema>): void {
  roundRef(db, ref.roleId, ref.roundId);
  const sheet = getSheet(db, ref.roundId);
  if (!sheet) throw new SheetError("NO_SHEET");
  const content = applyEdits(sheet, input);
  saveSheet(db, ref.roundId, { mode: sheet.mode, content, sources: sheet.sources, ...researchOf(db, ref.roundId), model: sheet.model });
}

function applyEdits(sheet: Pick<SheetView, "content" | "sources">, input: z.input<typeof sheetEditSchema>): CheatSheetContent {
  const edit = sheetEditSchema.parse(input);
  const sections: Record<string, SheetItem[]> = {};
  for (const def of [...SECTIONS, OTHER_SECTION]) {
    const raw = edit.sections[def.key];
    const before = sheet.content.sections[def.key] ?? [];
    if (raw === undefined) {
      if (before.length) sections[def.key] = before;
      continue;
    }
    const kept = new Map(before.map((it) => [(it.label ? `${it.label} :: ${it.text}` : it.text).trim(), it]));
    const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
    sections[def.key] = lines.map((line) => {
      const same = kept.get(line);
      if (same) return same;
      const pair = /^(.{1,120}?)\s*::\s*(.*)$/.exec(line);
      return pair ? item((pair[2] ?? "").trim(), { label: (pair[1] ?? "").trim() }) : item(line);
    });
  }
  return normalizeContent(
    {
      headline: edit.headline,
      pills: edit.pills.split(/[,·]/).map((p) => p.trim()).filter(Boolean),
      sections,
      planKind: sheet.content.planKind,
      planTitle: sheet.content.planTitle,
      focus: sheet.content.focus,
      person: sheet.content.person,
      extras: sheet.content.extras,
      custom: sheet.content.custom,
      imported: sheet.content.imported,
    },
    sheet.sources.length,
  );
}

function researchOf(db: AppDatabase, roundId: string): { research: SheetResearch | null; researchAt: Date | null } {
  const row = db.select({ research: cheatSheets.research, at: cheatSheets.researchAt }).from(cheatSheets).where(eq(cheatSheets.roundId, roundId)).get();
  return { research: row?.research ?? null, researchAt: row?.at ?? null };
}

/** Goes back to the version before the last build, import or edit. */
export function undoSheet(db: AppDatabase, ref: { roleId: string; roundId: string }): void {
  roundRef(db, ref.roleId, ref.roundId);
  const row = db.select().from(cheatSheets).where(eq(cheatSheets.roundId, ref.roundId)).get();
  if (!row?.previous) throw new SheetError("NOTHING_TO_UNDO");
  db.update(cheatSheets).set(swapVersions(row, row.previous)).where(eq(cheatSheets.id, row.id)).run();
}

type SheetRow = typeof cheatSheets.$inferSelect;

/** Undo: the version before comes back, with the file it had, and the one now takes its place. */
function swapVersions(row: SheetRow, previous: NonNullable<SheetRow["previous"]>) {
  const { fileId, ...before } = previous;
  const now = { mode: row.mode, content: row.content, sources: row.sources };
  return fileId === undefined ? { ...before, previous: now } : { ...before, originalFileId: fileId, previous: { ...now, fileId: row.originalFileId } };
}

/** Deletes the sheet. Returns its original file's id, for the caller to remove from the vault. */
export function deleteSheet(db: AppDatabase, ref: { roleId: string; roundId: string }): string | null {
  roundRef(db, ref.roleId, ref.roundId);
  const row = db.select({ fileId: cheatSheets.originalFileId }).from(cheatSheets).where(eq(cheatSheets.roundId, ref.roundId)).get();
  db.delete(cheatSheets).where(eq(cheatSheets.roundId, ref.roundId)).run();
  return row?.fileId ?? null;
}

// ── Saving parts back into the app ──────────────────────────────────────────

export const saveBackSchema = z.object({
  questions: z.array(z.number().int().min(0).max(50)).max(50).default([]),
  answers: z.array(z.number().int().min(0).max(50)).max(50).default([]),
  ask: z.boolean().default(false),
  company: z.boolean().default(false),
  /**
   * Expected questions the user chose to file under a bank question they
   * already have (picked from the look-alikes shown), by position on the sheet.
   * Others are added as new questions unless the bank has the same wording.
   */
  into: z.array(z.object({ index: z.number().int().min(0).max(50), questionId: z.string().trim().min(1).max(64) })).max(50).default([]),
});

/** Bank questions shown as look-alikes next to each expected question, best first; same wording scores 1. */
export function saveBackMatches(db: DbExecutor, labels: readonly string[]): DuplicateMatch[][] {
  const bank = db
    .select({ id: questions.id, text: questions.text })
    .from(questions)
    .where(and(isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .all();
  return labels.map((label) => (label.trim() ? findSimilar(label, bank, { limit: 3 }) : []));
}

export interface SaveBackOutcome {
  questions: number;
  answers: number;
  /** Answers skipped because the question already has a best answer. */
  answersSkipped: number;
  ask: number;
  company: number;
}

const sourceTag = (it: SheetItem, sources: readonly SheetSource[]) =>
  it.sources.length ? ` (${it.sources.map((n) => sources[n]?.url).filter(Boolean).join(", ")})` : "";

/**
 * Copies what the user ticks into the rest of the app: expected questions
 * into the bank (tagged with this job), their answer outlines into the Library
 * as drafts, questions to ask into the interview's notes, and sourced company
 * lines into the company's research notes. Nothing is copied unasked.
 */
export function saveSheetParts(db: AppDatabase, ref: { roleId: string; roundId: string }, input: z.input<typeof saveBackSchema>, today = localIsoDate(new Date())): SaveBackOutcome {
  const round = roundRef(db, ref.roleId, ref.roundId);
  const picks = saveBackSchema.parse(input);
  const sheet = getSheet(db, ref.roundId);
  if (!sheet) throw new SheetError("NO_SHEET");
  const expected = sheet.content.sections.expected ?? [];
  const verified = verifiedFactIds(db);
  return db.transaction((tx) => {
    const out: SaveBackOutcome = { questions: 0, answers: 0, answersSkipped: 0, ask: 0, company: 0 };
    const chosen = new Map(picks.into.map((p) => [p.index, p.questionId]));
    const questionIdFor = (text: string, index: number) => {
      const pickedId = chosen.get(index);
      if (pickedId && tx.select({ id: questions.id }).from(questions).where(eq(questions.id, pickedId)).get()) return pickedId;
      // The same text may be a linked wording: use the question it belongs to.
      const existing = tx.select({ id: questions.id, canonicalId: questions.canonicalId }).from(questions).where(eq(questions.text, text)).get();
      return existing?.canonicalId ?? existing?.id ?? tx.insert(questions).values({ text, category: "behavioral", isSynthetic: true }).returning({ id: questions.id }).get().id;
    };
    const tagged = new Set<string>();
    for (const i of new Set([...picks.questions, ...picks.answers])) {
      const it = expected[i];
      const text = it?.label.trim();
      if (!it || !text) continue;
      const questionId = questionIdFor(clip(text, 400), i);
      if (picks.questions.includes(i) && !tagged.has(questionId)) {
        tx.insert(questionSources).values({ questionId, roleId: round.roleId, context: `Expected on the cheat sheet for the ${round.name}`.slice(0, 500) }).run();
        inheritJobRegions(tx, questionId, round.roleId);
        tagged.add(questionId);
        out.questions += 1;
      }
      if (picks.answers.includes(i) && it.text.trim()) {
        const factIds = it.factIds.filter((f) => verified.has(f));
        const sentence: CitedSentence = { text: it.text, factIds, gap: factIds.length ? null : (it.note ?? "the detail only you can supply"), framing: false };
        if (saveSheetDraft(tx, { questionId, methodology: "classic" }, [sentence])) out.answers += 1;
        else out.answersSkipped += 1;
      }
    }
    if (picks.ask) {
      const asks = (sheet.content.sections.ask ?? []).map((it) => `- ${it.text}`);
      if (asks.length) {
        const notes = [round.notes?.trim(), `Questions to ask (from the cheat sheet, ${today}):`, ...asks].filter(Boolean).join("\n").slice(0, 4000);
        tx.update(interviewRounds).set({ notes }).where(eq(interviewRounds.id, round.id)).run();
        out.ask = asks.length;
      }
    }
    if (picks.company && round.companyId) {
      const lines = (["snapshot", "news", "sells", "rivals"] as const).flatMap((k) =>
        (sheet.content.sections[k] ?? []).filter((it) => it.sources.length).map((it) => `- ${it.label ? `${it.label}: ` : ""}${it.text}${sourceTag(it, sheet.sources)}`),
      );
      if (lines.length) {
        const company = tx.select({ notes: companies.notes }).from(companies).where(eq(companies.id, round.companyId)).get();
        const notes = [company?.notes?.trim(), `From the cheat sheet for the ${round.name} (${today}):`, ...lines].filter(Boolean).join("\n").slice(0, 20_000);
        tx.update(companies).set({ notes }).where(eq(companies.id, round.companyId)).run();
        out.company = lines.length;
      }
    }
    return out;
  });
}

/** Rounds of a job that have a sheet, for the job page. */
export interface SheetIndexRow {
  /** Null for an interview that has no sheet yet. */
  sheetId: string | null;
  /** Null for a sheet attached to a job or company, not an interview. */
  roundId: string | null;
  roleId: string | null;
  companyId: string | null;
  company: string | null;
  companyIcon: string | null;
  companyColor: string | null;
  /** The job title, or null for a sheet tied to a company only. */
  title: string | null;
  /** The interview's name, or an attached sheet's own title. */
  name: string;
  /** The name given to an interview's own sheet when it was attached; null when it goes by the interview's name. */
  sheetName: string | null;
  /** YYYY-MM-DD; for an attached sheet with no meeting date, the day it was attached. */
  date: string;
  time: string | null;
  interviewers: string[];
  /** The same people with their ids and company, for linking to their cards. */
  people: { id: string; name: string; companyId: string | null }[];
  /** Where the sheet opens (or is built, for an interview without one). */
  href: string;
  sheet: { mode: CheatSheetMode; updatedAt: Date; marked: number; shortened: boolean } | null;
  /**
   * The round of the job's hiring process this belongs to: the interview's
   * round for an interview, or the round an attached sheet was put on.
   */
  step: SheetStepRef | null;
  /**
   * The job is no longer active: closed, or its offer was answered. A sheet
   * tied to a company only counts as closed when the company has jobs and
   * every one of them is closed. Closed sheets leave the active lists.
   */
  jobClosed: boolean;
  /**
   * For an interview with no sheet of its own: the newest one attached to the
   * round it was booked as. Such an interview is not waiting for a sheet.
   */
  roundSheet: RoundSheet | null;
}

/** A sheet attached to a round of the hiring process rather than to its interview. */
export interface RoundSheet {
  id: string;
  title: string;
  href: string;
  updatedAt: Date;
}

/** An interview nobody has given a sheet yet, directly or through its round. */
export function lacksSheet(row: Pick<SheetIndexRow, "roundId" | "sheet" | "roundSheet">): boolean {
  return row.roundId !== null && !row.sheet && !row.roundSheet;
}

/** The newest sheet attached to the round an interview was booked as, or null. */
export function roundSheetFor(db: DbExecutor, roundId: string): RoundSheet | null {
  const row = db
    .select({ id: cheatSheets.id, title: cheatSheets.title, updatedAt: cheatSheets.updatedAt })
    .from(cheatSheets)
    .innerJoin(hiringSteps, eq(hiringSteps.id, cheatSheets.hiringStepId))
    .where(and(eq(hiringSteps.interviewRoundId, roundId), isNull(cheatSheets.roundId)))
    .orderBy(desc(cheatSheets.updatedAt))
    .get();
  return row ? { id: row.id, title: row.title || "Cheat sheet", href: `/cheat-sheets/${row.id}`, updatedAt: row.updatedAt } : null;
}

/** A job is no longer active once it is closed or its offer has an answer. */
export function isJobClosed(stage: JobStage, outcome: JobOutcome | null): boolean {
  return stage === "closed" || outcome !== null;
}

/** A round of a job's hiring process, as a sheet refers to it. */
export interface SheetStepRef {
  id: string;
  /** 1 for the first round, counting skipped ones, as the Rounds section numbers them. */
  number: number;
  name: string;
  /** The round catalog key, or null for a round the user named themselves. */
  kind?: string | null;
}

/**
 * The rounds of one job (or of every job), numbered as the Rounds section
 * numbers them, by id, plus which interview each was booked as.
 */
export function stepRefs(db: DbExecutor, roleId?: string): { byId: Map<string, SheetStepRef & { roleId: string }>; byInterview: Map<string, SheetStepRef> } {
  const rows = db
    .select({ id: hiringSteps.id, roleId: hiringSteps.roleId, name: hiringSteps.name, kind: hiringSteps.kind, interviewRoundId: hiringSteps.interviewRoundId })
    .from(hiringSteps)
    .where(roleId ? eq(hiringSteps.roleId, roleId) : undefined)
    .orderBy(hiringSteps.roleId, hiringSteps.position)
    .all();
  const byId = new Map<string, SheetStepRef & { roleId: string }>();
  const byInterview = new Map<string, SheetStepRef>();
  const counts = new Map<string, number>();
  for (const r of rows) {
    const number = (counts.get(r.roleId) ?? 0) + 1;
    counts.set(r.roleId, number);
    const ref = { id: r.id, number, name: r.name, kind: r.kind };
    byId.set(r.id, { ...ref, roleId: r.roleId });
    if (r.interviewRoundId) byInterview.set(r.interviewRoundId, ref);
  }
  return { byId, byInterview };
}

/** "Round 2: Technical interview". */
export function stepLabel(step: SheetStepRef): string {
  return `Round ${step.number}: ${step.name}`;
}

/**
 * Every interview with its cheat sheet, if it has one, plus the sheets the
 * user attached to a job or a company. For one job (`roleId`) that is the
 * job's interviews, sheets attached to the job, and sheets attached to its
 * company with no job. Sorted by date, newest first; the caller splits
 * upcoming from past.
 */
export function sheetIndex(db: AppDatabase, opts: { roleId?: string } = {}): SheetIndexRow[] {
  const rounds = db
    .select({
      roundId: interviewRounds.id,
      roleId: interviewRounds.roleId,
      name: interviewRounds.name,
      date: interviewRounds.date,
      time: interviewRounds.time,
      title: roles.title,
      stage: roles.stage,
      outcome: roles.outcome,
      companyId: companies.id,
      company: companies.name,
      companyIcon: companies.icon,
      companyColor: companies.color,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(roles.id, interviewRounds.roleId))
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(opts.roleId ? eq(interviewRounds.roleId, opts.roleId) : undefined)
    .all();
  const ids = rounds.map((r) => r.roundId);
  const steps = stepRefs(db, opts.roleId);
  const summary = (r: { mode: CheatSheetMode; content: CheatSheetContent; updatedAt: Date }) => ({ mode: r.mode, updatedAt: r.updatedAt, marked: markedLines(r.content), shortened: Boolean(r.content.imported?.shortened) });
  const sheets = new Map(
    ids.length
      ? db
          .select({ id: cheatSheets.id, roundId: cheatSheets.roundId, title: cheatSheets.title, mode: cheatSheets.mode, content: cheatSheets.content, updatedAt: cheatSheets.updatedAt })
          .from(cheatSheets)
          .where(inArray(cheatSheets.roundId, ids))
          .all()
          .map((r) => [r.roundId ?? "", { id: r.id, title: r.title, ...summary(r) }])
      : [],
  );
  const people = new Map<string, { id: string; name: string; companyId: string | null }[]>();
  if (ids.length) {
    for (const p of db
      .select({ roundId: roundInterviewers.roundId, id: interviewers.id, name: interviewers.name, companyId: interviewers.companyId })
      .from(roundInterviewers)
      .innerJoin(interviewers, eq(interviewers.id, roundInterviewers.interviewerId))
      .where(inArray(roundInterviewers.roundId, ids))
      .all()) {
      people.set(p.roundId, [...(people.get(p.roundId) ?? []), { id: p.id, name: p.name, companyId: p.companyId }]);
    }
  }
  const fromRounds: SheetIndexRow[] = rounds.map(({ stage, outcome, ...r }) => {
    const sheet = sheets.get(r.roundId);
    return {
      ...r,
      jobClosed: isJobClosed(stage, outcome),
      sheetId: sheet?.id ?? null,
      sheetName: sheet?.title || null,
      interviewers: (people.get(r.roundId) ?? []).map((p) => p.name),
      people: people.get(r.roundId) ?? [],
      href: `/jobs/${r.roleId}/sheet/${r.roundId}`,
      sheet: sheet ? { mode: sheet.mode, updatedAt: sheet.updatedAt, marked: sheet.marked, shortened: sheet.shortened } : null,
      step: steps.byInterview.get(r.roundId) ?? null,
      roundSheet: null,
    };
  });

  let attachedWhere = isNull(cheatSheets.roundId);
  if (opts.roleId) {
    const companyId = db.select({ companyId: roles.companyId }).from(roles).where(eq(roles.id, opts.roleId)).get()?.companyId ?? null;
    const scope = companyId ? or(eq(cheatSheets.roleId, opts.roleId), and(isNull(cheatSheets.roleId), eq(cheatSheets.companyId, companyId))) : eq(cheatSheets.roleId, opts.roleId);
    attachedWhere = and(attachedWhere, scope) ?? attachedWhere;
  }
  const attached: SheetIndexRow[] = db
    .select({
      id: cheatSheets.id,
      roleId: cheatSheets.roleId,
      hiringStepId: cheatSheets.hiringStepId,
      title: cheatSheets.title,
      meetingDate: cheatSheets.meetingDate,
      mode: cheatSheets.mode,
      content: cheatSheets.content,
      createdAt: cheatSheets.createdAt,
      updatedAt: cheatSheets.updatedAt,
      jobTitle: roles.title,
      jobStage: roles.stage,
      jobOutcome: roles.outcome,
      companyId: companies.id,
      company: companies.name,
      companyIcon: companies.icon,
      companyColor: companies.color,
    })
    .from(cheatSheets)
    .leftJoin(roles, eq(roles.id, cheatSheets.roleId))
    .leftJoin(companies, eq(companies.id, sql`coalesce(${roles.companyId}, ${cheatSheets.companyId})`))
    .where(attachedWhere)
    .all()
    .map((r) => ({
      sheetId: r.id,
      roundId: null,
      roleId: r.roleId,
      companyId: r.companyId,
      company: r.company,
      companyIcon: r.companyIcon,
      companyColor: r.companyColor,
      title: r.jobTitle,
      name: r.title || "Cheat sheet",
      sheetName: null,
      date: r.meetingDate ?? localIsoDate(r.createdAt),
      time: null,
      interviewers: [],
      people: [],
      href: `/cheat-sheets/${r.id}`,
      sheet: summary(r),
      step: stepOf(steps.byId, r.hiringStepId),
      jobClosed: r.jobStage ? isJobClosed(r.jobStage, r.jobOutcome) : companyClosed(r.companyId),
      roundSheet: null,
    }));
  const byStep = new Map<string, RoundSheet>();
  for (const r of attached) {
    if (!r.step || !r.sheetId || !r.sheet) continue;
    const newest = byStep.get(r.step.id);
    if (!newest || r.sheet.updatedAt > newest.updatedAt) byStep.set(r.step.id, { id: r.sheetId, title: r.name, href: r.href, updatedAt: r.sheet.updatedAt });
  }
  for (const r of fromRounds) if (!r.sheet && r.step) r.roundSheet = byStep.get(r.step.id) ?? null;
  return [...fromRounds, ...attached].sort((a, b) => (b.date + (b.time ?? "")).localeCompare(a.date + (a.time ?? "")));

  /** A company-only sheet is closed when the company has jobs and none is still active. */
  function companyClosed(companyId: string | null): boolean {
    if (!companyId) return false;
    const jobs = db.select({ stage: roles.stage, outcome: roles.outcome }).from(roles).where(eq(roles.companyId, companyId)).all();
    return jobs.length > 0 && jobs.every((j) => isJobClosed(j.stage, j.outcome));
  }
}

function stepOf(byId: Map<string, SheetStepRef & { roleId: string }>, id: string | null): SheetStepRef | null {
  const s = id ? byId.get(id) : undefined;
  return s ? { id: s.id, number: s.number, name: s.name, kind: s.kind ?? null } : null;
}

// ── Sheets you attach ───────────────────────────────────────────────────────

export const attachSheetSchema = z.object({
  title: z.string().trim().max(160).default(""),
  meetingDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01")
    .nullish()
    .or(z.literal("").transform(() => null)),
  /** Tie to this job. */
  roleId: z.string().trim().nullish(),
  /** Or, with no job, tie to this company (created if new). */
  company: z.string().trim().max(160).nullish(),
  /** A round of the job's hiring process; the job comes from the round. */
  hiringStepId: z.string().trim().nullish(),
});
export type AttachSheetInput = z.input<typeof attachSheetSchema>;

export class AttachError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachError";
  }
}

type Tie = { roleId: string | null; companyId: string | null; hiringStepId: string | null };

function resolveTie(db: AppDatabase, input: { roleId?: string | null; company?: string | null; hiringStepId?: string | null }): Tie {
  if (input.hiringStepId) {
    const step = db.select({ id: hiringSteps.id, roleId: hiringSteps.roleId }).from(hiringSteps).where(eq(hiringSteps.id, input.hiringStepId)).get();
    if (!step) throw new AttachError("That round no longer exists.");
    if (input.roleId && input.roleId !== step.roleId) throw new AttachError("Pick one of this job's rounds.");
    return { roleId: step.roleId, companyId: null, hiringStepId: step.id };
  }
  return { ...resolveJobOrCompany(db, input), hiringStepId: null };
}

function resolveJobOrCompany(db: AppDatabase, input: { roleId?: string | null; company?: string | null }): { roleId: string | null; companyId: string | null } {
  if (input.roleId) {
    const role = db.select({ id: roles.id }).from(roles).where(eq(roles.id, input.roleId)).get();
    if (!role) throw new AttachError("That job no longer exists.");
    return { roleId: role.id, companyId: null };
  }
  const companyId = upsertCompany(db, input.company || null);
  if (!companyId) throw new AttachError("Choose a job, or type the company the sheet is for.");
  return { roleId: null, companyId };
}

const ORIGINAL_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".htm": "text/html",
  ".pdf": "application/pdf",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
};

/**
 * Keeps the uploaded file, encrypted, so the sheet can also be viewed as it
 * was made. Replaces (and removes) any original the sheet had.
 */
export async function keepOriginal(ctx: UnlockedContext, sheetId: string, file: { fileName: string; data: Buffer }): Promise<void> {
  const { db } = ctx.database;
  const ext = Object.keys(ORIGINAL_TYPES).find((e) => file.fileName.toLowerCase().endsWith(e));
  if (!ext) return;
  const before = db.select({ fileId: cheatSheets.originalFileId }).from(cheatSheets).where(eq(cheatSheets.id, sheetId)).get();
  if (!before) throw new SheetError("NO_SHEET");
  const stored = await ctx.files.put(file.data);
  try {
    db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({ id: stored.id, originalName: file.fileName.slice(0, 200), mimeType: ORIGINAL_TYPES[ext] ?? "application/octet-stream", sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
        .run();
      tx.update(cheatSheets).set({ originalFileId: stored.id }).where(eq(cheatSheets.id, sheetId)).run();
      if (before.fileId) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, before.fileId)).run();
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
  if (before.fileId) await ctx.files.remove(before.fileId).catch(() => undefined);
}

/**
 * Attaches a sheet made elsewhere (an earlier meeting, one built by hand) to
 * a job or a company, with no interview. Read the same lenient way as an
 * import: lines not backed by a verified fact or a source are flagged, not
 * dropped, and nothing is rewritten.
 */
export async function attachSheet(
  ctx: UnlockedContext,
  input: AttachSheetInput,
  source: { text?: string | null; file?: { fileName: string; data: Buffer } | null },
  sorter: ClaudeClient | null,
): Promise<{ id: string; flagged: number; format: ImportOutcome["format"] }> {
  const { db } = ctx.database;
  const data = attachSheetSchema.parse(input);
  if (!source.text?.trim() && !source.file) throw new SheetImportError("Upload the sheet or paste its text.");
  const tie = resolveTie(db, data);
  const read = await readSheetInput(db, source, sorter);
  const checked = checkSheet(db, { content: read.parsed.content, sources: read.parsed.sources }, "imported");
  const fallbackTitle = source.file ? source.file.fileName.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " ").trim() : "";
  const id = db
    .insert(cheatSheets)
    .values({
      roundId: null,
      ...tie,
      title: clip(data.title || fallbackTitle || checked.content.headline || "Cheat sheet", 160),
      meetingDate: data.meetingDate ?? null,
      mode: "attached",
      content: checked.content,
      sources: checked.sources,
      model: read.model,
    })
    .returning({ id: cheatSheets.id })
    .get().id;
  if (read.original) await keepOriginal(ctx, id, read.original);
  return { id, flagged: opensAsFile(checked.content) ? 0 : checked.flagged, format: read.format };
}

export interface AttachedSheetView extends SheetView {
  roundId: string | null;
  roleId: string | null;
  companyId: string | null;
  company: string | null;
  /** The company's id whether the sheet is tied to it directly or through its job, for links. */
  companyPageId: string | null;
  jobTitle: string | null;
  /** The round it is attached to directly, if any. */
  step: SheetStepRef | null;
  title: string;
  meetingDate: string | null;
  original: { name: string; mimeType: string } | null;
}

/** Any sheet by its id, with what it is tied to. */
export function getSheetById(db: AppDatabase, sheetId: string): AttachedSheetView | null {
  const row = db
    .select({ sheet: cheatSheets, jobTitle: roles.title, company: companies.name, companyPageId: companies.id, fileName: encryptedFiles.originalName, mimeType: encryptedFiles.mimeType })
    .from(cheatSheets)
    .leftJoin(roles, eq(roles.id, cheatSheets.roleId))
    .leftJoin(companies, eq(companies.id, sql`coalesce(${roles.companyId}, ${cheatSheets.companyId})`))
    .leftJoin(encryptedFiles, eq(encryptedFiles.id, cheatSheets.originalFileId))
    .where(eq(cheatSheets.id, sheetId))
    .get();
  if (!row) return null;
  const s = row.sheet;
  return {
    id: s.id,
    mode: s.mode,
    content: s.content,
    sources: s.sources,
    researchAt: s.researchAt,
    model: s.model,
    canUndo: s.previous !== null,
    updatedAt: s.updatedAt,
    roundId: s.roundId,
    roleId: s.roleId,
    companyId: s.companyId,
    company: row.company,
    companyPageId: row.companyPageId,
    jobTitle: row.jobTitle,
    step: s.roleId ? stepOf(stepRefs(db, s.roleId).byId, s.hiringStepId) : null,
    title: s.title || "Cheat sheet",
    meetingDate: s.meetingDate,
    original: s.originalFileId && row.fileName ? { name: row.fileName, mimeType: row.mimeType ?? "application/octet-stream" } : null,
  };
}

/** The original file, decrypted, for viewing. */
export async function readOriginal(ctx: UnlockedContext, sheetId: string): Promise<{ data: Buffer; name: string; mimeType: string } | null> {
  const row = ctx.database.db
    .select({ fileId: encryptedFiles.id, name: encryptedFiles.originalName, mimeType: encryptedFiles.mimeType })
    .from(cheatSheets)
    .innerJoin(encryptedFiles, eq(encryptedFiles.id, cheatSheets.originalFileId))
    .where(eq(cheatSheets.id, sheetId))
    .get();
  if (!row) return null;
  return { data: await ctx.files.read(row.fileId), name: row.name, mimeType: row.mimeType };
}

/** How much text shortening this sheet would send, or null when there is no file or no text to shorten. */
export async function shortenSize(ctx: UnlockedContext, sheet: { id: string; content: CheatSheetContent }): Promise<{ chars: number; tooLong: boolean } | null> {
  if (!opensAsFile(sheet.content) || sheet.content.imported?.fileOnly === "no_text") return null;
  let chars = sheet.content.imported?.chars;
  if (chars === undefined) {
    // Attached before the size was kept.
    const file = await readOriginal(ctx, sheet.id);
    if (!file) return null;
    chars = parseSheetText(await fileText(file.data, file.name), []).readable.length;
  }
  return { chars, tooLong: chars > MAX_SHORTEN_INPUT_CHARS };
}

/**
 * Replaces a long sheet's sections with a one-page version the AI makes from
 * its file. The file stays with the sheet and Undo brings the sheet back as it
 * was. Works for an attached sheet and for an interview's own.
 */
export async function shortenSheet(ctx: UnlockedContext, sheetId: string, client: ClaudeClient): Promise<{ lines: number; kept: number; dropped: number }> {
  const { db } = ctx.database;
  const fileIdOf = () => db.select({ fileId: cheatSheets.originalFileId }).from(cheatSheets).where(eq(cheatSheets.id, sheetId)).get()?.fileId ?? null;
  const fileId = fileIdOf();
  const file = await readOriginal(ctx, sheetId);
  if (!file) throw new SheetImportError("This sheet has no file to shorten. Nothing was sent.");
  const read = parseSheetText(await fileText(file.data, file.name), []);
  if (read.fileOnly === "no_text") throw new SheetImportError("This file has almost no text of its own, so there is nothing to shorten. Nothing was sent.");
  if (read.readable.length > MAX_SHORTEN_INPUT_CHARS) {
    throw new SheetImportError(`This sheet has ${read.readable.length.toLocaleString("en-US")} characters of text, over the ${MAX_SHORTEN_INPUT_CHARS.toLocaleString("en-US")} that can be shortened at once. Nothing was sent.`);
  }
  const short = await shortenSheetText(client, read.readable, read.sources);
  const pruned = pruneSources(short.content, read.sources);
  const checked = checkSheet(db, pruned, "imported");
  const kept = Object.values(checked.content.sections).reduce((n, list) => n + list.length, 0);
  if (!kept) throw new SheetImportError("The AI sent back nothing that could be used, so the sheet was left as it was. Try again, or pick another model in Settings.");
  const row = db.select().from(cheatSheets).where(eq(cheatSheets.id, sheetId)).get();
  // Deleted, or given another file, while the AI was working.
  if (!row || row.originalFileId !== fileId) throw new SheetImportError("The sheet was deleted or replaced while the AI was working, so the short version was not saved.");
  const content: CheatSheetContent = {
    ...checked.content,
    ...(row.content.extras ? { extras: row.content.extras } : {}),
    ...(row.content.custom ? { custom: row.content.custom } : {}),
    imported: { lines: read.lines, kept, scripts: read.scripts, chars: read.readable.length, shortened: short.model },
  };
  db.update(cheatSheets)
    .set({ content, sources: checked.sources, previous: { mode: row.mode, content: row.content, sources: row.sources } })
    .where(eq(cheatSheets.id, sheetId))
    .run();
  return { lines: read.lines, kept, dropped: short.dropped };
}

function attachedRow(db: AppDatabase, sheetId: string) {
  const row = db.select().from(cheatSheets).where(and(eq(cheatSheets.id, sheetId), isNull(cheatSheets.roundId))).get();
  if (!row) throw new SheetError("NO_SHEET");
  return row;
}

export function editAttachedSheet(db: AppDatabase, sheetId: string, input: z.input<typeof sheetEditSchema>): void {
  const row = attachedRow(db, sheetId);
  const content = applyEdits({ content: row.content, sources: row.sources }, input);
  db.update(cheatSheets)
    .set({ content, previous: { mode: row.mode, content: row.content, sources: row.sources } })
    .where(eq(cheatSheets.id, sheetId))
    .run();
}

export function undoAttachedSheet(db: AppDatabase, sheetId: string): void {
  const row = attachedRow(db, sheetId);
  if (!row.previous) throw new SheetError("NOTHING_TO_UNDO");
  db.update(cheatSheets).set(swapVersions(row, row.previous)).where(eq(cheatSheets.id, sheetId)).run();
}

/** Changes an attached sheet's title, date, or the job or company it is tied to. */
export function retieSheet(db: AppDatabase, sheetId: string, input: AttachSheetInput): void {
  attachedRow(db, sheetId);
  const data = attachSheetSchema.parse(input);
  const tie = resolveTie(db, data);
  db.update(cheatSheets)
    .set({ ...tie, ...(data.title ? { title: clip(data.title, 160) } : {}), meetingDate: data.meetingDate ?? null })
    .where(eq(cheatSheets.id, sheetId))
    .run();
}

/**
 * Moves an attached sheet onto one of its job's interviews, where it becomes
 * that interview's sheet. If the interview already has one, that sheet is
 * replaced and kept as the version Undo goes back to (its original file, if
 * any, is dropped). Returns the interview's job and the file to discard.
 */
export function moveSheetToRound(db: AppDatabase, sheetId: string, roundId: string): { roleId: string; roundId: string } {
  const row = attachedRow(db, sheetId);
  const round = db.select({ id: interviewRounds.id, roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) throw new SheetError("ROUND_NOT_FOUND");
  if (row.roleId !== round.roleId) throw new AttachError("Pick one of this sheet's job's interviews. Tie it to that job first if it's another one.");
  return db.transaction((tx) => {
    const existing = tx.select().from(cheatSheets).where(eq(cheatSheets.roundId, roundId)).get();
    if (!existing) {
      // The interview's round comes with the interview, so a direct round tie is dropped.
      tx.update(cheatSheets).set({ roundId, roleId: round.roleId, companyId: null, hiringStepId: null }).where(eq(cheatSheets.id, sheetId)).run();
      return { roleId: round.roleId, roundId };
    }
    tx.delete(cheatSheets).where(eq(cheatSheets.id, sheetId)).run();
    tx.update(cheatSheets)
      .set({
        title: row.title,
        mode: row.mode,
        content: row.content,
        sources: row.sources,
        research: null,
        researchAt: null,
        model: row.model,
        originalFileId: row.originalFileId,
        previous: { mode: existing.mode, content: existing.content, sources: existing.sources, fileId: existing.originalFileId },
      })
      .where(eq(cheatSheets.id, existing.id))
      .run();
    return { roleId: round.roleId, roundId };
  });
}

/**
 * Replaces any sheet, an interview's own or an attached one, with a newer
 * version from a file or pasted text. It stays where it is: same name, round
 * and date. The version it replaces is kept, with its file, for one Undo.
 */
export async function replaceSheet(
  ctx: UnlockedContext,
  sheetId: string,
  source: { text?: string | null; file?: SheetFile | null },
  sorter: ClaudeClient | null,
): Promise<{ flagged: number; format: ImportOutcome["format"] }> {
  const { db } = ctx.database;
  const find = () => {
    const row = db.select().from(cheatSheets).where(eq(cheatSheets.id, sheetId)).get();
    if (!row) throw new SheetError("NO_SHEET");
    return row;
  };
  const found = find();
  if (!source.text?.trim() && !source.file) throw new SheetImportError("Upload the new version or paste its text.");
  return withSheetFiles(ctx, { sheetId }, async () => {
    if (found.roundId && found.roleId) {
      const out = await importSheet(db, { roleId: found.roleId, roundId: found.roundId }, source, sorter);
      if (out.original) await keepOriginal(ctx, out.id, out.original);
      return { flagged: out.flagged, format: out.format };
    }
    const read = await readSheetInput(db, source, sorter);
    const checked = checkSheet(db, { content: read.parsed.content, sources: read.parsed.sources }, "imported");
    // Read again: sorting with AI takes a while, and the sheet may have been edited or deleted meanwhile.
    const row = find();
    const content: CheatSheetContent = {
      ...checked.content,
      ...(row.content.extras ? { extras: row.content.extras } : {}),
      ...(row.content.custom ? { custom: row.content.custom } : {}),
    };
    db.update(cheatSheets)
      .set({
        content,
        sources: checked.sources,
        model: read.model,
        originalFileId: null,
        previous: { mode: row.mode, content: row.content, sources: row.sources, fileId: row.originalFileId },
      })
      .where(eq(cheatSheets.id, sheetId))
      .run();
    if (read.original) await keepOriginal(ctx, sheetId, read.original);
    return { flagged: opensAsFile(content) ? 0 : checked.flagged, format: read.format };
  });
}

/**
 * Runs a change to one sheet, then removes from the vault any file the sheet
 * had (its own, or its Undo version's) that no sheet uses any more.
 */
export async function withSheetFiles<T>(ctx: UnlockedContext, at: { sheetId: string } | { roundId: string }, change: () => T | Promise<T>): Promise<T> {
  const { db } = ctx.database;
  const fileIds = (rows: Pick<SheetRow, "originalFileId" | "previous">[]) => rows.flatMap((r) => [r.originalFileId, r.previous?.fileId]).filter((id): id is string => Boolean(id));
  const columns = { originalFileId: cheatSheets.originalFileId, previous: cheatSheets.previous };
  const had = fileIds(
    db
      .select(columns)
      .from(cheatSheets)
      .where("sheetId" in at ? eq(cheatSheets.id, at.sheetId) : eq(cheatSheets.roundId, at.roundId))
      .all(),
  );
  try {
    return await change();
  } finally {
    if (had.length) {
      const used = new Set(fileIds(db.select(columns).from(cheatSheets).all()));
      for (const id of had) if (!used.has(id)) await discardOriginal(ctx, id);
    }
  }
}

/** Puts back the version before the last change of any sheet, with the file it had. A second undo brings the newer one back. */
export async function undoAnySheet(ctx: UnlockedContext, sheetId: string): Promise<void> {
  const { db } = ctx.database;
  await withSheetFiles(ctx, { sheetId }, () => {
    const row = db.select().from(cheatSheets).where(eq(cheatSheets.id, sheetId)).get();
    if (!row) throw new SheetError("NO_SHEET");
    if (!row.previous) throw new SheetError("NOTHING_TO_UNDO");
    db.update(cheatSheets).set(swapVersions(row, row.previous)).where(eq(cheatSheets.id, sheetId)).run();
  });
}

/** Deletes any sheet, an interview's own or an attached one, with its files. */
export async function deleteAnySheet(ctx: UnlockedContext, sheetId: string): Promise<void> {
  const { db } = ctx.database;
  await withSheetFiles(ctx, { sheetId }, () => {
    if (!db.delete(cheatSheets).where(eq(cheatSheets.id, sheetId)).run().changes) throw new SheetError("NO_SHEET");
  });
}

/** Deletes an attached sheet and its files. */
export async function deleteAttachedSheet(ctx: UnlockedContext, sheetId: string): Promise<void> {
  attachedRow(ctx.database.db, sheetId);
  await deleteAnySheet(ctx, sheetId);
}

/** Removes a deleted sheet's original file from the vault and its record. */
export async function discardOriginal(ctx: UnlockedContext, fileId: string | null): Promise<void> {
  if (!fileId) return;
  ctx.database.db.delete(encryptedFiles).where(eq(encryptedFiles.id, fileId)).run();
  await ctx.files.remove(fileId).catch(() => undefined);
}

export { SheetImportError };
