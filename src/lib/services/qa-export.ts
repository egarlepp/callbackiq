import { asc, eq, inArray } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import {
  aiAnswers,
  answerLibrary,
  askedBack,
  askQuestions,
  attempts,
  companies,
  interviewRounds,
  lessons,
  questions,
  roles,
  stories,
  type CitedSentence,
  type LibraryStatus,
  type Methodology,
  type PrepStatus,
  type QuestionCategory,
} from "../db/schema";
import { askedTogetherByQuestion } from "./asked-together";
import { listQuestions } from "./bank";

/*
 * Questions and answers as a readable file to use outside the app. Unlike a
 * backup, this file is NOT encrypted: the UI asks for confirmation first.
 * Holds question text with its tags, where each was asked, best answers from
 * the library, AI drafts, practice answers, and (each optional) the questions
 * to ask interviewers with what they said, lessons learned and stories.
 * No facts, notes, transcripts of calls, pay, audio or settings: a backup
 * carries those. QA_EXPORT_TABLES says which tables this file reads, and
 * tests/backup-coverage.test.ts fails when a table is in neither list.
 */

export const QA_FORMATS = ["markdown", "csv", "json"] as const;
export type QaFormat = (typeof QA_FORMATS)[number];
/** Bumped when the JSON shape changes in a way a reader would notice. */
export const QA_JSON_VERSION = 2;

export const qaExportOptionsSchema = z.object({
  format: z.enum(QA_FORMATS).default("markdown"),
  /** Add every practice answer (transcript and score), not only library answers. */
  includePractice: z.boolean().default(true),
  /** Leave out questions with no library, AI or practice answer. */
  answeredOnly: z.boolean().default(false),
  /** Add Claude's draft answers (unverified) beside the library answers. */
  includeAi: z.boolean().default(true),
  /** Add the questions-to-ask library with what interviewers said back. */
  includeAskQuestions: z.boolean().default(true),
  includeLessons: z.boolean().default(true),
  includeStories: z.boolean().default(true),
});
export type QaExportOptions = z.infer<typeof qaExportOptionsSchema>;

export interface QaBestAnswer {
  methodology: Methodology;
  status: LibraryStatus;
  text: string;
  /** What each gap sentence still needs, in order. */
  gaps: string[];
  updatedAt: string;
}

export interface QaAiAnswer {
  methodology: Methodology;
  text: string;
  gaps: string[];
  model: string | null;
  updatedAt: string;
}

export interface QaPracticeAnswer {
  date: string;
  methodology: Methodology;
  transcript: string;
  /** 0-100, or null when not scored. */
  score: number | null;
}

export interface QaAskedTogether {
  /** Such as "Round 2 · Hiring manager interview". */
  interview: string;
  /** The other questions asked with this one, in the order asked. */
  withQuestions: string[];
}

export interface QaExportQuestion {
  question: string;
  /** Other ways the same question was worded. */
  otherWordings: string[];
  category: QuestionCategory;
  /** The user's work categories, such as "Hiring" or "Coaching". */
  categories: string[];
  theme: string | null;
  competencies: string[];
  regions: string[];
  askedIn: string[];
  prepStatus: PrepStatus | null;
  tip: string | null;
  upgrade: { whatHappened: string; stronger: string } | null;
  companies: string[];
  roles: string[];
  /** "Company · Job title" for every job it was asked for. */
  jobs: string[];
  askedBy: string[];
  askedTogether: QaAskedTogether[];
  bestAnswers: QaBestAnswer[];
  aiAnswers: QaAiAnswer[];
  practiceAnswers: QaPracticeAnswer[];
}

export interface QaAskedBack {
  /** "Company · Job title · Round name · date" */
  interview: string;
  askedAs: string | null;
  answer: string | null;
  answeredBy: string | null;
  useful: boolean;
}

export interface QaAskQuestion {
  question: string;
  /** False for a question typed on one interview's list and never saved to the library. */
  inLibrary: boolean;
  why: string | null;
  theme: string | null;
  company: string | null;
  roleTags: string[];
  audiences: string[];
  stages: string[];
  askedBack: QaAskedBack[];
}

