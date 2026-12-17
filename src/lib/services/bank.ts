import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { ROUND_KIND_LABELS, roundChoices } from "../jobs/round-catalog";
import type { AppDatabase, DbExecutor } from "../db/client";
import { z } from "zod";
import { aiAnswers, answerLibrary, attempts, companies, practiceSessions, interviewers, interviewRounds, questions, questionSources, roles, roundInterviewers, sourceDocuments, QUESTION_CATEGORIES, PREP_STATUSES, type PrepStatus, type InterviewerProfile, type QuestionCategory } from "../db/schema";
import { needsDetail, needsTailoring } from "../ingest/playbook";
import { upsertInterviewer } from "./review";
import { upsertCompany } from "./sources";
import { DEFAULT_REGIONS, regionsMatch } from "../questions/regions";
import { inheritJobRegions } from "../jobs/job-regions";
import { addWordings, MAX_WORDINGS, wordingsByQuestion, type QuestionWording } from "./question-links";
import { addQuestionCategoryIds, categoriesByQuestion, categoryPicksSchema, listCategories, removeQuestionCategoryIds, resolveCategoryPicks, setQuestionCategoryIds } from "./work-categories";

export interface BankFilters {
  category?: QuestionCategory;
  companyId?: string;
  roleId?: string;
  interviewerId?: string;
  questionId?: string;
  /** Searches the question and its library answers. */
  search?: string;
  /**
   * The interview round number it was asked in (the Round column), 1 to 7.
   * 7 means round 7 or later.
   */
  roundNumber?: number;
  /** Playbook theme, matched exactly. */
  theme?: string;
  /** A question category's id (Hiring, Coaching...); "none" matches questions in no category. */
  categoryId?: string;
  /** Kind of round, such as "Technical round", matched exactly. */
  askedIn?: string;
  /** Region, such as "EMEA", matched exactly. */
  region?: string;
  /** Prep status set by hand; "none" matches questions without one. */
  prep?: PrepStatus | "none";
  /** Only questions whose answer or notes still hold a "[Your detail: …]" placeholder. */
  needsDetail?: boolean;
  /** Only questions whose answer still holds a "[Tailor: …]" placeholder. */
  tailor?: boolean;
}

export interface BankQuestion {
  id: string;
  text: string;
  /** Other ways the same question is asked, linked to it in the bank. */
  wordings: QuestionWording[];
  category: QuestionCategory;
  competencies: string[];
  timesAsked: number;
  answers: number;
  askedBy: string[];
  /** The same people with their title and part in the hiring process, such as "VP Sales · Hiring manager". */
  askers: { name: string; detail: string | null; id: string | null; companyId: string | null }[];
  companies: string[];
  /** The same companies with their ids, for linking to each company's page. */
  companyLinks: { id: string; name: string }[];
  roles: string[];
  /** Every job it was asked for, with its company, for linking to the job page. Sorted by company, then title. */
  jobs: BankJob[];
  /**
   * The interviews it was asked in, when the transcript was attached to one on
   * the job. Numbered like the job page's Interviews table (1 = earliest).
   * Not the same as askedIn, which is the kind of round a playbook names.
   */
  rounds: BankRound[];
  theme: string | null;
  /** The user's categories it is in (Hiring, Coaching...), alphabetical. Archived ones included. */
  categories: { id: string; name: string; hex: string }[];
  askedIn: string[];
  regions: string[];
  prepStatus: PrepStatus | null;
  tip: string | null;
  needsDetail: boolean;
  tailor: boolean;
  /** Has an answer upgrade: what happened once, and the stronger answer. */
  hasUpgrade: boolean;
  /** When it first came into the bank. */
  addedAt: Date;
}

/** "VP Sales · Hiring manager": their title (or LinkedIn headline when no title is set) and their part in the process. */
export function interviewerDetail(title: string | null, role: string | null, profile: InterviewerProfile | null): string | null {
  return [title || profile?.headline || null, role].filter((x): x is string => Boolean(x)).join(" · ") || null;
}

export interface BankJob {
  roleId: string;
  title: string;
  company: string | null;
}

