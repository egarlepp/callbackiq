import { and, asc, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  askedBack,
  askQuestions,
  cheatSheets,
  companies,
  hiringSteps,
  interviewers,
  interviewRounds,
  roles,
  roundInterviewers,
  type AskQuestionOrigin,
} from "../db/schema";
import { askLines } from "../jobs/run-of-show";
import { DEFAULT_ROUNDS } from "./bank";
import { DEFAULT_INTERVIEWER_ROLES } from "./jobs";
import {
  contentTokens,
  normalizeText,
  rankSimilar,
  type MatchLevel,
} from "./similar";
import { pausedInterviewIds } from "./paused-rounds";

/*
 * Questions to ask: the user's own library of questions for the interviewer,
 * tagged by the kind of job, the company, who to ask and when in the process.
 * Interviews pick from it (suggestions ranked by those tags) and record what
 * the interviewer said back. Nothing here calls Claude.
 */

export const MAX_ASK_QUESTIONS = 500;
/** Same cap as the interview page's list (askLines). */
export const MAX_ASK_PER_INTERVIEW = 12;
export const MAX_SUGGESTIONS = 10;

const tagList = z
  .array(z.string().trim().max(120))
  .max(30)
  .transform((a) => {
    const seen = new Map<string, string>();
    for (const t of a)
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    return [...seen.values()];
  });

export const askQuestionSchema = z.object({
  text: z.string().trim().min(5, "Write the question you would ask").max(300),
  why: z
    .string()
    .trim()
    .max(1000)
    .transform((t) => t || null)
    .nullish()
    .transform((t) => t ?? null),
  theme: z
    .string()
    .trim()
    .max(120)
    .transform((t) => t || null)
    .nullish()
    .transform((t) => t ?? null),
  roleTags: tagList.default([]),
  companyId: z
    .string()
    .trim()
    .max(64)
    .transform((t) => t || null)
    .nullish()
    .transform((t) => t ?? null),
  audiences: tagList.default([]),
  stages: tagList.default([]),
});
export type AskQuestionInput = z.input<typeof askQuestionSchema>;

export type AskQuestionRow = typeof askQuestions.$inferSelect;

export interface AskedRecord {
  /** The asked_back row. */
  id: string;
  roundId: string;
  roleId: string;
  roundName: string;
  date: string;
  jobTitle: string;
  company: string | null;
  answer: string | null;
  answeredBy: string | null;
  /** Marked as an answer worth reusing. */
  useful: boolean;
}

export interface AskQuestionView extends AskQuestionRow {
  company: string | null;
  /** Interviews it was asked in, newest first. */
  asked: AskedRecord[];
}

export class AskLibraryError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "FULL"
      | "COMPANY_NOT_FOUND"
      | "ROUND_NOT_FOUND"
      | "INTERVIEW_FULL",
    message: string,
  ) {
    super(message);
    this.name = "AskLibraryError";
  }
}

function checkCompany(db: DbExecutor, companyId: string | null): void {
  if (
    companyId &&
    !db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .get()
  ) {
    throw new AskLibraryError(
      "COMPANY_NOT_FOUND",
      "That company no longer exists.",
    );
  }
}

// ── Library CRUD ────────────────────────────────────────────────────────────

export function addAskQuestion(
  db: DbExecutor,
  input: AskQuestionInput,
  origin: AskQuestionOrigin = "mine",
): string {
  const valid = askQuestionSchema.parse(input);
  checkCompany(db, valid.companyId);
  if (
    db.select({ id: askQuestions.id }).from(askQuestions).all().length >=
    MAX_ASK_QUESTIONS
  ) {
    throw new AskLibraryError(
      "FULL",
      `You can keep up to ${MAX_ASK_QUESTIONS} questions to ask.`,
    );
  }
  return db
    .insert(askQuestions)
    .values({ ...valid, origin })
    .returning({ id: askQuestions.id })
    .get().id;
}

export function updateAskQuestion(
  db: DbExecutor,
  id: string,
  input: AskQuestionInput,
): void {
  const valid = askQuestionSchema.parse(input);
  checkCompany(db, valid.companyId);
  const res = db
    .update(askQuestions)
    .set(valid)
    .where(eq(askQuestions.id, id))
    .run();
  if (res.changes === 0)
    throw new AskLibraryError(
      "NOT_FOUND",
      "That question is no longer in your library.",
    );
}

export function deleteAskQuestions(
  db: DbExecutor,
  ids: readonly string[],
): number {
  if (!ids.length) return 0;
  return db
    .delete(askQuestions)
    .where(inArray(askQuestions.id, [...new Set(ids)]))
    .run().changes;
}

export function getAskQuestion(
  db: DbExecutor,
  id: string,
): AskQuestionRow | null {
  return (
    db.select().from(askQuestions).where(eq(askQuestions.id, id)).get() ?? null
  );
}