export interface QaLesson {
  title: string;
  text: string;
  appliesTo: string;
  keptWhen: string;
  missedWhen: string;
  checkOn: boolean;
}

export interface QaStory {
  title: string;
  headline: string | null;
  situation: string;
  task: string;
  action: string;
  result: string;
  competencies: string[];
}

export interface QaExport {
  questions: QaExportQuestion[];
  /** Null when left out by the options, so a reader can tell "none" from "not exported". */
  questionsToAsk: QaAskQuestion[] | null;
  lessons: QaLesson[] | null;
  stories: QaStory[] | null;
}

/**
 * Every table the Q&A export reads. Tables not here are carried only by a full
 * backup, each with its reason in BACKUP_ONLY_TABLES.
 */
export const QA_EXPORT_TABLES = [
  "questions",
  "question_sources",
  "question_work_categories",
  "work_categories",
  "asked_together",
  "answer_library",
  "ai_answers",
  "attempts",
  "companies",
  "roles",
  "interviewers",
  "interview_rounds",
  "source_documents",
  "ask_questions",
  "asked_back",
  "lessons",
  "stories",
] as const;

/** Tables left out of the Q&A export on purpose, and why. A full backup carries all of them. */
export const BACKUP_ONLY_TABLES: Record<string, string> = {
  encrypted_files: "file records; the files themselves are encrypted",
  cv_checks: "your CV compared with job postings: kept out of plain files",
  offers: "what each job offered you: kept out of plain files",
  offer_asks: "what you ask for in an offer: kept out of plain files",
  offer_updates: "your notes on offer calls: kept out of plain files",
  negotiation_practices: "your practiced pay calls: kept out of plain files",
  job_events: "job timeline, not questions or answers",
  hiring_steps: "a job's hiring process",
  round_playbooks: "your edits to what each kind of round needs",
  prep_items: "prep checklists",
  debrief_lesson_points: "what was decided about debrief points on a job's Lessons tab",
  lesson_suggestions: "possible lessons still waiting, and what you decided about them",
  round_interviewers: "who was on each interview",
  role_likely_questions: "likely questions you saved for an interviewer role",
  calendar_links: "calendar bookings",
  job_files: "job documents",
  job_file_people: "job documents",
  job_links: "web pages saved with a job",
  person_details: "personal details interviewers shared: kept out of plain files",
  word_fixes: "speech-to-text settings",
  story_drafts: "stories the AI proposed that you have not saved yet",
  facts: "your private career facts: kept out of plain files",
  user_profile: "your profile and photo: kept out of plain files",
  practice_sessions: "session records; the answers are in attempts",
  role_question_targets: "job-fit targeting",
  question_stats: "derived practice counters",
  research_briefs: "company research",
  research_brief_additions: "company research",
  company_pack_items: "company interview packs",
  company_pack_assessments: "highlights from company interview packs",
  human_grades: "scorer calibration data",
  score_reviews: "your reviews of the AI's scores",
  answer_cleanups: "the AI's cleaned-up versions of your answers: save one as a best answer to export it",
  library_proposals: "new versions of a best answer the AI proposed: use one to export it",
  user_rubrics: "your own versions of the scoring rubrics",
  app_settings: "app settings",
  calibration_runs: "scorer calibration data",
  cheat_sheets: "cheat sheets: open and print them from the app",
  claude_usage: "AI usage log",
  speech_runs: "speech run log",
  role_profiles: "cheat sheet structures",
  role_work_categories: "role structures",
  ai_runs: "background run log",
  ai_last_runs: "background run log",
  search_index: "Search everywhere's index: built from the other tables, so backups carry it empty",
  search_index_data: "part of the search index",
  search_index_idx: "part of the search index",
  search_index_content: "part of the search index",
  search_index_docsize: "part of the search index",
  search_index_config: "part of the search index",
  __drizzle_migrations: "database version",
};

const METHOD_LABEL: Record<Methodology, string> = { classic: "Classic (STAR)", demo: "Outcome first" };