export interface BankRound {
  roundId: string;
  roleId: string;
  /** Position in the job's interviews by date, 1 = earliest. */
  number: number;
  name: string;
  date: string;
}

/** Numbers every job's interviews by date, as the job page does. */
export function roundNumbers(db: DbExecutor): Map<string, BankRound> {
  const all = db
    .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date, time: interviewRounds.time })
    .from(interviewRounds)
    .all();
  const byRole = new Map<string, typeof all>();
  for (const r of all) byRole.set(r.roleId, [...(byRole.get(r.roleId) ?? []), r]);
  const out = new Map<string, BankRound>();
  for (const list of byRole.values()) {
    list
      .sort((a, b) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`) || a.name.localeCompare(b.name))
      .forEach((r, i) => out.set(r.id, { roundId: r.id, roleId: r.roleId, number: i + 1, name: r.name, date: r.date }));
  }
  return out;
}

/**
 * The question bank: one row per canonical question, with every interviewer,
 * company and role it was asked by. Filters match if any asking matches.
 */
export function listQuestions(db: AppDatabase, filters: BankFilters = {}): BankQuestion[] {
  const qs = db
    .select()
    .from(questions)
    // Mock follow-ups only make sense next to the answer they replied to.
    .where(and(isNull(questions.canonicalId), eq(questions.mockFollowUp, false))).orderBy(asc(questions.createdAt)).all();
  const sources = db
    .select({
      questionId: questionSources.questionId,
      interviewerId: questionSources.interviewerId,
      interviewer: interviewers.name,
      interviewerTitle: interviewers.title,
      interviewerRole: interviewers.interviewRole,
      interviewerProfile: interviewers.profile,
      interviewerCompanyId: interviewers.companyId,
      roleId: questionSources.roleId,
      role: roles.title,
      // A hand-set asking without a job names its company directly.
      companyId: sql<string | null>`coalesce(${roles.companyId}, ${questionSources.companyId})`,
      company: companies.name,
      docRoundId: sourceDocuments.roundId,
      ownRoundId: questionSources.roundId,
    })
    .from(questionSources)
    .leftJoin(sourceDocuments, eq(questionSources.sourceDocId, sourceDocuments.id))
    .leftJoin(interviewers, eq(questionSources.interviewerId, interviewers.id))
    .leftJoin(roles, eq(questionSources.roleId, roles.id))
    .leftJoin(companies, eq(companies.id, sql`coalesce(${roles.companyId}, ${questionSources.companyId})`))
    .all();
  const numbered = roundNumbers(db);
  const answerCounts = new Map<string, number>();
  for (const a of db.select({ questionId: attempts.questionId }).from(attempts).all()) {
    answerCounts.set(a.questionId, (answerCounts.get(a.questionId) ?? 0) + 1);
  }
  // Library answers (both methodologies) for answer search and the placeholder filters.
  const answerText = new Map<string, string[]>();
  for (const e of db.select({ questionId: answerLibrary.questionId, answer: answerLibrary.answer }).from(answerLibrary).all()) {
    const list = answerText.get(e.questionId) ?? [];
    list.push(...e.answer.map((s) => s.text));
    answerText.set(e.questionId, list);
  }
  // Search also reads what the Answers panel shows: your own answers (interview and practice transcripts) and AI answers.
  const searchText = new Map<string, string[]>();
  const addSearch = (questionId: string, text: string | null) => {
    if (!text) return;
    const list = searchText.get(questionId) ?? [];
    list.push(text.toLowerCase());
    searchText.set(questionId, list);
  };
  const wordings = wordingsByQuestion(db);
  const categoryList = new Map(listCategories(db, { includeArchived: true }).map((c) => [c.id, { id: c.id, name: c.name, hex: c.hex }]));
  const categoryIds = categoriesByQuestion(db);
  const categoriesOf = (id: string) =>
    (categoryIds.get(id) ?? [])
      .map((c) => categoryList.get(c))
      .filter((c): c is { id: string; name: string; hex: string } => Boolean(c))
      .sort((a, b) => a.name.localeCompare(b.name));
  const search = filters.search?.trim().toLowerCase();
  if (search) {
    for (const [id, list] of wordings) for (const w of list) addSearch(id, w.text);
    for (const [id, list] of answerText) for (const t of list) addSearch(id, t);
    for (const a of db.select({ questionId: attempts.questionId, transcript: attempts.transcript }).from(attempts).all()) addSearch(a.questionId, a.transcript);
    for (const r of db.select({ questionId: aiAnswers.questionId, answer: aiAnswers.answer }).from(aiAnswers).all()) addSearch(r.questionId, r.answer.map((x) => x.text).join(" "));
  }
  const byQuestion = new Map<string, typeof sources>();
  for (const s of sources) {
    const list = byQuestion.get(s.questionId) ?? [];
    list.push(s);
    byQuestion.set(s.questionId, list);
  }

  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))].sort();

  const jobsOf = (src: (typeof sources)[number][]): BankJob[] => {
    const seen = new Map<string, BankJob>();
    for (const s of src) if (s.roleId && s.role && !seen.has(s.roleId)) seen.set(s.roleId, { roleId: s.roleId, title: s.role, company: s.company });
    return [...seen.values()].sort((a, b) => (a.company ?? "").localeCompare(b.company ?? "") || a.title.localeCompare(b.title));
  };
  const texts = (q: (typeof qs)[number]) => [...(answerText.get(q.id) ?? []), ...(q.tip ? [q.tip] : [])];
  return qs
    .filter((q) => !filters.questionId || q.id === filters.questionId)
    .filter((q) => !filters.category || q.category === filters.category)
    .filter((q) => !filters.theme || q.theme === filters.theme)
    .filter((q) => !filters.categoryId || (filters.categoryId === "none" ? !categoryIds.get(q.id)?.length : (categoryIds.get(q.id) ?? []).includes(filters.categoryId)))
    .filter((q) => !filters.askedIn || q.askedIn.includes(filters.askedIn))
    .filter((q) => !filters.region || regionsMatch(q.regions, filters.region))
    .filter((q) => !filters.prep || (filters.prep === "none" ? q.prepStatus === null : q.prepStatus === filters.prep))
    .filter((q) => !search || q.text.toLowerCase().includes(search) || (q.tip?.toLowerCase().includes(search) ?? false) || (searchText.get(q.id) ?? []).some((t) => t.includes(search)))
    .map((q) => ({ q, src: byQuestion.get(q.id) ?? [], detail: needsDetail(texts(q)), tailor: needsTailoring(answerText.get(q.id) ?? []) }))
    .filter(({ detail }) => !filters.needsDetail || detail)
    .filter(({ tailor }) => !filters.tailor || tailor)
    .filter(({ src }) => !filters.companyId || src.some((s) => s.companyId === filters.companyId))
    .filter(({ src }) => !filters.roleId || src.some((s) => s.roleId === filters.roleId))
    .filter(({ src }) => !filters.interviewerId || src.some((s) => s.interviewerId === filters.interviewerId))
    .map(({ q, src, detail, tailor }) => ({
      id: q.id,
      text: q.text,
      wordings: wordings.get(q.id) ?? [],
      category: q.category,
      competencies: q.competencies,
      timesAsked: src.length,
      answers: answerCounts.get(q.id) ?? 0,
      askedBy: uniq(src.map((s) => s.interviewer)),
      askers: [
        ...new Map(
          src
            .filter((s) => s.interviewer)
            .map((s) => [
              s.interviewer as string,
              {
                name: s.interviewer as string,
                detail: interviewerDetail(s.interviewerTitle, s.interviewerRole, s.interviewerProfile),
                id: s.interviewerId,
                companyId: s.interviewerCompanyId,
              },
            ]),
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name)),
      companies: uniq(src.map((s) => s.company)),
      companyLinks: [...new Map(src.filter((s) => s.companyId && s.company).map((s) => [s.companyId as string, { id: s.companyId as string, name: s.company as string }])).values()].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
      roles: uniq(src.map((s) => s.role)),
      jobs: jobsOf(src),
      rounds: [...new Set(src.map((s) => s.ownRoundId ?? s.docRoundId).filter((r): r is string => Boolean(r)))]
        .map((r) => numbered.get(r))
        .filter((r): r is BankRound => Boolean(r))
        .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number),
      theme: q.theme,
      categories: categoriesOf(q.id),
      askedIn: q.askedIn,
      regions: q.regions,
      prepStatus: q.prepStatus,
      tip: q.tip,
      needsDetail: detail,
      tailor,
      hasUpgrade: q.upgrade !== null,
      addedAt: q.createdAt,
    }))
    .filter((q) => !filters.roundNumber || q.rounds.some((r) => roundNumberMatches(r.number, filters.roundNumber as number)));
}

/** Round numbers the bank filter offers; the last means that round or any later one. */
export const ROUND_NUMBER_CHOICES = [1, 2, 3, 4, 5, 6, 7] as const;
export const LAST_ROUND_NUMBER = 7;

export const roundNumberLabel = (n: number) => (n >= LAST_ROUND_NUMBER ? `Round ${LAST_ROUND_NUMBER}+` : `Round ${n}`);

export function roundNumberMatches(number: number, wanted: number): boolean {
  return wanted >= LAST_ROUND_NUMBER ? number >= LAST_ROUND_NUMBER : number === wanted;
}

/**
 * The filter value for "Asked in" names either a kind of round from the
 * playbook ("Recruiter screen") or an interview round number, written "#3"
 * ("#7" for round 7 or later). Kinds never start with "#".
 */
export function parseAskedInFilter(value: string | undefined): { askedIn?: string; roundNumber?: number } {
  if (!value) return {};
  const m = /^#(\d+)$/.exec(value);
  if (m) {
    const n = Math.min(Number(m[1]), LAST_ROUND_NUMBER);
    return n >= 1 ? { roundNumber: n } : {};
  }
  return { askedIn: value };
}

export const addQuestionSchema = z.object({
  text: z.string().trim().min(5, "Write the question (at least 5 characters).").max(1000),
  category: z.enum(QUESTION_CATEGORIES),
  theme: z
    .string()
    .trim()
    .max(200)
    .transform((t) => t || null)
    .optional(),
  /** The job it was asked for, if any. */
  roleId: z
    .string()
    .trim()
    .transform((t) => t || null)
    .optional(),
  /** Other ways the same question is asked, saved as "Also asked as" under it. */
  wordings: z.array(z.string().trim().max(1000)).max(MAX_WORDINGS, `Add at most ${MAX_WORDINGS} other wordings.`).optional(),
  answer: z.string().trim().max(20000).optional(),
  /** Where the answer came from: said in an interview, or written for prep. */
  answerKind: z.enum(["interview", "prep"]).default("prep"),
  /** Category picks (ids, or "new:<name>"). On a question already in the bank they are added to its own. */
  categories: categoryPicksSchema.optional(),
  /** File the answer (and job) under this existing bank question instead of adding a new one. */
  mergeInto: z
    .string()
    .trim()
    .transform((t) => t || null)
    .optional(),
});

export interface AddQuestionResult {
  questionId: string;
  /** True when it went onto a question already in the bank. */
  merged: boolean;
  answerSaved: boolean;
  /** Other wordings saved under the question. */
  wordingsAdded: number;
}

/**
 * Adds one question typed on the Question bank page, with an optional answer
 * of your own. The answer shows under Your answers (and AI answers build on
 * it), never as a best answer, because a best answer must cite verified facts.
 */
export function addQuestion(db: AppDatabase, input: z.input<typeof addQuestionSchema>): AddQuestionResult {
  const v = addQuestionSchema.parse(input);
  return db.transaction((tx) => {
    let questionId: string;
    let merged = false;
    if (v.mergeInto) {
      const target = tx
        .select({ id: questions.id, canonicalId: questions.canonicalId })
        .from(questions)
        .where(eq(questions.id, v.mergeInto))
        .get();
      if (!target) throw new Error("That question is no longer in the bank.");
      questionId = target.canonicalId ?? target.id;
      merged = true;
      if (v.theme) {
        const current = tx.select({ theme: questions.theme }).from(questions).where(eq(questions.id, questionId)).get();
        if (!current?.theme) tx.update(questions).set({ theme: v.theme }).where(eq(questions.id, questionId)).run();
      }
    } else {
      questionId = tx
        .insert(questions)
        .values({ text: v.text, category: v.category, theme: v.theme ?? null })
        .returning({ id: questions.id })
        .get().id;
    }
    if (v.categories?.length) addQuestionCategoryIds(tx, questionId, resolveCategoryPicks(tx, v.categories));
    const extra = (v.wordings ?? []).filter(Boolean);
    const wordingsAdded = extra.length ? addWordings(tx, questionId, extra) : 0;
    if (v.roleId) {
      const role = tx.select({ id: roles.id }).from(roles).where(eq(roles.id, v.roleId)).get();
      if (!role) throw new Error("That job is no longer in the app.");
      tx.insert(questionSources).values({ questionId, roleId: v.roleId }).run();
      inheritJobRegions(tx, questionId, v.roleId);
    }
    const answer = v.answer?.trim();
    if (answer) {
      // An interview answer sits in an import session like a transcript's; a written one has no session,
      // so it never counts as a practice session (Progress, a round's "Practiced" prep step).
      const sessionId =
        v.answerKind === "interview"
          ? tx
              .insert(practiceSessions)
              .values({ mode: "import", roleId: v.roleId ?? null, filters: { addedByHand: true } })
              .returning({ id: practiceSessions.id })
              .get().id
          : null;
      const prior = tx.select({ n: count() }).from(attempts).where(eq(attempts.questionId, questionId)).get();
      tx.insert(attempts)
        .values({ questionId, sessionId, attemptNo: (prior?.n ?? 0) + 1, transcript: answer, transcriptSource: "typed", status: "pending" })
        .run();
    }
    return { questionId, merged, answerSaved: Boolean(answer), wordingsAdded };
  });
}

/**
 * Kinds of round offered for any question, before any are in use: the round
 * catalog. Ones you type are added to the list.
 */
export const DEFAULT_ROUNDS = ROUND_KIND_LABELS;

export const questionTagsSchema = z.object({
  theme: z
    .string()
    .trim()
    .max(200)
    .transform((t) => t || null),
  askedIn: z.array(z.string().trim().min(1).max(200)).max(30).transform((a) => [...new Set(a)]),
  /** Left out = keep the question's regions. */
  regions: z.array(z.string().trim().min(1).max(60)).max(20).transform((a) => [...new Set(a)]).optional(),
  /** Category picks (ids, or "new:<name>"); left out = keep the question's categories. */
  categories: categoryPicksSchema.optional(),
});

/** Sets a question's theme, rounds, regions and categories, whatever it was imported from. A blank theme clears it. */
export function setQuestionTags(db: AppDatabase, questionId: string, input: z.input<typeof questionTagsSchema>): void {
  const valid = questionTagsSchema.parse(input);
  db.transaction((tx) => {
    const res = tx
      .update(questions)
      .set({ theme: valid.theme, askedIn: valid.askedIn, ...(valid.regions ? { regions: valid.regions } : {}) })
      .where(eq(questions.id, questionId))
      .run();
    if (res.changes === 0) throw new Error("That question no longer exists.");
    if (valid.categories) setQuestionCategoryIds(tx, questionId, resolveCategoryPicks(tx, valid.categories));
  });
}

export function filterOptions(db: AppDatabase) {
  const tagged = db
    .select({ theme: questions.theme, askedIn: questions.askedIn, regions: questions.regions })
    .from(questions)
    .where(and(isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .orderBy(asc(questions.createdAt))
    .all();
  return {
    // Themes keep the playbook's order (first imported first); rounds are alphabetical.
    themes: [...new Set(tagged.map((t) => t.theme).filter((t): t is string => Boolean(t)))],
    askedIn: [...new Set(tagged.flatMap((t) => t.askedIn))].sort((a, b) => a.localeCompare(b)),
    /** Rounds to offer when tagging a question: the defaults plus every round in use. */
    roundChoices: roundChoices(tagged.flatMap((t) => t.askedIn)),
    /** Regions to offer: the defaults plus any other region already in use. */
    regionChoices: [...new Set([...DEFAULT_REGIONS, ...tagged.flatMap((t) => t.regions)])],
    companies: db.select({ id: companies.id, name: companies.name }).from(companies).orderBy(asc(companies.name)).all(),
    roles: db
      .select({ id: roles.id, title: roles.title, company: companies.name })
      .from(roles)
      .leftJoin(companies, eq(roles.companyId, companies.id))
      .orderBy(asc(roles.title))
      .all(),
    interviewers: db
      .select({ id: interviewers.id, name: interviewers.name, company: companies.name })
      .from(interviewers)
      .leftJoin(companies, eq(interviewers.companyId, companies.id))
      .orderBy(asc(interviewers.name))
      .all(),
  };
}

export const bulkTagSchema = z
  .object({
    questionIds: z.array(z.string().min(1).max(100)).min(1, "Tick at least one question.").max(2000).transform((a) => [...new Set(a)]),
    /** keep = leave each question's theme as is; set = give them all this theme; clear = remove it. */
    themeMode: z.enum(["keep", "set", "clear"]),
    theme: z.string().trim().max(200).default(""),
    /** add = tick these rounds on top of what each has; remove = untick them; replace = exactly these. */
    roundsMode: z.enum(["keep", "add", "remove", "replace"]),
    rounds: z.array(z.string().trim().min(1).max(200)).max(30).default([]).transform((a) => [...new Set(a)]),
    /** Blank leaves each question's type as is. */
    category: z.enum(QUESTION_CATEGORIES).optional(),
    /** Same modes as rounds, for regions such as "EMEA". */
    regionsMode: z.enum(["keep", "add", "remove", "replace"]).default("keep"),
    regions: z.array(z.string().trim().min(1).max(60)).max(20).default([]).transform((a) => [...new Set(a)]),
    /** Same modes as rounds, for the user's categories (ids, or "new:<name>" to add one to the list). */
    categoriesMode: z.enum(["keep", "add", "remove", "replace"]).default("keep"),
    categories: categoryPicksSchema.default([]),
    /** Blank leaves each question's prep status as is; "clear" removes it. */
    prepStatus: z.union([z.enum(PREP_STATUSES), z.literal("clear")]).optional(),
    /**
     * Where it was asked (job, so company; interview; interviewer).
     * add = one more asking on top of what each question has (an identical one is skipped);
     * replace = this becomes the only asking: earlier ones, including links to transcripts, are removed.
     */
    whereMode: z.enum(["keep", "add", "replace"]).default("keep"),
    /** The company that asked. Optional when a job is picked (the job's company is used). */
    companyId: z.string().trim().max(100).optional().transform((v) => v || undefined),
    /** A company name typed for one not in the list yet; added to your companies. */
    newCompany: z.string().trim().max(200).optional().transform((v) => v || undefined),
    roleId: z.string().trim().max(100).optional().transform((v) => v || undefined),
    roundId: z.string().trim().max(100).optional().transform((v) => v || undefined),
    interviewerId: z.string().trim().max(100).optional().transform((v) => v || undefined),
    /** A name typed for someone not in the list yet; added as an interviewer at the job's company. */
    newInterviewer: z.string().trim().max(200).optional().transform((v) => v || undefined),
    /** Their job title, such as "VP Sales", for a typed interviewer. */
    newInterviewerTitle: z.string().trim().max(200).optional().transform((v) => v || undefined),
  })
  .superRefine((v, ctx) => {
    if (v.themeMode === "set" && !v.theme) ctx.addIssue({ code: "custom", path: ["theme"], message: "Type or pick the theme to set." });
    if ((v.roundsMode === "add" || v.roundsMode === "remove") && v.rounds.length === 0) ctx.addIssue({ code: "custom", path: ["rounds"], message: "Tick the rounds to add or remove." });
    if ((v.categoriesMode === "add" || v.categoriesMode === "remove") && v.categories.length === 0)
      ctx.addIssue({ code: "custom", path: ["categories"], message: "Pick the categories to add or remove." });
    if ((v.regionsMode === "add" || v.regionsMode === "remove") && v.regions.length === 0) ctx.addIssue({ code: "custom", path: ["regions"], message: "Tick the regions to add or remove." });
    if (v.whereMode !== "keep" && !v.roleId && !v.companyId && !v.newCompany) ctx.addIssue({ code: "custom", path: ["companyId"], message: "Pick the company or job it was asked for." });
    if (v.roundId && !v.roleId) ctx.addIssue({ code: "custom", path: ["roundId"], message: "Pick the job to choose one of its rounds." });
    if (v.themeMode === "keep" && v.roundsMode === "keep" && v.regionsMode === "keep" && v.categoriesMode === "keep" && !v.category && !v.prepStatus && v.whereMode === "keep")
      ctx.addIssue({ code: "custom", message: "Choose something to change: categories, a theme, rounds, regions, a type, a prep status or where it was asked." });
  });

type BulkWhere = { roleId: string | null; companyId: string | null; roundId: string | null; interviewerId: string | null };

/** Checks the company, job, interview and interviewer belong together, adding a typed company or interviewer if needed. */
function resolveWhere(tx: DbExecutor, v: z.output<typeof bulkTagSchema>): BulkWhere {
  let companyId: string | null = null;
  let roleId: string | null = null;
  if (v.roleId) {
    const role = tx.select({ id: roles.id, companyId: roles.companyId }).from(roles).where(eq(roles.id, v.roleId)).get();
    if (!role) throw new Error("That job no longer exists.");
    if (v.companyId && role.companyId && v.companyId !== role.companyId) throw new Error("That job is at a different company.");
    roleId = role.id;
    companyId = role.companyId;
  } else if (v.newCompany) {
    companyId = upsertCompany(tx, v.newCompany);
  } else if (v.companyId) {
    const company = tx.select({ id: companies.id }).from(companies).where(eq(companies.id, v.companyId)).get();
    if (!company) throw new Error("That company no longer exists.");
    companyId = company.id;
  }
  let roundId: string | null = null;
  if (v.roundId) {
    const round = tx.select({ roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, v.roundId)).get();
    if (!round || round.roleId !== roleId) throw new Error("That interview isn't one of this job's interviews.");
    roundId = v.roundId;
  }
  let interviewerId: string | null = null;
  if (v.newInterviewer) {
    interviewerId = upsertInterviewer(tx, v.newInterviewer, companyId, v.newInterviewerTitle ?? null);
    // Someone already on file keeps their title unless they had none.
    if (v.newInterviewerTitle) tx.update(interviewers).set({ title: v.newInterviewerTitle }).where(and(eq(interviewers.id, interviewerId), isNull(interviewers.title))).run();
  } else if (v.interviewerId) {
    const person = tx.select({ companyId: interviewers.companyId }).from(interviewers).where(eq(interviewers.id, v.interviewerId)).get();
    if (!person) throw new Error("That interviewer no longer exists.");
    if (person.companyId && person.companyId !== companyId) throw new Error("That interviewer is at a different company.");
    interviewerId = v.interviewerId;
  }
  // Someone who asked a question in an interview was on that interview's panel.
  if (roundId && interviewerId) tx.insert(roundInterviewers).values({ roundId, interviewerId }).onConflictDoNothing().run();
  return { roleId, companyId, roundId, interviewerId };
}

/** True when the question already has this asking, set by hand or from a transcript. */
function hasAsking(tx: DbExecutor, questionId: string, w: BulkWhere): boolean {
  return tx
    .select({
      roleId: questionSources.roleId,
      companyId: sql<string | null>`coalesce(${roles.companyId}, ${questionSources.companyId})`,
      interviewerId: questionSources.interviewerId,
      own: questionSources.roundId,
      doc: sourceDocuments.roundId,
    })
    .from(questionSources)
    .leftJoin(sourceDocuments, eq(questionSources.sourceDocId, sourceDocuments.id))
    .leftJoin(roles, eq(questionSources.roleId, roles.id))
    .where(eq(questionSources.questionId, questionId))
    .all()
    .some(
      (r) =>
        (r.roleId ?? null) === w.roleId &&
        (r.companyId ?? null) === w.companyId &&
        (r.own ?? r.doc ?? null) === w.roundId &&
        (r.interviewerId ?? null) === w.interviewerId,
    );
}

/** Applies add / remove / replace to a list of tags. */
function applyTags(current: readonly string[], mode: "keep" | "add" | "remove" | "replace", tags: readonly string[]): string[] {
  if (mode === "add") return [...new Set([...current, ...tags])];
  if (mode === "remove") return current.filter((t) => !tags.includes(t));
  if (mode === "replace") return [...tags];
  return [...current];
}

/**
 * Applies one theme, set of rounds and/or type to many bank questions at once,
 * in one transaction (all or nothing). Merged duplicates are skipped: only the
 * canonical question a bank row shows is changed. Returns how many changed.
 */
export function bulkTagQuestions(db: AppDatabase, input: z.input<typeof bulkTagSchema>): number {
  const v = bulkTagSchema.parse(input);
  return db.transaction((tx) => {
    const where = v.whereMode === "keep" ? null : resolveWhere(tx, v);
    const categoryIds = v.categoriesMode === "keep" ? [] : resolveCategoryPicks(tx, v.categories);
    let changed = 0;
    for (const id of v.questionIds) {
      const q = tx
        .select({ theme: questions.theme, askedIn: questions.askedIn, regions: questions.regions, category: questions.category, prepStatus: questions.prepStatus })
        .from(questions)
        .where(and(eq(questions.id, id), isNull(questions.canonicalId)))
        .get();
      if (!q) continue;
      const theme = v.themeMode === "set" ? v.theme : v.themeMode === "clear" ? null : q.theme;
      const askedIn = applyTags(q.askedIn, v.roundsMode, v.rounds);
      const regions = applyTags(q.regions, v.regionsMode, v.regions);
      const category = v.category ?? q.category;
      const prepStatus = v.prepStatus === "clear" ? null : (v.prepStatus ?? q.prepStatus);
      tx.update(questions).set({ theme, askedIn, regions, category, prepStatus }).where(eq(questions.id, id)).run();
      if (v.categoriesMode === "add") addQuestionCategoryIds(tx, id, categoryIds);
      else if (v.categoriesMode === "remove") removeQuestionCategoryIds(tx, id, categoryIds);
      else if (v.categoriesMode === "replace") setQuestionCategoryIds(tx, id, categoryIds);
      if (where) {
        if (v.whereMode === "replace") tx.delete(questionSources).where(eq(questionSources.questionId, id)).run();
        if (v.whereMode === "replace" || !hasAsking(tx, id, where)) {
          // With a job, the company comes from the job; company_id is only kept for company-only askings.
          tx.insert(questionSources).values({ questionId: id, roleId: where.roleId, companyId: where.roleId ? null : where.companyId, roundId: where.roundId, interviewerId: where.interviewerId }).run();
        }
        // Region left as is: a question with none takes the job's. A region change in the same step wins.
        if (v.regionsMode === "keep") inheritJobRegions(tx, id, where.roleId);
      }
      changed += 1;
    }
    return changed;
  });
}

/**
 * What bulk tagging offers for "where it was asked": every job with its
 * company, each job's interviews numbered as on the job page, and every
 * interviewer with their company and the interviews they were on.
 */
export function whereOptions(db: AppDatabase) {
  const numbered = roundNumbers(db);
  const panel = new Map<string, string[]>();
  for (const r of db.select().from(roundInterviewers).all()) panel.set(r.interviewerId, [...(panel.get(r.interviewerId) ?? []), r.roundId]);
  return {
    companies: db.select({ id: companies.id, name: companies.name }).from(companies).orderBy(asc(companies.name)).all(),
    jobs: db
      .select({ id: roles.id, title: roles.title, companyId: roles.companyId, company: companies.name, regions: roles.regions })
      .from(roles)
      .leftJoin(companies, eq(roles.companyId, companies.id))
      .orderBy(asc(companies.name), asc(roles.title))
      .all(),
    rounds: [...numbered.values()].sort((a, b) => a.roleId.localeCompare(b.roleId) || a.number - b.number),
    interviewers: db
      .select({ id: interviewers.id, name: interviewers.name, companyId: interviewers.companyId, title: interviewers.title, role: interviewers.interviewRole, profile: interviewers.profile })
      .from(interviewers)
      .orderBy(asc(interviewers.name))
      .all()
      .map(({ title, role, profile, ...i }) => ({ ...i, detail: interviewerDetail(title, role, profile), roundIds: panel.get(i.id) ?? [] })),
  };
}
export type WhereOptions = ReturnType<typeof whereOptions>;