/** Changes to apply to many questions at once. "keep" leaves a field alone. */
export const bulkAskTagSchema = z.object({
  ids: z
    .array(z.string().trim().min(1).max(64))
    .min(1, "Tick at least one question")
    .max(MAX_ASK_QUESTIONS),
  theme: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("keep") }),
    z.object({
      mode: z.literal("set"),
      value: z.string().trim().min(1).max(120),
    }),
    z.object({ mode: z.literal("clear") }),
  ]),
  company: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("keep") }),
    z.object({
      mode: z.literal("set"),
      value: z.string().trim().min(1).max(64),
    }),
    z.object({ mode: z.literal("any") }),
  ]),
  addStages: tagList.default([]),
  addAudiences: tagList.default([]),
  addRoles: tagList.default([]),
});

const mergeTags = (have: readonly string[], add: readonly string[]) => {
  const keys = new Set(have.map((t) => t.toLowerCase()));
  return [...have, ...add.filter((t) => !keys.has(t.toLowerCase()))];
};

/** Tags many questions in one transaction. Returns how many changed. */
export function bulkTagAskQuestions(
  db: AppDatabase,
  input: z.input<typeof bulkAskTagSchema>,
): number {
  const valid = bulkAskTagSchema.parse(input);
  if (valid.company.mode === "set") checkCompany(db, valid.company.value);
  return db.transaction((tx) => {
    const rows = tx
      .select()
      .from(askQuestions)
      .where(inArray(askQuestions.id, [...new Set(valid.ids)]))
      .all();
    for (const r of rows) {
      tx.update(askQuestions)
        .set({
          theme:
            valid.theme.mode === "keep"
              ? r.theme
              : valid.theme.mode === "set"
                ? valid.theme.value
                : null,
          companyId:
            valid.company.mode === "keep"
              ? r.companyId
              : valid.company.mode === "set"
                ? valid.company.value
                : null,
          stages: mergeTags(r.stages, valid.addStages),
          audiences: mergeTags(r.audiences, valid.addAudiences),
          roleTags: mergeTags(r.roleTags, valid.addRoles),
        })
        .where(eq(askQuestions.id, r.id))
        .run();
    }
    return rows.length;
  });
}

// ── Reading the library ─────────────────────────────────────────────────────

function askedRecords(
  db: DbExecutor,
  askQuestionIds: readonly string[] | null,
): Map<string, AskedRecord[]> {
  const out = new Map<string, AskedRecord[]>();
  const rows = db
    .select({
      askQuestionId: askedBack.askQuestionId,
      id: askedBack.id,
      roundId: askedBack.roundId,
      answer: askedBack.answer,
      answeredBy: askedBack.answeredBy,
      useful: askedBack.useful,
      roleId: interviewRounds.roleId,
      roundName: interviewRounds.name,
      date: interviewRounds.date,
      jobTitle: roles.title,
      company: companies.name,
    })
    .from(askedBack)
    .innerJoin(interviewRounds, eq(interviewRounds.id, askedBack.roundId))
    .innerJoin(roles, eq(roles.id, interviewRounds.roleId))
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(
      askQuestionIds
        ? inArray(askedBack.askQuestionId, [...askQuestionIds])
        : isNotNull(askedBack.askQuestionId),
    )
    .orderBy(desc(interviewRounds.date))
    .all();
  for (const r of rows) {
    if (!r.askQuestionId) continue;
    const { askQuestionId, ...rec } = r;
    out.set(askQuestionId, [...(out.get(askQuestionId) ?? []), rec]);
  }
  return out;
}

export interface AskFilters {
  q?: string;
  companyId?: string;
  /** "any": only questions for any company. */
  company?: "any";
  stage?: string;
  audience?: string;
  role?: string;
  theme?: string;
  /** never: not asked in any interview; asked: asked at least once; useful: has an answer marked useful. */
  asked?: AskedFilter;
  origin?: AskQuestionOrigin;
}

export const ASKED_FILTERS = ["never", "asked", "useful"] as const;
export type AskedFilter = (typeof ASKED_FILTERS)[number];
export const parseAskedFilter = (
  v: string | undefined,
): AskedFilter | undefined =>
  (ASKED_FILTERS as readonly string[]).includes(v ?? "")
    ? (v as AskedFilter)
    : undefined;

/** Whether a question passes the Asked filter. */
export function matchesAsked(
  q: Pick<AskQuestionView, "asked">,
  filter: AskedFilter | undefined,
): boolean {
  if (!filter) return true;
  if (filter === "never") return q.asked.length === 0;
  if (filter === "asked") return q.asked.length > 0;
  return q.asked.some((a) => a.useful);
}

const hasTag = (tags: readonly string[], want: string) =>
  tags.some((t) => t.toLowerCase() === want.toLowerCase());