export function answerText(sentences: readonly CitedSentence[]): string {
  return sentences
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(" ");
}

const gapsOf = (sentences: readonly CitedSentence[]): string[] => sentences.flatMap((s) => (s.gap ? [s.gap] : []));

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function collectQuestions(db: AppDatabase, opts: QaExportOptions): QaExportQuestion[] {
  const bank = listQuestions(db);
  // Near-duplicate wordings point at a canonical question; their answers belong to it.
  const canonicalOf = new Map<string, string>();
  const upgrades = new Map<string, QaExportQuestion["upgrade"]>();
  for (const q of db.select({ id: questions.id, canonicalId: questions.canonicalId, upgrade: questions.upgrade }).from(questions).all()) {
    canonicalOf.set(q.id, q.canonicalId ?? q.id);
    if (q.upgrade) upgrades.set(q.id, { whatHappened: q.upgrade.whatHappened, stronger: q.upgrade.stronger });
  }
  const keyOf = (questionId: string) => canonicalOf.get(questionId) ?? questionId;

  const best = new Map<string, QaBestAnswer[]>();
  for (const e of db.select().from(answerLibrary).orderBy(asc(answerLibrary.methodology)).all()) {
    pushTo(best, keyOf(e.questionId), {
      methodology: e.methodology,
      status: e.status,
      text: answerText(e.answer),
      gaps: gapsOf(e.answer),
      updatedAt: e.updatedAt.toISOString(),
    });
  }

  const ai = new Map<string, QaAiAnswer[]>();
  if (opts.includeAi) {
    for (const e of db.select().from(aiAnswers).orderBy(asc(aiAnswers.methodology)).all()) {
      pushTo(ai, keyOf(e.questionId), {
        methodology: e.methodology,
        text: answerText(e.answer),
        gaps: gapsOf(e.answer),
        model: e.model,
        updatedAt: e.updatedAt.toISOString(),
      });
    }
  }

  const practice = new Map<string, QaPracticeAnswer[]>();
  if (opts.includePractice) {
    // Answered or scored; skipped and restarted attempts are left out.
    const rows = db
      .select({
        questionId: attempts.questionId,
        transcript: attempts.transcript,
        score: attempts.overallScore,
        methodology: attempts.methodology,
        createdAt: attempts.createdAt,
      })
      .from(attempts)
      .where(inArray(attempts.status, ["answered", "scored"]))
      .orderBy(asc(attempts.createdAt))
      .all();
    for (const a of rows) {
      if (!a.transcript?.trim()) continue;
      pushTo(practice, keyOf(a.questionId), {
        date: a.createdAt.toISOString(),
        methodology: a.methodology ?? "classic",
        transcript: a.transcript.trim(),
        score: a.score ?? null,
      });
    }
  }

  const together = askedTogetherByQuestion(db);
  return bank
    .map((q): QaExportQuestion => ({
      question: q.text,
      otherWordings: q.wordings.map((w) => w.text),
      category: q.category,
      categories: q.categories.map((c) => c.name),
      theme: q.theme,
      competencies: q.competencies,
      regions: q.regions,
      askedIn: q.askedIn,
      prepStatus: q.prepStatus,
      tip: q.tip,
      upgrade: upgrades.get(q.id) ?? null,
      companies: q.companies,
      roles: q.roles,
      jobs: q.jobs.map((j) => (j.company ? `${j.company} · ${j.title}` : j.title)),
      askedBy: q.askedBy,
      askedTogether: (together.get(q.id) ?? []).map((g) => ({
        interview: g.label,
        withQuestions: g.questions.filter((o) => o.id !== q.id).map((o) => o.text),
      })),
      bestAnswers: best.get(q.id) ?? [],
      aiAnswers: ai.get(q.id) ?? [],
      practiceAnswers: practice.get(q.id) ?? [],
    }))
    .filter((q) => !opts.answeredOnly || q.bestAnswers.length > 0 || q.aiAnswers.length > 0 || q.practiceAnswers.length > 0);
}

function collectAskQuestions(db: AppDatabase): QaAskQuestion[] {
  const companyName = new Map(db.select({ id: companies.id, name: companies.name }).from(companies).all().map((c) => [c.id, c.name]));
  const backRows = db
    .select({
      askQuestionId: askedBack.askQuestionId,
      question: askedBack.question,
      askedAs: askedBack.askedAs,
      answer: askedBack.answer,
      answeredBy: askedBack.answeredBy,
      useful: askedBack.useful,
      roundName: interviewRounds.name,
      date: interviewRounds.date,
      jobTitle: roles.title,
      companyId: roles.companyId,
    })
    .from(askedBack)
    .innerJoin(interviewRounds, eq(interviewRounds.id, askedBack.roundId))
    .innerJoin(roles, eq(roles.id, interviewRounds.roleId))
    .orderBy(asc(interviewRounds.date), asc(askedBack.createdAt))
    .all();
  const byQuestion = new Map<string, QaAskedBack[]>();
  const typedOnly = new Map<string, QaAskedBack[]>();
  for (const r of backRows) {
    const company = r.companyId ? companyName.get(r.companyId) : undefined;
    const item: QaAskedBack = {
      interview: [company, r.jobTitle, r.roundName, r.date].filter(Boolean).join(" · "),
      askedAs: r.askedAs,
      answer: r.answer,
      answeredBy: r.answeredBy,
      useful: r.useful,
    };
    if (r.askQuestionId) pushTo(byQuestion, r.askQuestionId, item);
    else pushTo(typedOnly, r.question, item);
  }
  const library = db
    .select()
    .from(askQuestions)
    .orderBy(asc(askQuestions.createdAt))
    .all()
    .map(
      (q): QaAskQuestion => ({
        question: q.text,
        inLibrary: true,
        why: q.why,
        theme: q.theme,
        company: q.companyId ? (companyName.get(q.companyId) ?? null) : null,
        roleTags: q.roleTags,
        audiences: q.audiences,
        stages: q.stages,
        askedBack: byQuestion.get(q.id) ?? [],
      }),
    );
  const others = [...typedOnly].map(
    ([question, askedBackRows]): QaAskQuestion => ({
      question,
      inLibrary: false,
      why: null,
      theme: null,
      company: null,
      roleTags: [],
      audiences: [],
      stages: [],
      askedBack: askedBackRows,
    }),
  );
  return [...library, ...others];
}

function collectLessons(db: AppDatabase): QaLesson[] {
  return db
    .select()
    .from(lessons)
    .orderBy(asc(lessons.createdAt))
    .all()
    .map((l) => ({ title: l.title, text: l.text, appliesTo: l.appliesTo, keptWhen: l.keptWhen, missedWhen: l.missedWhen, checkOn: l.checkOn }));
}

function collectStories(db: AppDatabase): QaStory[] {
  return db
    .select()
    .from(stories)
    .orderBy(asc(stories.createdAt))
    .all()
    .map((s) => ({
      title: s.title,
      headline: s.headline,
      situation: s.situation,
      task: s.task,
      action: s.action,
      result: s.result,
      competencies: s.competencies,
    }));
}

/** Every bank question with its answers (oldest question first), plus the optional sections. */
export function collectQaExport(db: AppDatabase, input: z.input<typeof qaExportOptionsSchema> = {}): QaExport {
  const opts = qaExportOptionsSchema.parse(input);
  return {
    questions: collectQuestions(db, opts),
    questionsToAsk: opts.includeAskQuestions ? collectAskQuestions(db) : null,
    lessons: opts.includeLessons ? collectLessons(db) : null,
    stories: opts.includeStories ? collectStories(db) : null,
  };
}

// ── CSV ─────────────────────────────────────────────────────────────────────

/** Quotes a CSV cell, and defuses spreadsheet formulas (=, +, -, @ at the start). */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function csvFile(rows: readonly (readonly string[])[]): string {
  return "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const CSV_HEADER = [
  "Question",
  "Category",
  "Your categories",
  "Theme",
  "Regions",
  "Companies",
  "Roles",
  "Asked by",
  "Asked together with",
  "Answer type",
  "Methodology",
  "Status",
  "Score",
  "Date",
  "Answer",
];