/** The library, oldest first, with where each question was asked. */
export function listAskQuestions(
  db: AppDatabase,
  filters: AskFilters = {},
): AskQuestionView[] {
  const rows = db
    .select({ q: askQuestions, company: companies.name })
    .from(askQuestions)
    .leftJoin(companies, eq(companies.id, askQuestions.companyId))
    .orderBy(asc(askQuestions.createdAt))
    .all();
  const asked = askedRecords(db, null);
  const words = filters.q
    ? normalizeText(filters.q).split(" ").filter(Boolean)
    : [];
  return rows
    .map(({ q, company }) => ({ ...q, company, asked: asked.get(q.id) ?? [] }))
    .filter((q) => {
      if (filters.company === "any" && q.companyId) return false;
      if (filters.companyId && q.companyId !== filters.companyId) return false;
      if (filters.stage && !hasTag(q.stages, filters.stage)) return false;
      if (filters.audience && !hasTag(q.audiences, filters.audience))
        return false;
      if (filters.role && !hasTag(q.roleTags, filters.role)) return false;
      if (
        filters.theme &&
        (q.theme ?? "").toLowerCase() !== filters.theme.toLowerCase()
      )
        return false;
      if (filters.origin && q.origin !== filters.origin) return false;
      if (!matchesAsked(q, filters.asked)) return false;
      if (words.length) {
        const hay = normalizeText(
          `${q.text} ${q.why ?? ""} ${q.theme ?? ""} ${q.asked.map((a) => a.answer ?? "").join(" ")}`,
        );
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
}

const uniqueCi = (values: readonly (string | null | undefined)[]) => {
  const seen = new Map<string, string>();
  for (const v of values) {
    const t = v?.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()];
};

/** Values to offer in the tag pickers: built-in ones first, then everything in use. */
export function askTagChoices(db: AppDatabase) {
  const lib = db
    .select({
      roleTags: askQuestions.roleTags,
      audiences: askQuestions.audiences,
      stages: askQuestions.stages,
      theme: askQuestions.theme,
    })
    .from(askQuestions)
    .all();
  const roundNames = db
    .selectDistinct({ name: interviewRounds.name })
    .from(interviewRounds)
    .all()
    .map((r) => r.name);
  const people = db
    .select({ role: interviewers.interviewRole, title: interviewers.title })
    .from(interviewers)
    .all();
  const jobTitles = db
    .selectDistinct({ title: roles.title })
    .from(roles)
    .all()
    .map((r) => r.title);
  return {
    stages: uniqueCi([
      ...DEFAULT_ROUNDS,
      ...lib.flatMap((l) => l.stages),
      ...roundNames.sort((a, b) => a.localeCompare(b)),
    ]),
    audiences: uniqueCi([
      ...DEFAULT_INTERVIEWER_ROLES,
      "Executive",
      ...people.map((p) => p.role).sort(),
      ...lib.flatMap((l) => l.audiences),
      ...people.map((p) => p.title).sort(),
    ]),
    roles: uniqueCi([
      ...jobTitles.sort((a, b) => a.localeCompare(b)),
      ...lib.flatMap((l) => l.roleTags),
    ]),
    themes: uniqueCi([...STARTER_THEMES, ...lib.map((l) => l.theme)]),
    companies: db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .orderBy(asc(companies.name))
      .all(),
  };
}

// ── Matching a question to an interview ─────────────────────────────────────

/** Words that say nothing about which interview it is. */
const GENERIC = new Set([
  "round",
  "interview",
  "call",
  "meeting",
  "chat",
  "session",
  "the",
  "with",
  "and",
  "of",
  "1",
  "2",
  "3",
]);

/** Other words that mean an interviewer type, so "Executive" fits a "VP Sales". */
const AUDIENCE_WORDS: Record<string, readonly string[]> = {
  executive: [
    "vp",
    "vice",
    "president",
    "chief",
    "ceo",
    "cro",
    "cto",
    "coo",
    "cfo",
    "cmo",
    "cpo",
    "svp",
    "evp",
    "founder",
    "cofounder",
    "gm",
    "executive",
  ],
  recruiter: [
    "recruiter",
    "recruiting",
    "talent",
    "sourcer",
    "recruitment",
    "ta",
  ],
  peer: ["peer"],
};

const tagTokens = (s: string) =>
  new Set(
    normalizeText(s)
      .split(" ")
      .filter((w) => w && !GENERIC.has(w)),
  );

/**
 * Whether a tag such as "Hiring manager round" names the same thing as a
 * value such as "Hiring manager": every remaining word of one is in the other.
 */
export function tagMatches(tag: string, value: string): boolean {
  const a = tagTokens(tag);
  const b = tagTokens(value);
  if (!a.size || !b.size) return false;
  const inB = [...a].every((w) => b.has(w));
  const inA = [...b].every((w) => a.has(w));
  if (inB || inA) return true;
  const words = AUDIENCE_WORDS[normalizeText(tag)];
  return words ? words.some((w) => b.has(w)) : false;
}

/** Job-kind tags are looser: most content words of the tag appear in the job title. */
export function roleTagMatches(tag: string, jobTitle: string): boolean {
  if (tagMatches(tag, jobTitle)) return true;
  const a = contentTokens(tag);
  const b = contentTokens(jobTitle);
  if (!a.size) return false;
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared / a.size >= 0.6;
}

export interface InterviewMatchContext {
  companyId: string | null;
  company: string | null;
  jobTitle: string;
  roundName: string;
  /** Each interviewer's role, title and LinkedIn headline. */
  people: readonly {
    name: string;
    role: string | null;
    title: string | null;
    headline?: string | null;
  }[];
}

export interface AskSuggestion {
  question: AskQuestionView;
  score: number;
  /** Why it fits, such as "For Northwind Ledger" or "Fits a Recruiter screen". */
  reasons: string[];
  /** Interviews at this job where it was already asked. */
  askedHere: AskedRecord[];
}

/**
 * How well a library question fits an interview. Null when it is tied to
 * another company. A matching tag adds to the score; a tag list that does
 * not match costs a little, so untagged questions rank between the two.
 */
export function scoreAskQuestion(
  q: Pick<AskQuestionView, "companyId" | "roleTags" | "stages" | "audiences">,
  ctx: InterviewMatchContext,
): { score: number; reasons: string[] } | null {
  if (q.companyId && q.companyId !== ctx.companyId) return null;
  let score = 0;
  const reasons: string[] = [];
  if (q.companyId) {
    score += 3;
    reasons.push(`For ${ctx.company ?? "this company"}`);
  }
  if (q.stages.length) {
    const hit = q.stages.find((s) => tagMatches(s, ctx.roundName));
    score += hit ? 2 : -1;
    if (hit) reasons.push(`When: ${hit}`);
  }
  if (q.audiences.length) {
    let hit: { tag: string; person: string } | null = null;
    for (const tag of q.audiences) {
      for (const p of ctx.people) {
        if (
          [p.role, p.title, p.headline].some((v) => v && tagMatches(tag, v))
        ) {
          hit = { tag, person: p.name };
          break;
        }
      }
      if (hit) break;
    }
    score += hit ? 2 : ctx.people.length ? -1 : 0;
    if (hit) reasons.push(`Ask ${hit.person} (${hit.tag})`);
  }
  if (q.roleTags.length) {
    const hit = q.roleTags.find((r) => roleTagMatches(r, ctx.jobTitle));
    score += hit ? 1 : -1;
    if (hit) reasons.push(`Suits ${hit}`);
  }
  if (!reasons.length) reasons.push("Fits any interview");
  return { score, reasons };
}

/** Library questions for an interview, best first, leaving out ones already on its list. */
export function suggestAskQuestions(
  db: AppDatabase,
  roleId: string,
  roundId: string,
  onList: readonly string[],
  limit = MAX_SUGGESTIONS,
): AskSuggestion[] {
  const ctx = interviewContext(db, roleId, roundId);
  const listed = new Set(onList.map(normalizeText));
  const jobRounds = new Set(
    db
      .select({ id: interviewRounds.id })
      .from(interviewRounds)
      .where(eq(interviewRounds.roleId, roleId))
      .all()
      .map((r) => r.id),
  );
  const out: AskSuggestion[] = [];
  for (const q of listAskQuestions(db)) {
    if (listed.has(normalizeText(q.text))) continue;
    const s = scoreAskQuestion(q, ctx);
    if (!s) continue;
    const askedHere = q.asked.filter(
      (a) => jobRounds.has(a.roundId) && a.roundId !== roundId,
    );
    out.push({
      question: q,
      score: s.score - (askedHere.length ? 3 : 0),
      reasons: s.reasons,
      askedHere,
    });
  }
  return out
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.question.createdAt.getTime() - b.question.createdAt.getTime(),
    )
    .slice(0, limit);
}

export function interviewContext(
  db: DbExecutor,
  roleId: string,
  roundId: string,
): InterviewMatchContext {
  const row = db
    .select({
      name: interviewRounds.name,
      jobTitle: roles.title,
      companyId: roles.companyId,
      company: companies.name,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(roles.id, interviewRounds.roleId))
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(
      and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId)),
    )
    .get();
  if (!row)
    throw new AskLibraryError(
      "ROUND_NOT_FOUND",
      "That interview was not found for this job.",
    );
  const people = db
    .select({
      name: interviewers.name,
      role: interviewers.interviewRole,
      title: interviewers.title,
      profile: interviewers.profile,
    })
    .from(roundInterviewers)
    .innerJoin(
      interviewers,
      eq(interviewers.id, roundInterviewers.interviewerId),
    )
    .where(eq(roundInterviewers.roundId, roundId))
    .all()
    .map((p) => ({
      name: p.name,
      role: p.role,
      title: p.title,
      headline: p.profile?.headline ?? null,
    }));
  return {
    companyId: row.companyId,
    company: row.company,
    jobTitle: row.jobTitle,
    roundName: row.name,
    people,
  };
}

// ── Interview list <-> library ──────────────────────────────────────────────

/**
 * Puts library questions on an interview's list, after what is there. When
 * the interview has no list of its own yet, it starts from `current` (the
 * cheat sheet's questions the page shows), so nothing shown disappears.
 */
export function addAskToInterview(
  db: AppDatabase,
  roleId: string,
  roundId: string,
  ids: readonly string[],
  current: readonly string[],
): number {
  interviewContext(db, roleId, roundId);
  if (!ids.length) return 0;
  const picked = db
    .select({ id: askQuestions.id, text: askQuestions.text })
    .from(askQuestions)
    .where(inArray(askQuestions.id, [...new Set(ids)]))
    .all();
  const order = new Map(ids.map((id, i) => [id, i]));
  picked.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const before = askLines(current.join("\n"), MAX_ASK_PER_INTERVIEW);
  const merged = askLines(
    [...before, ...picked.map((p) => p.text)].join("\n"),
    1000,
  );
  if (merged.length > MAX_ASK_PER_INTERVIEW) {
    throw new AskLibraryError(
      "INTERVIEW_FULL",
      `An interview holds up to ${MAX_ASK_PER_INTERVIEW} questions to ask. Remove some first, or pick fewer.`,
    );
  }
  db.update(interviewRounds)
    .set({ askQuestions: merged })
    .where(eq(interviewRounds.id, roundId))
    .run();
  return merged.length - before.length;
}

export interface UnsavedAsk {
  text: string;
  /** A library question worded like it, when there is one. */
  like: { id: string; text: string; level: MatchLevel } | null;
}

/** The interview's questions that are not in the library word for word, with the nearest look-alike. */
export function unsavedAsks(
  db: DbExecutor,
  lines: readonly string[],
): UnsavedAsk[] {
  const lib = db
    .select({ id: askQuestions.id, text: askQuestions.text })
    .from(askQuestions)
    .all();
  const out: UnsavedAsk[] = [];
  for (const text of lines) {
    const best = rankSimilar(text, lib, (l) => l.text, { limit: 1 })[0];
    if (best?.level === "same") continue;
    out.push({
      text,
      like: best
        ? { id: best.item.id, text: best.item.text, level: best.level }
        : null,
    });
  }
  return out;
}

/**
 * Saves some of an interview's questions to the library, tagged with where
 * they were used: the company, the interview's name as the stage, and the
 * interviewers' roles. Wording already in the library is skipped.
 */
export function saveInterviewAsksToLibrary(
  db: AppDatabase,
  roleId: string,
  roundId: string,
  texts: readonly string[],
): number {
  const ctx = interviewContext(db, roleId, roundId);
  const audiences = uniqueCi(ctx.people.map((p) => p.role));
  return db.transaction((tx) => {
    const have = new Set(
      tx
        .select({ text: askQuestions.text })
        .from(askQuestions)
        .all()
        .map((r) => normalizeText(r.text)),
    );
    let added = 0;
    for (const text of texts) {
      const key = normalizeText(text);
      if (!key || have.has(key)) continue;
      addAskQuestion(
        tx,
        {
          text,
          companyId: ctx.companyId,
          stages: [ctx.roundName],
          audiences,
          roleTags: [],
        },
        "interview",
      );
      have.add(key);
      added += 1;
    }
    return added;
  });
}

// ── What they said back ─────────────────────────────────────────────────────

export interface AskedBackView {
  question: string;
  asked: boolean;
  answer: string;
  askQuestionId: string | null;
  /** On the interview's list of questions to ask; false for one asked on the spot. */
  prepared: boolean;
  /** Found in the transcript by question extraction, rather than ticked by the user. */
  fromTranscript: boolean;
  /** How it was worded in the call, when that differs. */
  askedAs: string | null;
  answeredBy: string | null;
}

/** The interview's questions to ask, each with whether it was asked and what was said. Asked ones no longer on the list come last. */
export function askedBackFor(
  db: DbExecutor,
  roundId: string,
  lines: readonly string[],
): AskedBackView[] {
  const rows = db
    .select()
    .from(askedBack)
    .where(eq(askedBack.roundId, roundId))
    .orderBy(asc(askedBack.createdAt))
    .all();
  const byKey = new Map(rows.map((r) => [r.questionKey, r]));
  const lib = new Map(
    db
      .select({ id: askQuestions.id, text: askQuestions.text })
      .from(askQuestions)
      .all()
      .map((l) => [normalizeText(l.text), l.id]),
  );
  const seen = new Set<string>();
  const out: AskedBackView[] = [];
  for (const q of lines) {
    const key = normalizeText(q);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const r = byKey.get(key);
    out.push({
      question: q,
      asked: Boolean(r),
      answer: r?.answer ?? "",
      askQuestionId: r?.askQuestionId ?? lib.get(key) ?? null,
      prepared: true,
      fromTranscript: Boolean(
        r?.askedAs || r?.answeredBy || r?.origin === "transcript",
      ),
      askedAs: r?.askedAs ?? null,
      answeredBy: r?.answeredBy ?? null,
    });
  }
  for (const r of rows) {
    if (seen.has(r.questionKey)) continue;
    out.push({
      question: r.question,
      asked: true,
      answer: r.answer ?? "",
      askQuestionId: r.askQuestionId,
      prepared: false,
      fromTranscript: r.origin === "transcript",
      askedAs: r.askedAs,
      answeredBy: r.answeredBy,
    });
  }
  return out;
}

export const askedBackSchema = z
  .array(
    z.object({
      question: z.string().trim().min(1).max(300),
      asked: z.boolean(),
      answer: z.string().trim().max(4000).default(""),
    }),
  )
  .max(40);

/**
 * Records which questions were asked in an interview and what was said.
 * A question ticked off is kept (with its answer); unticked ones are removed.
 * Writing an answer counts as asked. Returns how many are recorded as asked.
 */
export function saveAskedBack(
  db: AppDatabase,
  roleId: string,
  roundId: string,
  input: z.input<typeof askedBackSchema>,
): number {
  interviewContext(db, roleId, roundId);
  const items = askedBackSchema.parse(input);
  return db.transaction((tx) => {
    const lib = new Map(
      tx
        .select({ id: askQuestions.id, text: askQuestions.text })
        .from(askQuestions)
        .all()
        .map((l) => [normalizeText(l.text), l.id]),
    );
    const existing = new Map(
      tx
        .select()
        .from(askedBack)
        .where(eq(askedBack.roundId, roundId))
        .all()
        .map((r) => [r.questionKey, r]),
    );
    let asked = 0;
    for (const it of items) {
      const key = normalizeText(it.question);
      if (!key) continue;
      const row = existing.get(key);
      if (!it.asked && !it.answer) {
        if (row) tx.delete(askedBack).where(eq(askedBack.id, row.id)).run();
        continue;
      }
      asked += 1;
      // A transcript row the user rewrote is theirs from then on, so a later extraction keeps it.
      const origin =
        row && (row.answer ?? "") === it.answer
          ? row.origin
          : ("mine" as const);
      const values = {
        question: it.question,
        answer: it.answer || null,
        askQuestionId: row?.askQuestionId ?? lib.get(key) ?? null,
        origin,
      };
      if (row)
        tx.update(askedBack).set(values).where(eq(askedBack.id, row.id)).run();
      else
        tx.insert(askedBack)
          .values({ ...values, roundId, questionKey: key })
          .run();
    }
    return asked;
  });
}

/** Marks or unmarks what they said as worth reusing. */
export function setAskedBackUseful(
  db: DbExecutor,
  askedBackId: string,
  useful: boolean,
): void {
  const res = db
    .update(askedBack)
    .set({ useful })
    .where(eq(askedBack.id, askedBackId))
    .run();
  if (res.changes === 0)
    throw new AskLibraryError(
      "NOT_FOUND",
      "That answer is no longer recorded.",
    );
}

// ── Upcoming interviews ─────────────────────────────────────────────────────

export interface UpcomingInterview {
  roundId: string;
  roleId: string;
  name: string;
  date: string;
  jobTitle: string;
  companyId: string | null;
  company: string | null;
}

/** Interviews from today on, soonest first, paused ones left out. */
export function upcomingInterviews(
  db: DbExecutor,
  today: string,
  limit = 40,
): UpcomingInterview[] {
  const paused = pausedInterviewIds(db);
  return db
    .select({
      roundId: interviewRounds.id,
      roleId: interviewRounds.roleId,
      name: interviewRounds.name,
      date: interviewRounds.date,
      jobTitle: roles.title,
      companyId: roles.companyId,
      company: companies.name,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(roles.id, interviewRounds.roleId))
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(gte(interviewRounds.date, today))
    .orderBy(asc(interviewRounds.date), asc(interviewRounds.time))
    .all()
    .filter((r) => !paused.has(r.roundId))
    .slice(0, limit);
}

export interface KindedInterview extends UpcomingInterview {
  /** The kind of round, from the job's hiring process step booked as this interview; null when none is. */
  kind: string | null;
}

/** Every interview, with the kind of round of the hiring step it was booked from. Soonest first. */
export function allInterviews(db: DbExecutor): KindedInterview[] {
  const rows = db
    .select({
      roundId: interviewRounds.id,
      roleId: interviewRounds.roleId,
      name: interviewRounds.name,
      date: interviewRounds.date,
      jobTitle: roles.title,
      companyId: roles.companyId,
      company: companies.name,
      kind: hiringSteps.kind,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(roles.id, interviewRounds.roleId))
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .leftJoin(hiringSteps, eq(hiringSteps.interviewRoundId, interviewRounds.id))
    .orderBy(asc(interviewRounds.date), asc(interviewRounds.time))
    .all();
  const byId = new Map<string, KindedInterview>();
  for (const r of rows) {
    const had = byId.get(r.roundId);
    if (!had) byId.set(r.roundId, r);
    else if (!had.kind && r.kind) had.kind = r.kind;
  }
  return [...byId.values()];
}

/** The job an interview belongs to. */
export function roundRoleId(db: DbExecutor, roundId: string): string {
  const row = db
    .select({ roleId: interviewRounds.roleId })
    .from(interviewRounds)
    .where(eq(interviewRounds.id, roundId))
    .get();
  if (!row)
    throw new AskLibraryError(
      "ROUND_NOT_FOUND",
      "That interview no longer exists.",
    );
  return row.roleId;
}

// ── Importing from cheat sheets ─────────────────────────────────────────────

export interface SheetAskCandidate {
  /** Stable within one listing: sheet id and position. */
  key: string;
  text: string;
  sheetLabel: string;
  companyId: string | null;
  company: string | null;
  stage: string | null;
  /** The interviewers' roles on that interview. */
  audiences: string[];
  like: { id: string; text: string; level: MatchLevel } | null;
}

/** Questions to ask on saved cheat sheets that are not in the library word for word. */
export function sheetAskCandidates(db: AppDatabase): SheetAskCandidate[] {
  const sheets = db
    .select({
      id: cheatSheets.id,
      roundId: cheatSheets.roundId,
      content: cheatSheets.content,
      title: cheatSheets.title,
      roundName: interviewRounds.name,
      jobTitle: roles.title,
      roleCompanyId: roles.companyId,
      sheetCompanyId: cheatSheets.companyId,
    })
    .from(cheatSheets)
    .leftJoin(interviewRounds, eq(interviewRounds.id, cheatSheets.roundId))
    .leftJoin(roles, eq(roles.id, cheatSheets.roleId))
    .orderBy(desc(cheatSheets.updatedAt))
    .all();
  const names = new Map(
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .all()
      .map((c) => [c.id, c.name]),
  );
  const roundIds = sheets.flatMap((s) => (s.roundId ? [s.roundId] : []));
  const rolesByRound = new Map<string, string[]>();
  if (roundIds.length) {
    for (const r of db
      .select({
        roundId: roundInterviewers.roundId,
        role: interviewers.interviewRole,
      })
      .from(roundInterviewers)
      .innerJoin(
        interviewers,
        eq(interviewers.id, roundInterviewers.interviewerId),
      )
      .where(inArray(roundInterviewers.roundId, roundIds))
      .all()) {
      if (r.role)
        rolesByRound.set(
          r.roundId,
          uniqueCi([...(rolesByRound.get(r.roundId) ?? []), r.role]),
        );
    }
  }
  const lib = db
    .select({ id: askQuestions.id, text: askQuestions.text })
    .from(askQuestions)
    .all();
  const seen = new Set<string>();
  const out: SheetAskCandidate[] = [];
  for (const s of sheets) {
    const companyId = s.roleCompanyId ?? s.sheetCompanyId ?? null;
    const company = companyId ? (names.get(companyId) ?? null) : null;
    const label =
      [company, s.roundName ?? s.title ?? s.jobTitle]
        .filter(Boolean)
        .join(" · ") || "Cheat sheet";
    (s.content.sections.ask ?? []).forEach((it, i) => {
      const text = (it.text || it.label).trim().slice(0, 300);
      const key = normalizeText(text);
      if (text.length < 5 || seen.has(key)) return;
      seen.add(key);
      const best = rankSimilar(text, lib, (l) => l.text, { limit: 1 })[0];
      if (best?.level === "same") return;
      out.push({
        key: `${s.id}:${i}`,
        text,
        sheetLabel: label,
        companyId,
        company,
        stage: s.roundName ?? null,
        audiences: s.roundId ? (rolesByRound.get(s.roundId) ?? []) : [],
        like: best
          ? { id: best.item.id, text: best.item.text, level: best.level }
          : null,
      });
    });
  }
  return out;
}

/**
 * Adds the picked cheat-sheet questions. `general` keys are added for any
 * company; the rest keep the sheet's company. The interview's name becomes
 * the stage and its interviewers' roles the audience.
 */
export function importSheetAsks(
  db: AppDatabase,
  keys: readonly string[],
  general: readonly string[] = [],
): number {
  const wanted = new Set(keys);
  const generalSet = new Set(general);
  const picked = sheetAskCandidates(db).filter((c) => wanted.has(c.key));
  return db.transaction((tx) => {
    let added = 0;
    for (const c of picked) {
      addAskQuestion(
        tx,
        {
          text: c.text,
          companyId: generalSet.has(c.key) ? null : c.companyId,
          stages: c.stage ? [c.stage] : [],
          audiences: c.audiences,
          roleTags: [],
        },
        "cheat_sheet",
      );
      added += 1;
    }
    return added;
  });
}

// ── Starter questions ───────────────────────────────────────────────────────

export const STARTER_THEMES = [
  "The role",
  "The team",
  "How success is measured",
  "Culture and ways of working",
  "Strategy and direction",
  "The process",
] as const;

/** A general set to start from; written for any job, tagged by when and whom to ask. Edit or delete freely. */
export const STARTER_ASK_QUESTIONS: readonly Omit<
  AskQuestionInput,
  "companyId" | "roleTags"
>[] = [
  {
    text: "What does the hiring process look like from here, and who will I meet?",
    theme: "The process",
    stages: ["Recruiter screen"],
    audiences: ["Recruiter"],
    why: "Plan the next rounds and who to prepare for.",
  },
  {
    text: "Why is this role open now?",
    theme: "The role",
    stages: ["Recruiter screen", "Hiring manager round"],
    audiences: ["Recruiter", "Hiring manager"],
    why: "New headcount, a backfill, or a reorg: each changes what they need from you.",
  },
  {
    text: "What would make someone a standout in this process?",
    theme: "The process",
    stages: ["Recruiter screen"],
    audiences: ["Recruiter"],
  },
  {
    text: "What does success look like in the first 90 days, and at one year?",
    theme: "How success is measured",
    stages: ["Hiring manager round"],
    audiences: ["Hiring manager"],
    why: "Gives you the measures to aim your answers at in later rounds.",
  },
  {
    text: "What is the biggest problem you need this person to solve?",
    theme: "The role",
    stages: ["Hiring manager round", "Leadership round"],
    audiences: ["Hiring manager", "Executive"],
  },
  {
    text: "How is the team organized today, and how would you like it to change?",
    theme: "The team",
    stages: ["Hiring manager round"],
    audiences: ["Hiring manager"],
  },
  {
    text: "What have past people in this role done that you want more of, or less of?",
    theme: "The role",
    stages: ["Hiring manager round"],
    audiences: ["Hiring manager"],
  },
  {
    text: "How do you like to work with the people on your team: cadence, updates, decisions?",
    theme: "Culture and ways of working",
    stages: ["Hiring manager round"],
    audiences: ["Hiring manager"],
  },
  {
    text: "What does a typical week look like for you, and where does the time go?",
    theme: "Culture and ways of working",
    stages: ["Team panel", "Technical round"],
    audiences: ["Peer"],
    why: "Peers give the most honest picture of the day to day.",
  },
  {
    text: "How do this team and the teams around it work together when priorities clash?",
    theme: "Culture and ways of working",
    stages: ["Team panel"],
    audiences: ["Peer", "Cross-functional leader"],
  },
  {
    text: "What do you need most from the person in this role?",
    theme: "The team",
    stages: ["Team panel"],
    audiences: ["Cross-functional leader", "Peer"],
  },
  {
    text: "What would you want to change about how things work here, if you could?",
    theme: "Culture and ways of working",
    stages: ["Team panel"],
    audiences: ["Peer", "Direct report"],
  },
  {
    text: "What do you want from your next leader that you are not getting today?",
    theme: "The team",
    stages: ["Team panel"],
    audiences: ["Direct report"],
  },
  {
    text: "Where is the company headed over the next two years, and what could get in the way?",
    theme: "Strategy and direction",
    stages: ["Executive round", "Leadership round"],
    audiences: ["Executive"],
  },
  {
    text: "How does this team's work show up in the numbers you look at?",
    theme: "How success is measured",
    stages: ["Executive round"],
    audiences: ["Executive"],
  },
  {
    text: "What has surprised you most since you joined?",
    theme: "Culture and ways of working",
    stages: [],
    audiences: ["Peer", "Hiring manager"],
  },
  {
    text: "Is there anything in my background that gives you pause about my fit for this role?",
    theme: "The process",
    stages: ["Final round", "Hiring manager round"],
    audiences: ["Hiring manager"],
    why: "Brings concerns out while you can still answer them.",
  },
  {
    text: "What are the next steps, and when should I expect to hear back?",
    theme: "The process",
    stages: [],
    audiences: [],
  },
];

/** Adds the starter questions that are not in the library yet. Returns how many were added. */
export function addStarterAskQuestions(db: AppDatabase): number {
  return db.transaction((tx) => {
    const have = new Set(
      tx
        .select({ text: askQuestions.text })
        .from(askQuestions)
        .all()
        .map((r) => normalizeText(r.text)),
    );
    let added = 0;
    for (const s of STARTER_ASK_QUESTIONS) {
      if (have.has(normalizeText(s.text))) continue;
      addAskQuestion(tx, { ...s, companyId: null, roleTags: [] }, "starter");
      added += 1;
    }
    return added;
  });
}