/** One row per answer; a question with no answers gets one row with the answer columns empty. */
export function qaCsv(items: readonly QaExportQuestion[]): string {
  const rows: string[][] = [];
  for (const q of items) {
    const base = [
      q.question,
      q.category,
      q.categories.join("; "),
      q.theme ?? "",
      q.regions.join("; "),
      q.companies.join("; "),
      q.roles.join("; "),
      q.askedBy.join("; "),
      [...new Set(q.askedTogether.flatMap((g) => g.withQuestions))].join("; "),
    ];
    if (!q.bestAnswers.length && !q.aiAnswers.length && !q.practiceAnswers.length) rows.push([...base, "", "", "", "", "", ""]);
    for (const b of q.bestAnswers) {
      rows.push([...base, "Best answer", METHOD_LABEL[b.methodology], b.status, "", b.updatedAt.slice(0, 10), b.text]);
    }
    for (const a of q.aiAnswers) {
      rows.push([...base, "AI draft", METHOD_LABEL[a.methodology], "unverified", "", a.updatedAt.slice(0, 10), a.text]);
    }
    for (const p of q.practiceAnswers) {
      rows.push([...base, "Practice", METHOD_LABEL[p.methodology], "", p.score === null ? "" : String(p.score), p.date.slice(0, 10), p.transcript]);
    }
  }
  return csvFile([CSV_HEADER, ...rows]);
}

/** One row per time a question was asked back; a question never asked gets one row. */
export function askCsv(items: readonly QaAskQuestion[]): string {
  const header = ["Question", "In library", "Why ask", "Theme", "Company", "Job kinds", "Who to ask", "When", "Interview", "Asked as", "Their answer", "Answered by", "Useful"];
  const rows: string[][] = [];
  for (const q of items) {
    const base = [q.question, q.inLibrary ? "yes" : "no", q.why ?? "", q.theme ?? "", q.company ?? "", q.roleTags.join("; "), q.audiences.join("; "), q.stages.join("; ")];
    if (!q.askedBack.length) rows.push([...base, "", "", "", "", ""]);
    for (const b of q.askedBack) rows.push([...base, b.interview, b.askedAs ?? "", b.answer ?? "", b.answeredBy ?? "", b.useful ? "yes" : ""]);
  }
  return csvFile([header, ...rows]);
}

export function lessonsCsv(items: readonly QaLesson[]): string {
  return csvFile([
    ["Lesson", "Details", "Applies to", "Kept when", "Missed when", "Checked on calls"],
    ...items.map((l) => [l.title, l.text, l.appliesTo, l.keptWhen, l.missedWhen, l.checkOn ? "yes" : "no"]),
  ]);
}

export function storiesCsv(items: readonly QaStory[]): string {
  return csvFile([
    ["Story", "Headline", "Situation", "Task", "Action", "Result", "Competencies"],
    ...items.map((s) => [s.title, s.headline ?? "", s.situation, s.task, s.action, s.result, s.competencies.join("; ")]),
  ]);
}

// ── Markdown ────────────────────────────────────────────────────────────────

/** Markdown text can't start a heading, list or block by accident. */
function mdLine(value: string): string {
  return value.replace(/\r?\n+/g, " ").replace(/^([#>*+-]|\d+\.)\s/, "\\$1 ");
}

function mdBlock(value: string): string {
  return value
    .split(/\r?\n/)
    .map((l) => `> ${l.replace(/^([#>])/, "\\$1")}`)
    .join("\n");
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function mdQuestions(out: string[], items: readonly QaExportQuestion[]): void {
  items.forEach((q, i) => {
    out.push(`## ${i + 1}. ${mdLine(q.question)}`, "");
    const meta = [`**Type:** ${q.category}`];
    if (q.categories.length) meta.push(`**Categories:** ${q.categories.map(mdLine).join(", ")}`);
    if (q.theme) meta.push(`**Theme:** ${mdLine(q.theme)}`);
    if (q.companies.length) meta.push(`**Companies:** ${q.companies.map(mdLine).join(", ")}`);
    if (q.jobs.length) meta.push(`**Jobs:** ${q.jobs.map(mdLine).join(", ")}`);
    if (q.askedBy.length) meta.push(`**Asked by:** ${q.askedBy.map(mdLine).join(", ")}`);
    if (q.askedIn.length) meta.push(`**Asked in:** ${q.askedIn.map(mdLine).join(", ")}`);
    if (q.regions.length) meta.push(`**Regions:** ${q.regions.map(mdLine).join(", ")}`);
    if (q.competencies.length) meta.push(`**Competencies:** ${q.competencies.map(mdLine).join(", ")}`);
    if (q.prepStatus) meta.push(`**Prep:** ${q.prepStatus}`);
    out.push(meta.join("  \n"), "");
    if (q.otherWordings.length) out.push("Also asked as:", "", ...q.otherWordings.map((w) => `- ${mdLine(w)}`), "");
    for (const g of q.askedTogether) {
      out.push(`Asked together in ${mdLine(g.interview)} with:`, "", ...g.withQuestions.map((w) => `- ${mdLine(w)}`), "");
    }
    if (q.tip) out.push(`**Tip:** ${mdLine(q.tip)}`, "");
    if (q.upgrade) {
      out.push("### Answer upgrade", "", `**What happened:** ${mdLine(q.upgrade.whatHappened)}`, "", mdBlock(q.upgrade.stronger), "");
    }
    for (const b of q.bestAnswers) {
      out.push(`### Best answer, ${METHOD_LABEL[b.methodology]} (${b.status})`, "", mdBlock(b.text || "(empty)"), "");
      if (b.gaps.length) out.push("Still needs:", "", ...b.gaps.map((g) => `- ${mdLine(g)}`), "");
    }
    for (const a of q.aiAnswers) {
      out.push(`### AI draft, ${METHOD_LABEL[a.methodology]} (unverified)`, "", mdBlock(a.text || "(empty)"), "");
      if (a.gaps.length) out.push("Still needs:", "", ...a.gaps.map((g) => `- ${mdLine(g)}`), "");
    }
    if (q.practiceAnswers.length) {
      out.push("### Practice answers", "");
      for (const p of q.practiceAnswers) {
        const score = p.score === null ? "not scored" : `score ${p.score}`;
        out.push(`**${p.date.slice(0, 10)}**, ${METHOD_LABEL[p.methodology]}, ${score}`, "", mdBlock(p.transcript), "");
      }
    }
    if (!q.bestAnswers.length && !q.aiAnswers.length && !q.practiceAnswers.length) out.push("_No answers yet._", "");
  });
}

export function qaMarkdown(data: QaExport, exportedAt: Date): string {
  const parts = [plural(data.questions.length, "question")];
  if (data.questionsToAsk) parts.push(plural(data.questionsToAsk.length, "question to ask", "questions to ask"));
  if (data.lessons) parts.push(plural(data.lessons.length, "lesson"));
  if (data.stories) parts.push(plural(data.stories.length, "story", "stories"));
  const out: string[] = [
    "# Interview questions and answers",
    "",
    `Exported from CallbackIQ on ${exportedAt.toISOString().slice(0, 10)}. ${parts.join(", ")}.`,
    "",
  ];
  mdQuestions(out, data.questions);
  if (data.questionsToAsk) {
    out.push("# Questions to ask", "");
    if (!data.questionsToAsk.length) out.push("_None yet._", "");
    data.questionsToAsk.forEach((q, i) => {
      out.push(`## ${i + 1}. ${mdLine(q.question)}`, "");
      const meta: string[] = [];
      if (!q.inLibrary) meta.push("**Not in your library:** typed on an interview's list");
      if (q.why) meta.push(`**Why ask:** ${mdLine(q.why)}`);
      if (q.theme) meta.push(`**Theme:** ${mdLine(q.theme)}`);
      if (q.company) meta.push(`**Company:** ${mdLine(q.company)}`);
      if (q.audiences.length) meta.push(`**Who to ask:** ${q.audiences.map(mdLine).join(", ")}`);
      if (q.stages.length) meta.push(`**When:** ${q.stages.map(mdLine).join(", ")}`);
      if (q.roleTags.length) meta.push(`**Job kinds:** ${q.roleTags.map(mdLine).join(", ")}`);
      if (meta.length) out.push(meta.join("  \n"), "");
      for (const b of q.askedBack) {
        const who = b.answeredBy ? `, ${mdLine(b.answeredBy)}` : "";
        out.push(`**${mdLine(b.interview)}**${who}${b.useful ? " ★" : ""}`, "");
        if (b.askedAs) out.push(`Asked as: ${mdLine(b.askedAs)}`, "");
        out.push(mdBlock(b.answer?.trim() || "(no answer noted)"), "");
      }
    });
  }
  if (data.lessons) {
    out.push("# Lessons learned", "");
    if (!data.lessons.length) out.push("_None yet._", "");
    for (const l of data.lessons) {
      out.push(`## ${mdLine(l.title)}`, "");
      if (l.text.trim()) out.push(mdBlock(l.text.trim()), "");
      const meta: string[] = [];
      if (l.appliesTo) meta.push(`**Applies to:** ${mdLine(l.appliesTo)}`);
      if (l.keptWhen) meta.push(`**Kept when:** ${mdLine(l.keptWhen)}`);
      if (l.missedWhen) meta.push(`**Missed when:** ${mdLine(l.missedWhen)}`);
      if (meta.length) out.push(meta.join("  \n"), "");
    }
  }
  if (data.stories) {
    out.push("# Stories", "");
    if (!data.stories.length) out.push("_None yet._", "");
    for (const s of data.stories) {
      out.push(`## ${mdLine(s.title)}`, "");
      if (s.headline) out.push(`**Headline:** ${mdLine(s.headline)}`, "");
      for (const [label, text] of [
        ["Situation", s.situation],
        ["Task", s.task],
        ["Action", s.action],
        ["Result", s.result],
      ] as const) {
        if (text.trim()) out.push(`**${label}**`, "", mdBlock(text.trim()), "");
      }
      if (s.competencies.length) out.push(`**Competencies:** ${s.competencies.map(mdLine).join(", ")}`, "");
    }
  }
  return out.join("\n");
}

// ── Rendering ───────────────────────────────────────────────────────────────

export interface RenderedExport {
  body: string | Uint8Array;
  contentType: string;
  extension: string;
}

/**
 * The file to download. CSV is one table per file, so CSV with any optional
 * section turned on becomes a ZIP of CSV files; with questions only it stays
 * one CSV, as before.
 */
export function renderQaExport(data: QaExport, format: QaFormat, exportedAt = new Date()): RenderedExport {
  switch (format) {
    case "csv": {
      const sheets: Record<string, string> = {};
      if (data.questionsToAsk) sheets["questions-to-ask.csv"] = askCsv(data.questionsToAsk);
      if (data.lessons) sheets["lessons.csv"] = lessonsCsv(data.lessons);
      if (data.stories) sheets["stories.csv"] = storiesCsv(data.stories);
      const questionsCsv = qaCsv(data.questions);
      if (!Object.keys(sheets).length) return { body: questionsCsv, contentType: "text/csv; charset=utf-8", extension: "csv" };
      const files = Object.fromEntries(Object.entries({ "questions.csv": questionsCsv, ...sheets }).map(([name, text]) => [name, strToU8(text)]));
      return { body: zipSync(files, { mtime: exportedAt }), contentType: "application/zip", extension: "zip" };
    }
    case "json":
      return {
        body: JSON.stringify({ exportedAt: exportedAt.toISOString(), source: "CallbackIQ", version: QA_JSON_VERSION, ...data }, null, 2),
        contentType: "application/json; charset=utf-8",
        extension: "json",
      };
    case "markdown":
      return { body: qaMarkdown(data, exportedAt), contentType: "text/markdown; charset=utf-8", extension: "md" };
  }
}
