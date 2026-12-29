import { sql } from "drizzle-orm";
import type { CvCheckResult } from "../jobs/cv-check";
import type { NegotiationDebrief } from "../ai/negotiation";
import type { CallKind, CheckOutcome, Manner, PracticeTurn, SharedTerms } from "../jobs/negotiation";
import type { Ratings } from "../jobs/offer";
import type { SheetProfile } from "../cheatsheet/role-profile";
import type { CleanKeyPoint, CleanSentence } from "../ai/clean-answer";
import type { BriefDigests, BriefSettings } from "../jobs/brief";
import type { PlaybookList, RoundPlaybook } from "../jobs/round-playbooks";
import { blob, index, integer, real, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { PERSON_DETAIL_KINDS, type PersonDetailKind } from "../people/detail-kinds";

/*
 * Portability: no SQLite-only features (no FTS, no JSON1 queries, no
 * WITHOUT ROWID), text UUID ids and integer timestamps, so a later move to
 * Postgres is a driver and migration change, not a rewrite.
 */

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`);
const updatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`)
    .$onUpdateFn(() => new Date());

/** Prep status a user sets on a question by hand, in this order. */
export const PREP_STATUSES = ["todo", "working", "ready", "skip"] as const;
export type PrepStatus = (typeof PREP_STATUSES)[number];

export const QUESTION_CATEGORIES = [
  "behavioral",
  "technical",
  "situational",
  "motivation",
  "curveball",
  "closing",
] as const;
export type QuestionCategory = (typeof QUESTION_CATEGORIES)[number];

/**
 * How an answer is structured and scored. "classic" is STAR; "demo" treats the
 * interview as a live demo of the candidate (headline first, one optional
 * check-in, a strong close). Both live side by side; classic is the default.
 */
export const METHODOLOGIES = ["classic", "demo"] as const;
export type Methodology = (typeof METHODOLOGIES)[number];
export const DEFAULT_METHODOLOGY: Methodology = "classic";

/** "answers" is a document of model answers (such as an interview playbook) used to seed the best-answer library. */
/** "web_profile" is a snapshot of the user's public GitHub profile or portfolio page. */
/**
 * Steps that can run with question extraction, picked on the Import page or the
 * Extract step. Each uses the transcript's interview, so they are only offered
 * when it is tied to one. "debrief" and "thankYou" run right after extraction;
 * "prepQuestions" and "bestAnswers" need the reviewed questions, so they run
 * when the review is saved.
 */
export const EXTRACT_OPTIONS = ["debrief", "thankYou", "prepQuestions", "bestAnswers"] as const;
export type ExtractOption = (typeof EXTRACT_OPTIONS)[number];

/** What the user picked to run with extraction, and how each step went. */
export interface ExtractPlan {
  picks: ExtractOption[];
  /** One per step that has run, its latest run. Detail is the app's own wording and code an error code, never Claude's text. */
  results: { option: ExtractOption; ok: boolean; detail: string; code?: string; at: number }[];
}

/**
 * Who said what in a transcript, set by Claude's speaker labels or by the user
 * naming speakers by hand. Each part is one short paragraph of the words, in
 * order, with the speaker who said it. The source's text is rebuilt from these
 * parts. Labeling never changes a word; only the user's own text edits do.
 */
export interface TranscriptSpeakers {
  speakers: { id: string; name: string }[];
  /**
   * startMs: when the part starts, in ms from the start of the recording. Only set when the times came from a recording.
   * confidence: how sure the recording's audio was of the part's speaker (0.5 to 1), when the audio was used.
   * review: the part is marked for the user to check: the audio couldn't tell ("unclear"), or it and Claude disagreed ("disagree"), or the voice and the loudness disagreed ("voice").
   */
  parts: { speaker: string; text: string; startMs?: number; confidence?: number; review?: "unclear" | "disagree" | "voice" }[];
  /** "audio": from the recording's loudness alone; "audio+claude": the audio said who spoke, Claude named them. "text": from the names already in the imported text. */
  labeledBy: "claude" | "manual" | "audio" | "audio+claude" | "text";
  /** The user changed the words by hand (fixing transcription errors). Undo puts back the text as imported. */
  textEdited?: boolean;
}

/** One loudness group of a recording's words: its average level and spread, in dB, and its share of the words. */
export interface SpeakerLevelGroup {
  meanDb: number;
  sdDb: number;
  share: number;
}

/** How a recording's word levels split into a loud and a quiet group, and whether they are far enough apart to tell speakers by. */
export interface SpeakerLevelFit {
  loud: SpeakerLevelGroup;
  quiet: SpeakerLevelGroup;
  gapDb: number;
  /** The gap over the pooled spread. */
  separation: number;
  separable: boolean;
}

/**
 * What a recording's audio says about who spoke: the loudness of each word of
 * the text as imported (dB, lined up with wordTimes), measured on this
 * computer. No audio is kept here, only one number per word.
 */
/** How a recording's two voices (from voice separation) line up with its loudness. */
export interface SpeakerVoiceFit {
  /** Which voice (0 or 1) is the user: the one that is louder, or that falls in the loud group. */
  loudVoice: 0 | 1;
  /** Share of the words given to each voice; the rest had no voice or both at once. */
  shares: [number, number];
  /** When loudness can tell the sides apart: the share of clearly placed words where the voice and loudness agree. */
  agreement: number | null;
  /** The voices split the words into two real speakers, and don't contradict the loudness. */
  usable: boolean;
}

export interface SpeakerAudio {
  method: "level";
  version: 1;
  levels: number[];
  fit: SpeakerLevelFit;
  /** Each word's voice from voice separation (0 or 1), null for no voice or both at once. Absent until the voices are separated. */
  voices?: (0 | 1 | null)[];
  voiceFit?: SpeakerVoiceFit;
}

/**
 * How a transcript's call actually went, split by Claude into the parts that
 * happened, each matched to the run of show planned for the interview when it
 * fits one. Parts are pointed at by index into the speaker parts; times are
 * worked out from those parts when shown.
 */
export interface TranscriptSections {
  /** The run of show the sections were compared with, as it was then. Empty when the transcript had no interview. */
  planned: RunOfShowSegment[];
  sections: {
    title: string;
    /** Index into planned, or null when this part of the call wasn't in the plan. */
    plannedIndex: number | null;
    /** Index of the speaker part this section starts at. */
    startPart: number;
    /** One sentence on what happened in it. */
    summary: string;
  }[];
  /** partsFingerprint of the speaker parts the sections were made from: a different one means the transcript changed since. */
  partsKey: string;
  createdAt: string;
}

/**
 * How a lesson is checked against a call: by the model in each answer or across
 * the whole call, counted by the app with no AI, or never (a reminder).
 */
export const LESSON_CHECK_KINDS = ["answer", "call", "count", "reminder"] as const;
export type LessonCheckKind = (typeof LESSON_CHECK_KINDS)[number];

/** What a counted lesson measures (see src/lib/lessons/counted.ts). */
export const COUNT_METRICS = ["fillers", "lead_in", "length", "hedges", "numbers"] as const;
export type CountMetric = (typeof COUNT_METRICS)[number];

/** One place in the call a lesson check points at. */
export interface LessonFinding {
  /** Index of the speaker part the answer starts at. */
  part: number;
  /** A short quote from that answer, checked to be in the transcript. Empty when none was given or it was not found. */
  quote: string;
  /** One sentence on what happened. */
  note: string;
  /** When it was said, for a counted finding, which can come from another transcript of the call than the model's. */
  at?: { ms: number; exact: boolean };
}

/** How one lesson went in one call. */
export interface LessonCallResult {
  /** The lesson as it was when scored; it may have been deleted since, and the title below still shows. */
  lessonId: string | null;
  /** The lesson's headline and check as they were when the call was scored. */
  title: string;
  kind: Exclude<LessonCheckKind, "reminder" | "count">;
  /** Set when the app counted it instead of a model judging it: the figure, such as "6.8 a minute". Never stored. */
  counted?: string;
  /** Answers (or, for a whole-call check, 1) the lesson applied to. 0: it never came up. */
  applicable: number;
  /** Of those, how many kept the lesson. */
  kept: number;
  /** One sentence on where it showed. */
  summary: string;
  /** Where the lesson was missed, in call order. */
  missed: LessonFinding[];
  /** The clearest place it was kept, when there is one. */
  best: LessonFinding | null;
}

/**
 * A call scored against the user's lessons learned. Stored on the transcript
 * it was read from; the words stay in the transcript, only short quotes are kept here.
 */
export interface TranscriptLessonCheck {
  results: LessonCallResult[];
  /** How many of the user's answers the call had. */
  answers: number;
  /** partsFingerprint of the speaker parts it was scored from. */
  partsKey: string;
  /** The model that answered. */
  model: string;
  createdAt: string;
}

export const SOURCE_KINDS = ["cv", "linkedin", "transcript", "notes", "job_description", "answers", "web_profile"] as const;
/** "audio" is a whole recorded interview, transcribed on this computer before extraction. "html" is an interview playbook page. */
export const SOURCE_FORMATS = ["markdown", "text", "docx", "pdf", "linkedin_zip", "pasted", "audio", "html"] as const;
export const INGEST_STATUSES = ["pending", "parsed", "reviewed", "failed"] as const;
export const FACT_TYPES = ["role", "achievement", "metric", "skill", "education", "other", "recommendation"] as const;
/** Fact types Claude may return when reading a CV or profile. Recommendations only come from a LinkedIn export, as quotes. */
export const EXTRACTED_FACT_TYPES = ["role", "achievement", "metric", "skill", "education", "other"] as const;
export type FactType = (typeof FACT_TYPES)[number];
export const SESSION_MODES = ["practice", "mock", "import", "flashcard"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];
/** "answered" is a mock interview answer that is saved but not scored until the debrief. */
export const ATTEMPT_STATUSES = ["pending", "answered", "scored", "restarted", "skipped"] as const;
/**
 * Where an attempt's transcript came from. "imported" is an answer pulled out of
 * an interview transcript; "whisper" is any local speech model (the name predates
 * the model picker and is kept so stored rows stay valid; the attempt's
 * `transcriber` column says which model); "captions" is the browser's live captions, used only
 * when no local transcriber is set up; "edited" is any of these after the user changed it.
 */
export const TRANSCRIPT_SOURCES = ["imported", "whisper", "captions", "typed", "edited"] as const;
export type TranscriptSource = (typeof TRANSCRIPT_SOURCES)[number];

export interface JobCompetency {
  name: string;
  /** 3 = core to the role, 2 = important, 1 = nice to have. */
  weight: number;
  /** The job description's words this competency rests on. */
  evidence: string;
}

export interface JobAnalysis {
  summary: string;
  competencies: JobCompetency[];
}

/** Model answers pulled from an "answers" document, held for review before they reach the library. */
export interface StoredAnswerImport {
  methodology: Methodology;
  items: {
    question: string;
    /** Bank question the model matched this to, if any. */
    matchedQuestionId: string | null;
    category: QuestionCategory;
    answer: CitedSentence[];
    /** Playbook imports only: the outcome-first answer, saved to the Demo slot. */
    demoAnswer?: CitedSentence[] | null;
    /** Playbook imports only: the playbook section. */
    theme?: string | null;
    /** Playbook imports only: kinds of round it came up in. */
    askedIn?: string[];
    /** Playbook imports only: coaching notes, one per line. */
    tip?: string | null;
  }[];
  /** "playbook" when read locally from a playbook HTML page; absent when Claude read the document. */
  reader?: "playbook";
  /** Playbook imports only: the other panels of the playbook, offered on the review screen. */
  extras?: {
    proof: { label: string; text: string }[];
    lessons: { title: string; text: string }[];
    upgrades: { question: string; askedIn: string[]; whatHappened: string; stronger: string }[];
  };
}

export interface AnswerUpgrade {
  /** What went wrong when this was answered in a real interview. */
  whatHappened: string;
  /** The stronger answer to rehearse. */
  stronger: string;
  /** The round it happened in, such as "Technical round". */
  askedIn: string[];
}

/** Extraction output as stored for review; mirrors ExtractionResult in ai/extract-questions. */
export interface StoredExtraction {
  questions: {
    question: string;
    verbatim: string;
    answer: string;
    askedBy: string | null;
    category: QuestionCategory;
    competencies: string[];
    followUpOf: number | null;
    difficulty: number;
    /** Interviewer turns just before the question; absent on extractions made before it existed. */
    context?: string;
    /** Category names Claude picked from the user's list (or proposed); absent on extractions made before categories. */
    categories?: string[];
    /** Review choices kept while the review waits (Suggest categories reloads the page): category picks as the form sends them (ids or "new:<name>"). */
    chosen?: string[];
    /** Unticked on the review. */
    excluded?: boolean;
    /** Combined into this earlier question on the review. */
    combineWith?: number | null;
    /** Bank question picked to merge into on the review ("" keeps it new). */
    mergeInto?: string;
  }[];
  interviewers: { name: string; title: string | null }[];
  /** Questions the candidate asked the interviewers, with what was said back. Absent on older extractions. */
  candidateQuestions?: { question: string; answer: string; answeredBy: string | null }[];
  couldHaveAsked?: CouldHaveAsked[];
}

// ── Files ───────────────────────────────────────────────────────────────────

/** Registry of encrypted files in data/files. The original name exists only here. */
export const encryptedFiles = sqliteTable("encrypted_files", {
  id: text("id").primaryKey(),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  createdAt: createdAt(),
});

// ── Companies, roles, interviewers ──────────────────────────────────────────

/** A question the candidate did not ask but the call left open, from the transcript. */
export interface CouldHaveAsked {
  question: string;
  /** The moment in the call that makes it worth asking. */
  why: string;
}

/**
 * The user's own pairing of a question asked in the call with a likely
 * question from before it. `before` is the likely question's normalized
 * wording; null means "not one of the likely questions", which overrides a
 * match found by wording.
 */
export interface QuestionMatch {
  askedId: string;
  before: string | null;
}

/** A question Claude expects in a later round, waiting for the user to accept it. */
export interface PrepQuestionSuggestion {
  text: string;
  category: QuestionCategory;
  /** One line on why it is likely, tied to what was asked. */
  why: string;
}

/** Hiring pipeline stages for a job, in order. */
export const JOB_STAGES = ["saved", "applied", "screen", "onsite", "offer", "closed"] as const;
export type JobStage = (typeof JOB_STAGES)[number];
export const JOB_OUTCOMES = ["accepted", "declined", "rejected", "withdrawn"] as const;
export type JobOutcome = (typeof JOB_OUTCOMES)[number];
/** Where the job is done. */
export const WORK_ARRANGEMENTS = ["onsite", "remote", "hybrid"] as const;
export type WorkArrangement = (typeof WORK_ARRANGEMENTS)[number];

export const companies = sqliteTable(
  "companies",
  {
    id: id(),
    name: text("name").notNull(),
    notes: text("notes"),
    /** The company's website (http or https only). Jobs keep their own copy in roles.company_url. */
    website: text("website"),
    /** Headquarters, such as "Austin, Texas, USA": typed by the user, or filled by a research brief while empty. */
    hq: text("hq"),
    /** The user's pick from COMPANY_ICONS (the space the company is in); null shows the default. */
    icon: text("icon"),
    /** The user's pick from COMPANY_COLORS; null follows the icon's space or the name. */
    color: text("color"),
    /** What the company does, in a sentence or two: typed, or filled by a research brief while empty (as are the four below). */
    summary: text("summary"),
    /** The year it was founded, as text ("2014"). */
    founded: text("founded"),
    /** Roughly how many people work there, as text ("about 1,200"). */
    employees: text("employees"),
    /** Public with its ticker, or private with its latest funding. */
    ownership: text("ownership"),
    /** Who runs it. */
    ceo: text("ceo"),
    /** The About card details the latest research found (a brief or Fill details), offered where they differ from the company's own. */
    foundDetails: text("found_details", { mode: "json" }).$type<Record<string, string | null>>(),
    /** When foundDetails was researched. */
    foundDetailsAt: integer("found_details_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("companies_name_uq").on(t.name)],
);

export const roles = sqliteTable(
  "roles",
  {
    id: id(),
    companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    jobDescriptionDocId: text("job_description_doc_id").references((): AnySQLiteColumn => sourceDocuments.id, {
      onDelete: "set null",
    }),
    /**
     * The CV the user sent (or plans to send) for this job: one of their CV
     * imports on the Profile page. Not part of the job brief; its text goes to
     * the AI only when the user runs the CV check (cv_checks).
     */
    cvDocId: text("cv_doc_id").references((): AnySQLiteColumn => sourceDocuments.id, { onDelete: "set null" }),
    /** Competencies extracted from the job description, editable by the user. */
    competencies: text("competencies", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** The last job-description analysis: weighted competencies with the words they came from. */
    jdAnalysis: text("jd_analysis", { mode: "json" }).$type<JobAnalysis>(),
    analyzedAt: integer("analyzed_at", { mode: "timestamp_ms" }),
    analyzedModel: text("analyzed_model"),
    /**
     * Pay as the user wrote it, such as "$180k base + 15% bonus". Free text so
     * any currency or structure fits. Sensitive: never logged or sent to Claude.
     */
    pay: text("pay"),
    /** Where the job stands in the hiring pipeline. */
    stage: text("stage", { enum: JOB_STAGES }).notNull().default("applied"),
    /** How it ended; set when the stage is "closed" (or an offer was answered). */
    outcome: text("outcome", { enum: JOB_OUTCOMES }),
    /** When the user put the whole job on hold; null while it is active. Closing the job clears it. */
    pausedAt: integer("paused_at", { mode: "timestamp_ms" }),
    /** The user's own notes for Claude about this job, added to the job brief. */
    briefNotes: text("brief_notes"),
    /** Job brief sections the user turned off (keys of JOB_BRIEF_SECTIONS). */
    briefExcluded: text("brief_excluded", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Each brief section's weight (off, low, normal, high) and mode (digest or full); null means the defaults. */
    briefSettings: text("brief_settings", { mode: "json" }).$type<BriefSettings>(),
    /** Digests Claude wrote of this job's long brief sources (debriefs, questions asked, research), keyed by source. */
    briefDigests: text("brief_digests", { mode: "json" }).$type<BriefDigests>(),
    /** Onsite, remote or hybrid; null when not known yet. */
    workArrangement: text("work_arrangement", { enum: WORK_ARRANGEMENTS }),
    /**
     * Regions the job covers, such as "EMEA" or "NAM East", from the shared
     * region list (src/lib/questions/regions.ts). Several allowed. Questions
     * asked for the job take these when they have none of their own.
     */
    regions: text("regions", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /**
     * The job's role profile for cheat sheets: role, industry, level, hands-on
     * share and the sheet structure built from them (see
     * lib/cheatsheet/role-profile.ts). Sheets follow it once it is saved in the
     * review step. Null until the user starts one.
     */
    sheetProfile: text("sheet_profile", { mode: "json" }).$type<SheetProfile>(),
    /**
     * The role from the Roles page this job is for. With no sheet_profile of
     * its own the job's cheat sheets follow the role's structure; a
     * sheet_profile here is the job's own version and wins. The role's
     * question categories come first when tagging this job's questions.
     */
    roleProfileId: text("role_profile_id").references((): AnySQLiteColumn => roleProfiles.id, { onDelete: "set null" }),
    /** The company's website (http or https only). */
    companyUrl: text("company_url"),
    /** The job posting (http or https only). */
    roleUrl: text("role_url"),
    /** The user's own summary of the job, in their words. Can go in the job brief. */
    about: text("about"),
    /**
     * What the user wants from this job: pay aside, growth, team, mission.
     * Personal: kept out of the job brief, never sent to Claude.
     */
    whatsInItForMe: text("whats_in_it_for_me"),
    /**
     * Claude's last read of the hiring process, waiting for the user to add
     * rounds from it. Nothing in it is part of the plan until the user adds it.
     */
    processProposal: text("process_proposal", { mode: "json" }).$type<ProcessProposal>(),
    processProposalAt: integer("process_proposal_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("roles_company_title_uq").on(t.companyId, t.title)],
);

/**
 * What the AI made of one CV against one job's posting: one row per CV per
 * job, replaced by the next check. Kept until the job or the CV is deleted.
 */
export const cvChecks = sqliteTable(
  "cv_checks",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    cvDocId: text("cv_doc_id")
      .notNull()
      .references((): AnySQLiteColumn => sourceDocuments.id, { onDelete: "cascade" }),
    /** The posting that was read; the check is out of date once the job has another one. */
    jobDescriptionDocId: text("job_description_doc_id").references((): AnySQLiteColumn => sourceDocuments.id, { onDelete: "set null" }),
    result: text("result", { mode: "json" }).$type<CvCheckResult>().notNull(),
    model: text("model").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("cv_checks_role_cv_uq").on(t.roleId, t.cvDocId)],
);

// ── Offers ──────────────────────────────────────────────────────────────────

/** What an ask can be about. "other" carries its own name in `label`. */
export const OFFER_TERMS = ["base", "bonus", "signOn", "equity", "daysOff", "startDate", "answerBy", "location", "other"] as const;
export type OfferTerm = (typeof OFFER_TERMS)[number];
export const ASK_STATUSES = ["to_ask", "asked", "agreed", "refused", "not_asking"] as const;
export type AskStatus = (typeof ASK_STATUSES)[number];

/**
 * The offer a job made, one per job, as it was first made: what they later
 * agree to is on the ask. Amounts are whole units of `currency` a year.
 * Private: never logged. Nothing here goes to the AI, except the terms and
 * asks the user ticks for one negotiation practice.
 */
export const offers = sqliteTable(
  "offers",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    /** Three letters, such as "USD". */
    currency: text("currency").notNull().default("USD"),
    /** One unit of `currency` in the currency offers are compared in, typed by the user. */
    rate: real("rate").notNull().default(1),
    base: real("base"),
    bonusPct: real("bonus_pct"),
    signOn: real("sign_on"),
    /** Equity vesting in a year at today's value. */
    equityYear: real("equity_year"),
    /** How much of that value the user counts, 0 to 100. */
    equityCount: real("equity_count").notNull().default(100),
    equityNote: text("equity_note"),
    matchPct: real("match_pct"),
    /** What health cover costs the user in a year. */
    health: real("health"),
    daysOff: real("days_off"),
    location: text("location"),
    startDate: text("start_date"),
    receivedOn: text("received_on"),
    answerBy: text("answer_by"),
    answerTime: text("answer_time"),
    targetBase: real("target_base"),
    /** The lowest base the user would take. Only ever shown on the job's Offer tab. */
    lowestBase: real("lowest_base"),
    ratings: text("ratings", { mode: "json" }).$type<Ratings>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("offers_role_uq").on(t.roleId)],
);

/** What the user asks to change in an offer, and where each ask stands. */
export const offerAsks = sqliteTable(
  "offer_asks",
  {
    id: id(),
    offerId: text("offer_id")
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    term: text("term", { enum: OFFER_TERMS }).notNull(),
    label: text("label"),
    /** A plain number for amounts, percents and days, an ISO date for dates, otherwise the user's words. */
    value: text("value").notNull(),
    reason: text("reason"),
    factId: text("fact_id").references((): AnySQLiteColumn => facts.id, { onDelete: "set null" }),
    status: text("status", { enum: ASK_STATUSES }).notNull().default("to_ask"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("offer_asks_offer_idx").on(t.offerId)],
);

/** The user's log of calls and emails about an offer. */
export const offerUpdates = sqliteTable(
  "offer_updates",
  {
    id: id(),
    offerId: text("offer_id")
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    title: text("title").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("offer_updates_offer_idx").on(t.offerId)],
);

/**
 * One practiced pay conversation about an offer: the call, what the user let
 * the AI have for it (null when they practiced on their own), and how it went.
 */
export const negotiationPractices = sqliteTable(
  "negotiation_practices",
  {
    id: id(),
    offerId: text("offer_id")
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    kind: text("kind").$type<CallKind>().notNull(),
    manner: text("manner").$type<Manner>().notNull(),
    shared: text("shared", { mode: "json" }).$type<SharedTerms>(),
    /** Who the user agreed to send it to, such as "Claude". Nothing goes anywhere else. */
    sentTo: text("sent_to"),
    turns: text("turns", { mode: "json" }).$type<PracticeTurn[]>().notNull(),
    /** The recruiter has said goodbye; only the debrief is left. */
    over: integer("over", { mode: "boolean" }).notNull().default(false),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
    /** Ticked by the user after a practice on their own, or judged by the AI. */
    checks: text("checks", { mode: "json" }).$type<CheckOutcome[]>().notNull().default([]),
    debrief: text("debrief", { mode: "json" }).$type<NegotiationDebrief>(),
    /** The debrief's line is kept with the user's asks. */
    lineKept: integer("line_kept", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("negotiation_practices_offer_idx").on(t.offerId)],
);

// ── Job timeline ────────────────────────────────────────────────────────────

/** What a dated entry on a job's calendar records, besides its interviews. */
export const JOB_EVENT_KINDS = ["stage", "outcome", "meeting", "activity"] as const;
export type JobEventKind = (typeof JOB_EVENT_KINDS)[number];

/**
 * A job's audit trail and its own calendar: each stage or outcome change
 * (kept when it happens, so the history is not lost when the status is edited
 * again), meetings that are not interviews (a coffee chat, an offer call), and
 * "activity": things done on the job, such as a prep step ticked, a transcript
 * attached or an interview rescheduled. Dates are the user's local calendar
 * date (YYYY-MM-DD). Titles name what happened, never the content of notes.
 */
export const jobEvents = sqliteTable(
  "job_events",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: JOB_EVENT_KINDS }).notNull(),
    date: text("date").notNull(),
    /** Optional local time (HH:MM), for meetings. */
    time: text("time"),
    /** "Stage: Onsite", "Outcome: Accepted", the meeting's name, or what was done. */
    title: text("title").notNull(),
    /** Optional context, such as the interview round an activity belongs to. */
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => [index("job_events_role_idx").on(t.roleId, t.date)],
);

// ── Job projects: interview rounds and files ────────────────────────────────

/*
 * A role is a job project: everything for one job hangs off the role id
 * (transcripts, tagged questions, targeting, research briefs, practice and
 * mock sessions). Rounds hold the interview dates shown on the calendar.
 */

/** "skip" leaves the interview out of the comparison. No CHECK constraint, so adding a value needs no migration. */
export const ROUND_RESULTS = ["passed", "not_passed", "skip"] as const;
export type RoundResult = (typeof ROUND_RESULTS)[number];

/**
 * One scheduled interview for a job. Dates are the user's local calendar date
 * (YYYY-MM-DD) and an optional local time (HH:MM), kept as text so a date
 * never shifts across time zones.
 */
export const interviewRounds = sqliteTable(
  "interview_rounds",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    /** Such as "Recruiter screen" or "Panel". */
    name: text("name").notNull(),
    date: text("date").notNull(),
    time: text("time"),
    /**
     * How long the call is booked for, in minutes: from the calendar invite
     * (end minus start) or typed when the interview is set. Null = not known,
     * and the run of show's total stands in for it.
     */
    durationMinutes: integer("duration_minutes"),
    notes: text("notes"),
    /** The user's notes after the interview. */
    debrief: text("debrief", { mode: "json" }).$type<RoundDebrief>(),
    debriefedAt: integer("debriefed_at", { mode: "timestamp_ms" }),
    /** Thank-you drafts, one per interviewer; never sent by the app. */
    thankYou: text("thank_you", { mode: "json" }).$type<ThankYouDraft[]>(),
    thankYouModel: text("thank_you_model"),
    thankYouAt: integer("thank_you_at", { mode: "timestamp_ms" }),
    /**
     * Questions Claude expects next, suggested from what was asked in this
     * round. Waiting for the user to pick which ones join the bank.
     */
    prepQuestions: text("prep_questions", { mode: "json" }).$type<PrepQuestionSuggestion[]>(),
    prepQuestionsAt: integer("prep_questions_at", { mode: "timestamp_ms" }),
    /**
     * An AI synopsis of the round's transcript, waiting in the debrief form for
     * the user to check and save. Kept apart from `debrief` so a draft never
     * counts as a debrief. Cleared when the debrief is saved.
     */
    debriefDraft: text("debrief_draft", { mode: "json" }).$type<DebriefDraft>(),
    /** The user's plan for the call, segment by segment. Null = the default for the round's type. */
    runOfShow: text("run_of_show", { mode: "json" }).$type<RunOfShowSegment[]>(),
    /** Questions to ask them, one per line as the user wrote them. Null = taken from the cheat sheet. */
    askQuestions: text("ask_questions", { mode: "json" }).$type<string[]>(),
    /** Notes typed during the call on the interview page. The user's own words: unverified. */
    liveNotes: text("live_notes"),
    liveNotesAt: integer("live_notes_at", { mode: "timestamp_ms" }),
    /** The Live view as the user built it (see jobs/live-layout.ts). Null = the suggested view. */
    liveLayout: text("live_layout", { mode: "json" }).$type<import("../jobs/live-layout").LiveLayout>(),
    /**
     * What the user and the AI changed in this interview's likely questions,
     * on top of the ones worked out from earlier interviews, the cheat sheet
     * and the job description. Null = nothing changed.
     */
    likely: text("likely", { mode: "json" }).$type<import("../jobs/likely").LikelyState>(),
    /** When the Live view's timer was first started for this interview. Null: the timer never ran. */
    liveUsedAt: integer("live_used_at", { mode: "timestamp_ms" }),
    /** Questions the transcript suggests the user could have asked. Replaced by each extraction. */
    couldHaveAsked: text("could_have_asked", { mode: "json" }).$type<CouldHaveAsked[]>(),
    /** Questions asked in this call that the user attached to a likely question by hand, or marked as not the same. */
    questionMatches: text("question_matches", { mode: "json" }).$type<QuestionMatch[]>(),
    /** How the interview went, set by the user where the reading from the job's own dates and outcome is wrong. Null: read from those. */
    result: text("result", { enum: ROUND_RESULTS }),
    createdAt: createdAt(),
  },
  (t) => [index("interview_rounds_role_idx").on(t.roleId), index("interview_rounds_date_idx").on(t.date)],
);

/** "done" is a round you marked done yourself, booked or not. No CHECK constraint, so adding a value needs no migration. */
export const HIRING_STEP_STATUSES = ["planned", "paused", "skipped", "done"] as const;
export type HiringStepStatus = (typeof HIRING_STEP_STATUSES)[number];
export const HIRING_STEP_SOURCES = ["mine", "claude", "interview"] as const;
export type HiringStepSource = (typeof HIRING_STEP_SOURCES)[number];

/**
 * One step of a job's hiring process, from the first screen to the offer,
 * booked or not. A booked step links to its interview; whether it is done or
 * coming up follows that interview's date. Shown as the job page's Rounds.
 */
/** Where a line of a round's requirements came from: the words in a document or note that back it. */
export interface RoundCite {
  text: string;
  quote: string;
  /** The document's title, or "Your notes". */
  from: string;
}

/** One part of a round's agenda, such as "Vision presentation, 25 minutes". */
export interface RoundAgendaPart {
  name: string;
  minutes: number | null;
  /** A few words on what happens in it, or empty. */
  note: string;
  /** How much this part matters, set by hand: 1 is the main part. Absent: judged by its length. */
  rank?: number;
}

/** One line the AI proposes to add to a round's requirements. */
export interface RoundAdaptLine {
  list: PlaybookList;
  text: string;
  /** The words it rests on; empty when it is only a suggestion. */
  quote: string;
  from: string;
  /** True when the quote was found in what the AI read. */
  found: boolean;
  /** The line of the round it takes the place of, when the document asks for something else; absent or empty for a plain addition. */
  replaces?: string;
  /** The agenda part it belongs to, by name; absent or empty for the whole round. */
  part?: string;
}

/** The AI's read of a round's documents and notes, waiting for the user's OK. */
export interface RoundAdaptProposal {
  add: RoundAdaptLine[];
  /** Typical lines that don't fit this round, with why. */
  drop: { list: PlaybookList; text: string; reason: string }[];
  /** A new "how it works" for this round, or empty to keep the current one. */
  how: string;
  /** A new way to rehearse, or empty to keep the current one. */
  rehearse: string;
  /** What the documents leave open, worth asking the company. */
  unclear: string[];
  /** Questions or pushback to expect in this round. */
  questions: string[];
  /** Titles of what was read. */
  read: string[];
  model: string;
  /** Lines of the round the documents leave standing, with why. Absent on proposals made before v1.47. */
  keep?: { list: PlaybookList; text: string; reason: string }[];
  /** The round's parts and minutes, when the documents set them. */
  agenda?: RoundAgendaPart[];
  /** What this round tests, in one or two lines, when the documents say. */
  tests?: string;
  /** The round's length in minutes, when the documents say. */
  minutes?: number | null;
  /** How the round is held (round catalog formats), when the documents say. */
  formats?: string[];
  /** The agenda part each question to expect belongs to, by question text in lower case. */
  questionParts?: Record<string, string>;
}

/** What one round holds on top of its kind's requirements. */
export interface RoundRequirements {
  /** This round's own requirements; null while it follows its kind. */
  playbook: RoundPlaybook | null;
  cites: RoundCite[];
  /** What the user was told about this round, in their words. */
  notes: string | null;
  /** Prep lines ticked as done. */
  done: string[];
  unclear: string[];
  questions: string[];
  proposal: RoundAdaptProposal | null;
  /** When the requirements were last adapted from documents, and from which. */
  adaptedAt: string | null;
  adaptedFrom: string[];
  /** The round's parts and minutes. The fields below are absent on rounds saved before v1.47. */
  agenda?: RoundAgendaPart[];
  /** What this round tests, from its documents or the user; null while it shows its kind's line. */
  tests?: string | null;
  /** The agenda part a line or question belongs to: its text in lower case, then the part's name. */
  parts?: Record<string, string>;
  /** Deliverables ("bring" lines) ticked as ready. */
  ready?: string[];
  /** Lines a document replaced, kept so they can be brought back. */
  replaced?: { list: PlaybookList; text: string; by: string }[];
  /** The sections shown as boxes on the round; null or absent follows the kind's choice. */
  pins?: string[] | null;
  /** Questions to expect that were added to the question bank: text in lower case, then the question's id. */
  banked?: Record<string, string>;
  /**
   * For each list whose lines the user dragged into their own order: the order
   * the lines had before the first move, so "Back to suggested order" can
   * restore it. A list with no entry is in its suggested order.
   */
  order?: Record<string, string[]>;
}

export const hiringSteps = sqliteTable(
  "hiring_steps",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    /** Order in the process, 0 first. */
    position: integer("position").notNull(),
    /** A round catalog key; null for a kind the user named themselves. */
    kind: text("kind"),
    name: text("name").notNull(),
    /** Who it is with, as the user wrote it, such as "Product, CS and RevOps leads". */
    who: text("who"),
    format: text("format"),
    minutes: integer("minutes"),
    notes: text("notes"),
    isFinal: integer("is_final", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: HIRING_STEP_STATUSES }).notNull().default("planned"),
    skipReason: text("skip_reason"),
    /** When it was last put on hold. Read it only while status is "paused"; null for rounds paused before this was kept. */
    pausedAt: integer("paused_at", { mode: "timestamp_ms" }),
    /** The interview this step was booked as. Deleting the interview makes the step unbooked again. */
    interviewRoundId: text("interview_round_id").references(() => interviewRounds.id, { onDelete: "set null" }),
    /** Who added it: the user, Claude (approved by the user), or made for an interview added elsewhere. */
    source: text("source", { enum: HIRING_STEP_SOURCES }).notNull().default("mine"),
    /** For a step from Claude: the words it was based on, and where they came from. */
    sourceQuote: text("source_quote"),
    sourceLabel: text("source_label"),
    /** This round's own requirements, notes and ticked prep; null while it only follows its kind. */
    requirements: text("requirements", { mode: "json" }).$type<RoundRequirements>(),
    createdAt: createdAt(),
  },
  (t) => [index("hiring_steps_role_idx").on(t.roleId, t.position), uniqueIndex("hiring_steps_round_uq").on(t.interviewRoundId)],
);

/** The user's edit of what a kind of round needs, used on every job. A kind with no row shows the built-in requirements. */
export const roundPlaybooks = sqliteTable("round_playbooks", {
  /** A round catalog key. */
  kind: text("kind").primaryKey(),
  playbook: text("playbook", { mode: "json" }).$type<RoundPlaybook>().notNull(),
  updatedAt: updatedAt(),
});

/** One round in Claude's read of a hiring process. */
export interface ProposedStep {
  /** A round catalog key, or null when none fits. */
  kind: string | null;
  name: string;
  who: string;
  when: string;
  format: string | null;
  /** The words it was based on; empty when Claude guessed. */
  quote: string;
  /** Where the quote came from, such as "Round 2 transcript". */
  source: string;
  /** True when the quote was found in what Claude read. */
  quoteFound: boolean;
  /** The id of an existing step this is, or null when it is new. */
  matchesStepId: string | null;
  /** For a new step: the existing step it goes after, or null for the start. */
  afterStepId: string | null;
  /** Detail Claude found that the existing step does not have yet. */
  detail: string;
}

export interface ProcessProposal {
  steps: ProposedStep[];
  /** Titles of what Claude read. */
  read: string[];
  model: string;
}

/** One part of the call on the interview page's run of show. */
export interface RunOfShowSegment {
  title: string;
  minutes: number;
  /** What to land in this part, in the user's words. */
  land: string;
}

/** What the user wrote after an interview. Their own words: unverified, never a source of claims. */
export interface RoundDebrief {
  /** 1 (rough) to 5 (great). */
  rating: number | null;
  /** What they asked about and what was discussed. */
  topics: string;
  wentWell: string;
  improve: string;
  nextSteps: string;
}

export interface DebriefDraft {
  /** Grouped by topic, as outline text (see src/lib/debrief/outline.ts). Older drafts: one line per topic. */
  topics: string;
  /** Claude's read of what went well, as "- " points. Absent in drafts made before v0.35.0. */
  wentWell?: string;
  /** Claude's read of what to do better next time, as "- " points. Absent in drafts made before v0.35.0. */
  improve?: string;
  /** Next steps the interviewers mentioned, or "". */
  nextSteps: string;
}

export interface ThankYouDraft {
  to: string;
  subject: string;
  body: string;
  /** The interviewer it is for, when known. Notes drafted before v0.35.0 match by name. */
  interviewerId?: string | null;
  /** YYYY-MM-DD the user marked it sent from their own mail; null or absent while it is a draft. */
  sentAt?: string | null;
}

/**
 * Prep checklist state for a round. Built-in steps and the round's own prep
 * lines live elsewhere (keyed by `key`); a keyed row holds the tick and what
 * the user changed about that step on this round: new words, another day,
 * taken off, a place in the order. Custom steps carry their own title and day
 * offset and have no key.
 */
export const prepItems = sqliteTable(
  "prep_items",
  {
    id: id(),
    roundId: text("round_id")
      .notNull()
      .references(() => interviewRounds.id, { onDelete: "cascade" }),
    key: text("key"),
    title: text("title"),
    /** Days before the interview it is due; negative is after. */
    offsetDays: integer("offset_days"),
    doneAt: integer("done_at", { mode: "timestamp_ms" }),
    /** Taken off this round's list (true) or kept on it (false); null follows the round kind's saved steps. */
    hidden: integer("hidden", { mode: "boolean" }),
    /** Place among the steps due the same day; null keeps the typical order. */
    position: integer("position"),
    createdAt: createdAt(),
  },
  (t) => [index("prep_items_round_idx").on(t.roundId), uniqueIndex("prep_items_round_key_uq").on(t.roundId, t.key)],
);

/**
 * Likely questions the user kept for an interviewer role in a kind of round,
 * such as a hiring manager in a case study. They are suggested, never added on
 * their own, when someone in that role is on that kind of round again.
 */
export const roleLikelyQuestions = sqliteTable(
  "role_likely_questions",
  {
    id: id(),
    /** The interviewer's role in lower case, and as the user wrote it. */
    roleKey: text("role_key").notNull(),
    roleLabel: text("role_label").notNull(),
    /** A round catalog key, or "own:" and the round's name when it is not in the catalog. */
    roundKey: text("round_key").notNull(),
    roundLabel: text("round_label").notNull(),
    question: text("question").notNull(),
    /** The wording as compared, so the same question is kept once. */
    questionKey: text("question_key").notNull(),
    questionId: text("question_id").references(() => questions.id, { onDelete: "set null" }),
    /** Set when the wording names the company: then it is only suggested there. */
    companyId: text("company_id").references(() => companies.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("role_likely_questions_uq").on(t.roleKey, t.roundKey, t.questionKey)],
);

/** Who is interviewing in a round; a panel has several. */
export const roundInterviewers = sqliteTable(
  "round_interviewers",
  {
    roundId: text("round_id")
      .notNull()
      .references(() => interviewRounds.id, { onDelete: "cascade" }),
    interviewerId: text("interviewer_id")
      .notNull()
      .references(() => interviewers.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("round_interviewers_uq").on(t.roundId, t.interviewerId), index("round_interviewers_interviewer_idx").on(t.interviewerId)],
);

export const CALENDAR_LINK_STATES = ["ok", "cancelled", "missing"] as const;
export type CalendarLinkState = (typeof CALENDAR_LINK_STATES)[number];

/**
 * An interview round that came from a calendar feed: which event it is, and
 * what the event said when last seen, so a reschedule or cancellation can be
 * spotted and flagged. Only events the user assigned to a job are stored; the
 * feed link itself never is (it lives sealed in the vault's settings).
 */
export const calendarLinks = sqliteTable(
  "calendar_links",
  {
    id: id(),
    roundId: text("round_id")
      .notNull()
      .references(() => interviewRounds.id, { onDelete: "cascade" }),
    /** The feed it came from (an id in the sealed calendar settings). */
    feedId: text("feed_id").notNull(),
    /** The event's iCalendar UID. */
    uid: text("uid").notNull(),
    sequence: integer("sequence").notNull().default(0),
    start: integer("start", { mode: "timestamp_ms" }).notNull(),
    end: integer("end", { mode: "timestamp_ms" }),
    allDay: integer("all_day", { mode: "boolean" }).notNull().default(false),
    summary: text("summary").notNull(),
    /** Video meeting link from the invite (Zoom, Teams, Meet and similar only). */
    meetingUrl: text("meeting_url"),
    /** ok; cancelled (the invite says so); missing (gone from the feed before it happened). */
    state: text("state", { enum: CALENDAR_LINK_STATES }).notNull().default("ok"),
    /** What changed, such as "Moved from Tue, Dec 15, 10:00 AM to …". Cleared when the user acknowledges it. */
    changeNote: text("change_note"),
    changedAt: integer("changed_at", { mode: "timestamp_ms" }),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("calendar_links_round_uq").on(t.roundId), uniqueIndex("calendar_links_uid_uq").on(t.uid), index("calendar_links_feed_idx").on(t.feedId)],
);

export const JOB_FILE_KINDS = ["cover_letter", "case_study", "interview_spec", "other"] as const;
export type JobFileKind = (typeof JOB_FILE_KINDS)[number];

/**
 * Files kept with a job project, such as the cover letter sent. The file is
 * encrypted in the vault; its text, where one could be read, is kept here so it
 * can be shown without decrypting the file. The job description itself stays a
 * source document (roles.job_description_doc_id) so targeting keeps working.
 */
export const jobFiles = sqliteTable(
  "job_files",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: JOB_FILE_KINDS }).notNull(),
    title: text("title").notNull(),
    fileId: text("file_id").references(() => encryptedFiles.id, { onDelete: "set null" }),
    text: text("text"),
    /** Optional: the round of the hiring process this file is for (a case study brief, an interview spec). */
    hiringStepId: text("hiring_step_id").references((): AnySQLiteColumn => hiringSteps.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("job_files_role_idx").on(t.roleId), index("job_files_step_idx").on(t.hiringStepId)],
);

/** The people at the company a job file is about or from; a case study can be for a whole panel. */
export const jobFilePeople = sqliteTable(
  "job_file_people",
  {
    jobFileId: text("job_file_id")
      .notNull()
      .references(() => jobFiles.id, { onDelete: "cascade" }),
    interviewerId: text("interviewer_id")
      .notNull()
      .references((): AnySQLiteColumn => interviewers.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("job_file_people_uq").on(t.jobFileId, t.interviewerId), index("job_file_people_interviewer_idx").on(t.interviewerId)],
);

/**
 * Web pages kept with a job, such as the case study brief or an interviewer's
 * talk. Only the address is stored, never the page. The posting's own address
 * stays on the job (roles.role_url) and is listed beside these.
 */
export const jobLinks = sqliteTable(
  "job_links",
  {
    id: id(),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Always http or https, checked when saved. */
    url: text("url").notNull(),
    /** Why it matters, in your words. */
    note: text("note"),
    /** Whether the site lets this app show the page in a frame, asked when the link was saved. Null: not known. */
    frameable: integer("frameable", { mode: "boolean" }),
    /** Optional: the round of the hiring process this link is for. */
    hiringStepId: text("hiring_step_id").references((): AnySQLiteColumn => hiringSteps.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("job_links_role_idx").on(t.roleId), index("job_links_step_idx").on(t.hiringStepId)],
);

export const interviewers = sqliteTable(
  "interviewers",
  {
    id: id(),
    name: text("name").notNull(),
    title: text("title"),
    companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
    /**
     * Their part in the hiring process, such as "Recruiter" or "Hiring manager".
     * Free text: the picker offers the built-in roles plus every role used before.
     */
    interviewRole: text("interview_role"),
    /** Their team or department at the company, such as "Solutions Engineering". Used to group people. */
    team: text("team"),
    /** Their LinkedIn profile link (http or https only), typed by the user. */
    linkedinUrl: text("linkedin_url"),
    styleNotes: text("style_notes"),
    /**
     * A short summary of their public LinkedIn profile, read from the "Save to
     * PDF" file the user uploaded. Someone else's data: only this summary is
     * kept (never the PDF), it is never a fact about the user, and it is
     * deleted with the interviewer.
     */
    profile: text("profile", { mode: "json" }).$type<InterviewerProfile>(),
    profileAt: integer("profile_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("interviewers_company_idx").on(t.companyId)],
);

export { PERSON_DETAIL_KINDS, type PersonDetailKind };

/**
 * Something an interviewer said about themselves in a call: their background,
 * what they care about at work, common ground with the user, something the
 * user promised to follow up on, or a personal detail they chose to share.
 * Saved only when the user ticks it (or adds it by hand), on that person.
 * Someone else's data: it stays in the vault, is deleted with the person, and
 * is sent to Claude only for a thank-you note and only when `useInNotes` is on.
 */
export const personDetails = sqliteTable(
  "person_details",
  {
    id: id(),
    interviewerId: text("interviewer_id")
      .notNull()
      .references(() => interviewers.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PERSON_DETAIL_KINDS }).notNull(),
    /** One short line in the user's words, such as "Training for a marathon in October". */
    detail: text("detail").notNull(),
    /** Their words in the transcript, when it came from one. */
    quote: text("quote"),
    /** The transcript it came from. Kept when the transcript is deleted: the user chose to keep the detail. */
    sourceDocId: text("source_doc_id").references((): AnySQLiteColumn => sourceDocuments.id, { onDelete: "set null" }),
    /** The interview it came up in. */
    roundId: text("round_id").references((): AnySQLiteColumn => interviewRounds.id, { onDelete: "set null" }),
    /** Where in the call it was said, in ms from the start. */
    atMs: integer("at_ms"),
    /** Claude may use it when drafting a thank-you note to this person. */
    useInNotes: integer("use_in_notes", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("person_details_interviewer_idx").on(t.interviewerId)],
);

/** One detail Claude found in a transcript, before the user decides. */
export interface PersonFinding {
  kind: PersonDetailKind;
  detail: string;
  /** Their words, checked to be in the transcript. */
  quote: string;
  /** The name of who said it, as the transcript has it. */
  speaker: string;
  /** The company person it was matched to, or null when the user has to pick. */
  interviewerId: string | null;
  atMs: number | null;
  /** The time is estimated from the word count rather than taken from a recording. */
  estimated: boolean;
}

export interface PersonFindings {
  items: PersonFinding[];
  createdAt: string;
}

export interface InterviewerProfile {
  /** Their LinkedIn headline or current title line. */
  headline: string;
  /** Roles, newest first: "Director, Field Engineering at Northwind (2021 to present)". */
  roles: string[];
  education: string[];
  /** Two or three lines on their background, from the profile only. */
  summary: string;
  /** What the AI makes of them for an interview. Absent until it has read them, and after a new PDF. */
  insights?: PersonInsights;
}

export interface PersonInsights {
  /** Their background as a few short lines. */
  points: string[];
  /** What they likely care about: the AI's reading, not something they said. */
  cares: string[];
  /** What they and the user share. Each rests on a verified fact and on the person's own profile words. */
  common: { text: string; factId: string; theirs: string }[];
  /** ISO time it was read. */
  at: string;
}

// ── Word fixes ───────────────────────────────────────────────────────────────

/**
 * Words the speech engine gets wrong and what they should be, learned from
 * the user's fixes to transcripts or added on Settings, Word fixes. A fix
 * tied to a company only changes that company's transcripts.
 */
export const wordFixes = sqliteTable(
  "word_fixes",
  {
    id: id(),
    /** The heard words: lower case, punctuation off, single spaces. */
    heard: text("heard").notNull(),
    /** What to put instead, as the user typed it. */
    replacement: text("replacement").notNull(),
    /** Only in this company's transcripts. Null: every transcript. */
    companyId: text("company_id").references(() => companies.id, { onDelete: "cascade" }),
    /** Only where the heard word starts with a capital (one-word fixes, usually names). */
    capitalized: integer("capitalized", { mode: "boolean" }).notNull().default(false),
    /** How many transcripts the user made this fix in. A fix for every transcript waits for two. */
    seenIn: integer("seen_in").notNull().default(1),
    /** The transcript it was last learned from, so one transcript counts once. */
    lastDocId: text("last_doc_id"),
    /** Added or approved on Settings: applied without waiting for a second transcript. */
    trusted: integer("trusted", { mode: "boolean" }).notNull().default(false),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("word_fixes_heard_idx").on(t.heard)],
);

// ── Source documents and profile facts ──────────────────────────────────────

export const sourceDocuments = sqliteTable(
  "source_documents",
  {
    id: id(),
    kind: text("kind", { enum: SOURCE_KINDS }).notNull(),
    format: text("format", { enum: SOURCE_FORMATS }).notNull(),
    title: text("title").notNull(),
    fileId: text("file_id").references(() => encryptedFiles.id, { onDelete: "set null" }),
    parsedText: text("parsed_text"),
    status: text("status", { enum: INGEST_STATUSES }).notNull().default("pending"),
    companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
    roleId: text("role_id").references((): AnySQLiteColumn => roles.id, { onDelete: "set null" }),
    /** The interview round this transcript or note is from, when it was attached to one. */
    roundId: text("round_id").references((): AnySQLiteColumn => interviewRounds.id, { onDelete: "set null" }),
    interviewDate: text("interview_date"),
    /** The user confirmed they may use this transcript (consent to recording). */
    consentConfirmed: integer("consent_confirmed", { mode: "boolean" }).notNull().default(false),
    /** Interviewer names the user typed at import, passed to extraction as hints. */
    interviewerHints: text("interviewer_hints", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Steps picked to run with extraction (debrief draft, thank-you notes...) and their outcomes. Null: none picked yet. */
    extractPlan: text("extract_plan", { mode: "json" }).$type<ExtractPlan>(),
    /** Speaker labels for a transcript. Null: none set. */
    speakers: text("speakers", { mode: "json" }).$type<TranscriptSpeakers>(),
    /** The text as imported, kept while speaker labels are on so they can be undone. */
    originalText: text("original_text"),
    /** When each word of the text as imported was said, in ms from the start of the recording. Null: no timed recording. */
    wordTimes: text("word_times", { mode: "json" }).$type<number[]>(),
    /** Each imported word's loudness in the recording, for telling speakers apart. Null: not measured (no recording, or imported before this was kept). */
    speakerAudio: text("speaker_audio", { mode: "json" }).$type<SpeakerAudio>(),
    /** Words the user's word-fix list corrected in this transcript, and how often. Null or empty: none. */
    fixesApplied: text("fixes_applied", { mode: "json" }).$type<{ heard: string; replacement: string; count: number }[]>(),
    /** The call split into the parts that happened, against the planned run of show. Null: not split yet. */
    sections: text("sections", { mode: "json" }).$type<TranscriptSections>(),
    /** The call scored against the lessons learned. Null: not scored yet. */
    lessonCheck: text("lesson_check", { mode: "json" }).$type<TranscriptLessonCheck>(),
    /** What the interviewers said about themselves, found by Claude and awaiting the user's ticks. Null: none waiting. */
    personFindings: text("person_findings", { mode: "json" }).$type<PersonFindings>(),
    /** Raw extraction output awaiting review. Cleared once the review is saved. */
    extraction: text("extraction", { mode: "json" }).$type<StoredExtraction>(),
    /** Model answers awaiting review, for "answers" documents. Cleared once the review is saved. */
    answerImport: text("answer_import", { mode: "json" }).$type<StoredAnswerImport>(),
    /** Error code from the last failed step, never message text from the source. */
    errorCode: text("error_code"),
    createdAt: createdAt(),
  },
  (t) => [index("source_documents_kind_idx").on(t.kind)],
);

export const facts = sqliteTable(
  "facts",
  {
    id: id(),
    type: text("type", { enum: FACT_TYPES }).notNull(),
    text: text("text").notNull(),
    sourceDocId: text("source_doc_id").references(() => sourceDocuments.id, { onDelete: "set null" }),
    /** The words in the source this fact came from, shown on the verification screen. */
    sourceQuote: text("source_quote"),
    /** Only verified facts may be cited in suggested answers. */
    verified: integer("verified", { mode: "boolean" }).notNull().default(false),
    /**
     * An older fact this one looks like, set by an import or by "Check for
     * similar facts". The user decides what happens before it can be verified:
     * keep the older one, take this wording, or keep both.
     */
    similarToId: text("similar_to_id").references((): AnySQLiteColumn => facts.id, { onDelete: "set null" }),
    /** How alike the two are, 0 to 1 (src/lib/services/similar.ts). Null when Claude flagged the pair. */
    similarScore: real("similar_score"),
    /** Claude's one-line reason, when the user asked Claude to look for rewordings. */
    similarNote: text("similar_note"),
    /** The user chose to keep this fact next to a similar one; checks do not flag it again. */
    similarKept: integer("similar_kept", { mode: "boolean" }).notNull().default(false),
    /**
     * Set when the fact is a proof point, such as "Team scale" from an interview
     * playbook: the short label shown on its tile on the Profile page.
     */
    proofLabel: text("proof_label"),
    /** The playbook marked this proof point as new. */
    proofNew: integer("proof_new", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("facts_verified_idx").on(t.verified)],
);

/**
 * The user of the app: one row, id "me". Name, headline and the rest show at
 * the top of the Profile page. The photo is an encrypted file in the vault and
 * is never sent to Claude.
 */
export const userProfile = sqliteTable("user_profile", {
  id: text("id").primaryKey(),
  name: text("name"),
  headline: text("headline"),
  location: text("location"),
  /** Regions the user will work in, such as "NAM" or "EMEA". */
  regions: text("regions", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  /** The roles the user is going for, in their words. */
  targetRole: text("target_role"),
  /** A short pitch in the user's words. */
  about: text("about"),
  /** Public GitHub profile, normalized to https://github.com/<user>. */
  githubUrl: text("github_url"),
  /** Public portfolio or personal site, http(s) only. */
  portfolioUrl: text("portfolio_url"),
  photoFileId: text("photo_file_id").references(() => encryptedFiles.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

export const stories = sqliteTable("stories", {
  id: id(),
  title: text("title").notNull(),
  situation: text("situation").notNull(),
  task: text("task").notNull(),
  action: text("action").notNull(),
  result: text("result").notNull(),
  /** Demo methodology: the one-sentence outcome the story opens with. */
  headline: text("headline"),
  factIds: text("fact_ids", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  competencies: text("competencies", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A story Claude proposed from the user's best answers, waiting for the user
 * to save, edit or discard it. Nothing here counts anywhere until it is saved
 * as a story. With fitsStoryId set it is not a new story: Claude thinks the
 * answers tell a story the user already has.
 */
export const storyDrafts = sqliteTable("story_drafts", {
  id: id(),
  title: text("title").notNull(),
  headline: text("headline"),
  situation: text("situation").notNull().default(""),
  task: text("task").notNull().default(""),
  action: text("action").notNull().default(""),
  result: text("result").notNull().default(""),
  /** Facts already on the Profile that the story proves. */
  factIds: text("fact_ids", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  /** An achievement the answers state that is not on the Profile yet; saved as an unverified fact. */
  newAchievement: text("new_achievement"),
  competencies: text("competencies", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  /** Best answers (answer_library ids) the story was pulled from. */
  answerIds: text("answer_ids", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  fitsStoryId: text("fits_story_id").references(() => stories.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

// ── Questions ───────────────────────────────────────────────────────────────

export const questions = sqliteTable(
  "questions",
  {
    id: id(),
    text: text("text").notNull(),
    /** Points at the canonical question when this one is a near-duplicate wording. */
    canonicalId: text("canonical_id").references((): AnySQLiteColumn => questions.id, { onDelete: "set null" }),
    category: text("category", { enum: QUESTION_CATEGORIES }).notNull(),
    competencies: text("competencies", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    difficulty: integer("difficulty"),
    /** Float32 sentence embedding, used for duplicate detection. */
    embedding: blob("embedding", { mode: "buffer" }),
    /** Not asked in a real interview: predicted from a job description, or imported with a model answer. */
    isSynthetic: integer("is_synthetic", { mode: "boolean" }).notNull().default(false),
    /**
     * A follow-up written during a mock interview, in reply to one answer. It only
     * makes sense next to that answer, so it is kept out of the question bank.
     */
    mockFollowUp: integer("mock_follow_up", { mode: "boolean" }).notNull().default(false),
    /** A theme from an imported playbook, such as "Motivation and fit". Free text; filterable on the Question bank. */
    theme: text("theme"),
    /** Kinds of round this came up in, as a playbook names them, such as "Technical round". */
    askedIn: text("asked_in", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Regions it applies to, such as "EMEA" or "Global" (see src/lib/questions/regions.ts). Several allowed. */
    regions: text("regions", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /**
     * Where the user is with preparing this question, set by hand (null = not set).
     * Separate from the practice status, which is worked out from attempts.
     */
    prepStatus: text("prep_status", { enum: PREP_STATUSES }),
    /** Coaching notes kept with the question rather than in an answer, such as "Stop at 60 seconds". */
    tip: text("tip"),
    /** An answer that cost you once and the stronger version to rehearse, from a playbook's answer upgrades. */
    upgrade: text("upgrade", { mode: "json" }).$type<AnswerUpgrade>(),
    createdAt: createdAt(),
  },
  (t) => [index("questions_category_idx").on(t.category), index("questions_canonical_idx").on(t.canonicalId)],
);

/**
 * The user's own list of question categories, such as "Hiring" or "Coaching":
 * the part of the job a question tests. Not the type (questions.category),
 * which says how a question is asked and scored. Names are unique without case.
 */
export const workCategories = sqliteTable("work_categories", {
  id: id(),
  name: text("name").notNull(),
  /** A key of COMPANY_COLORS (src/lib/jobs/company-look.ts); null picks one from the name. */
  color: text("color"),
  /** What it covers, in the user's words; also given to Claude when it suggests categories. */
  description: text("description"),
  /** Names of categories merged into this one, kept so Claude's suggestions and search still find it. */
  aliases: text("aliases", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  /** Archived categories stay on their questions but leave the pickers. */
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

/** Which categories each question is in. A question can be in several. */
export const questionWorkCategories = sqliteTable(
  "question_work_categories",
  {
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => workCategories.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("question_work_categories_uq").on(t.questionId, t.categoryId), index("question_work_categories_category_idx").on(t.categoryId)],
);

/** A set of askings in one interview that the user answered together (see questionSources.askedTogetherId). */
export const askedTogether = sqliteTable("asked_together", {
  id: id(),
  createdAt: createdAt(),
});

/**
 * Each time a question was asked: by which interviewer, for which role, in
 * which document. This is how questions are tagged by role and interviewer;
 * one question can be asked by several interviewers across roles.
 */
export const questionSources = sqliteTable(
  "question_sources",
  {
    id: id(),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    sourceDocId: text("source_doc_id").references(() => sourceDocuments.id, { onDelete: "set null" }),
    interviewerId: text("interviewer_id").references(() => interviewers.id, { onDelete: "set null" }),
    roleId: text("role_id").references(() => roles.id, { onDelete: "set null" }),
    /**
     * The interview this asking happened in, when the user set it by hand (bulk
     * tagging in the Question bank). Rows from a transcript leave it empty and
     * take the round from their source document instead.
     */
    roundId: text("round_id").references((): AnySQLiteColumn => interviewRounds.id, { onDelete: "set null" }),
    /**
     * The company that asked, when it was set by hand without a job. Rows with
     * a job take the company from the job instead.
     */
    companyId: text("company_id").references((): AnySQLiteColumn => companies.id, { onDelete: "set null" }),
    /** The question as worded in the source, for the review screen. */
    verbatimSpan: text("verbatim_span"),
    /** What the interviewer said just before asking, so callbacks and engagement can be judged. */
    context: text("context"),
    /** Links a follow-up to the question that prompted it. */
    followUpOfId: text("follow_up_of_id").references((): AnySQLiteColumn => questionSources.id, {
      onDelete: "set null",
    }),
    /**
     * Askings of separate questions in one interview that the user answered in
     * one reply. Each question stays its own; the answer is shown on all of them.
     */
    askedTogetherId: text("asked_together_id").references((): AnySQLiteColumn => askedTogether.id, { onDelete: "set null" }),
    /**
     * Where in its transcript the question was asked: 1 = the first question.
     * Set on import; null for askings that did not come from a transcript.
     */
    askedOrder: integer("asked_order"),
    /** The user said this asking was not part of a neighbor's question, so the bank stops suggesting it. */
    notTogether: integer("not_together", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("question_sources_question_idx").on(t.questionId),
    index("question_sources_interviewer_idx").on(t.interviewerId),
    index("question_sources_role_idx").on(t.roleId),
    index("question_sources_round_idx").on(t.roundId),
    index("question_sources_together_idx").on(t.askedTogetherId),
  ],
);

// ── Practice ────────────────────────────────────────────────────────────────

/** The questions a mock interview will ask, in order, fixed when it starts. */
export interface MockPlan {
  questionIds: string[];
  /** Most follow-ups the interviewer may ask across the whole mock. */
  maxFollowUps: number;
  /** A full mock of one round of a job; absent for a mock built from the bank. */
  round?: MockRoundPlan;
  /** How hard the interviewer pushes; absent (and on older mocks) means standard. */
  pressure?: MockPressure;
  /** Times the interviewer was ready to cut in, and whether they did. */
  cutIns?: MockCutIn[];
  /** Follow-up decisions that took too long, so the interview moved on without one. */
  slowReplies?: number;
}

/**
 * How the mock interviewer behaves. standard: one follow-up on a thin answer.
 * probing: pushes back, up to twice on one answer. tough: also cuts in.
 */
export const MOCK_PRESSURES = ["standard", "probing", "tough"] as const;
export type MockPressure = (typeof MOCK_PRESSURES)[number];

/** Why the interviewer cut in: something in the answer (decided by the AI), or it ran past its time. */
export type MockCutInReason = "ai" | "time";

export interface MockCutIn {
  /** The answer being cut into. */
  attemptId: string;
  /** What the interviewer says, which becomes the follow-up question. */
  line: string;
  reason: MockCutInReason;
  /** Seconds into the answer; null until it is used. */
  atSeconds: number | null;
  /** False while the line was offered but the answer ended first. */
  used: boolean;
}

/** One part of a round's agenda in a round mock, with the questions asked in it, in order. */
export interface MockRoundPart {
  name: string;
  minutes: number | null;
  note: string;
  questionIds: string[];
}

/** The round a mock rehearses, as it was when the mock started. */
export interface MockRoundPlan {
  stepId: string;
  name: string;
  /** The round kind's label, or null for a kind the user named. */
  kind: string | null;
  template: string;
  who: string | null;
  minutes: number | null;
  /** The round's "What they judge" lines: the debrief judges these instead of the job's competencies. */
  judged: string[];
  tests: string | null;
  parts: MockRoundPart[];
  /** Questions written for this mock only (a part's opening, the close): spoken, never scored against a rubric. */
  promptIds: string[];
}

/** The end-of-mock debrief, written once every answer is scored. */
export interface MockDebrief {
  /** 0-100, the mean of the scored answers. */
  overall: number | null;
  /** How an interviewer would likely read the whole conversation. */
  impression: string;
  strengths: string[];
  /** The changes that would most improve the next interview, most important first. */
  fixes: string[];
  /** Per role competency: was it shown, and by which answer (attempt id). */
  competencies: { name: string; shown: "strong" | "partial" | "missing"; attemptIds: string[]; note: string }[];
  /** How the candidate held up to pushback and interruptions; only for a probing or tough interviewer. */
  underPressure?: string | null;
  /** Attempts whose scoring failed; the debrief can be re-run for them. */
  unscored: string[];
  model: string | null;
  writtenAt: number;
}

export const practiceSessions = sqliteTable("practice_sessions", {
  id: id(),
  mode: text("mode", { enum: SESSION_MODES }).notNull(),
  roleId: text("role_id").references(() => roles.id, { onDelete: "set null" }),
  /** Null means classic. */
  methodology: text("methodology", { enum: METHODOLOGIES }),
  filters: text("filters", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
  /** Mock interviews only: the planned questions. */
  plan: text("plan", { mode: "json" }).$type<MockPlan>(),
  /** Mock interviews only: the debrief, once written. */
  debrief: text("debrief", { mode: "json" }).$type<MockDebrief>(),
  startedAt: createdAt(),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
});

export interface DimensionScore {
  key: string;
  score: number;
  rationale: string;
}

export const ANSWER_PARTS = ["headline", "how", "proof", "handoff"] as const;
export type AnswerPart = (typeof ANSWER_PARTS)[number];

export interface CitedSentence {
  text: string;
  factIds: string[];
  gap: string | null;
  framing: boolean;
  /** Demo methodology: which part of Headline, How, Proof, Hand-off this sentence belongs to. */
  part?: AnswerPart;
}

export const attempts = sqliteTable(
  "attempts",
  {
    id: id(),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => practiceSessions.id, { onDelete: "set null" }),
    attemptNo: integer("attempt_no").notNull(),
    audioFileId: text("audio_file_id").references(() => encryptedFiles.id, { onDelete: "set null" }),
    transcript: text("transcript"),
    wordTimings: text("word_timings", { mode: "json" }).$type<{ word: string; startMs: number; endMs: number }[]>(),
    durationSeconds: real("duration_seconds"),
    wordsPerMinute: real("words_per_minute"),
    fillerCount: integer("filler_count"),
    /** Gaps between words longer than two seconds. */
    longPauses: integer("long_pauses"),
    transcriptSource: text("transcript_source", { enum: TRANSCRIPT_SOURCES }),
    /** The speech engine that produced the transcript, e.g. "whisper.cpp ggml-small.en". */
    transcriber: text("transcriber"),
    /** Every score records the rubric that produced it, e.g. behavioral v1. */
    rubricId: text("rubric_id"),
    rubricVersion: integer("rubric_version"),
    /** Methodology of the stored score. Null means classic. */
    methodology: text("methodology", { enum: METHODOLOGIES }),
    /** The Claude model that produced the score, so calibration can be matched to it. */
    scoredModel: text("scored_model"),
    overallScore: integer("overall_score"),
    dimensionScores: text("dimension_scores", { mode: "json" }).$type<DimensionScore[]>(),
    good: text("good", { mode: "json" }).$type<string[]>(),
    bad: text("bad", { mode: "json" }).$type<string[]>(),
    ugly: text("ugly", { mode: "json" }).$type<string[]>(),
    improvedAnswer: text("improved_answer", { mode: "json" }).$type<CitedSentence[]>(),
    status: text("status", { enum: ATTEMPT_STATUSES }).notNull().default("pending"),
    /** Mock interviews: the answer this follow-up question replied to. */
    followUpOfAttemptId: text("follow_up_of_attempt_id").references((): AnySQLiteColumn => attempts.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("attempts_question_idx").on(t.questionId), index("attempts_session_idx").on(t.sessionId)],
);

export const LIBRARY_STATUSES = ["draft", "verified"] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
/** "ai": saved from an AI answer in the Question bank. */
export const LIBRARY_ORIGINS = ["attempt", "imported", "manual", "ai"] as const;

/**
 * "My best answer" for a question, one per methodology. Every sentence cites
 * verified facts or carries a gap; only an answer with no gaps can be marked verified.
 */
export const answerLibrary = sqliteTable(
  "answer_library",
  {
    id: id(),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    answer: text("answer", { mode: "json" }).$type<CitedSentence[]>().notNull(),
    /** One best answer per question per methodology, so the two can be compared. */
    methodology: text("methodology", { enum: METHODOLOGIES }).notNull().default("classic"),
    status: text("status", { enum: LIBRARY_STATUSES }).notNull().default("draft"),
    origin: text("origin", { enum: LIBRARY_ORIGINS }).notNull().default("attempt"),
    promotedFromAttemptId: text("promoted_from_attempt_id").references(() => attempts.id, { onDelete: "set null" }),
    sourceDocId: text("source_doc_id").references(() => sourceDocuments.id, { onDelete: "set null" }),
    /** Set when a cited fact changed after the answer was saved. */
    stale: integer("stale", { mode: "boolean" }).notNull().default(false),
    verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
    lastDrilledAt: integer("last_drilled_at", { mode: "timestamp_ms" }),
    /** Flashcard drill schedule, a light SM-2. */
    drillEase: real("drill_ease").notNull().default(2.5),
    drillDueAt: integer("drill_due_at", { mode: "timestamp_ms" }),
    drillCount: integer("drill_count").notNull().default(0),
    /** The story this answer tells, if any. Only answers that tell a story show on the Story map. */
    storyId: text("story_id").references(() => stories.id, { onDelete: "set null" }),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("answer_library_question_method_uq").on(t.questionId, t.methodology)],
);

/** "clean": your best answer, tightened. "best": a new answer written from your verified facts. */
export const PROPOSAL_KINDS = ["clean", "best"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

/**
 * A new version of a best answer the AI wrote, waiting beside it until the
 * user picks one ("Use this version") or keeps their own. One per best answer;
 * running the AI again replaces it. The best answer never changes by itself.
 */
export const libraryProposals = sqliteTable(
  "library_proposals",
  {
    id: id(),
    entryId: text("entry_id")
      .notNull()
      .references(() => answerLibrary.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PROPOSAL_KINDS }).notNull(),
    sentences: text("sentences", { mode: "json" }).$type<CitedSentence[]>().notNull(),
    /** What the AI read, for "What the AI read": verified facts, the user's own answer and the job's brief. */
    factCount: integer("fact_count").notNull(),
    basedOnAttemptId: text("based_on_attempt_id").references(() => attempts.id, { onDelete: "set null" }),
    roleId: text("role_id").references(() => roles.id, { onDelete: "set null" }),
    model: text("model"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("library_proposals_entry_uq").on(t.entryId)],
);

/**
 * An answer Claude wrote for a bank question from the user's verified facts,
 * their own earlier answer and the question's job, one per question per
 * methodology. Kept apart from the best-answer library: it is Claude's
 * suggestion, shown beside the user's own answers, until the user saves it
 * there as a draft. Every claim cites a verified fact or is a gap.
 */
export const aiAnswers = sqliteTable(
  "ai_answers",
  {
    id: id(),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    methodology: text("methodology", { enum: METHODOLOGIES }).notNull().default("classic"),
    answer: text("answer", { mode: "json" }).$type<CitedSentence[]>().notNull(),
    /** The job whose brief went with the question, if any. */
    roleId: text("role_id").references(() => roles.id, { onDelete: "set null" }),
    /** The user's own answer that went with the question, if any. */
    basedOnAttemptId: text("based_on_attempt_id").references(() => attempts.id, { onDelete: "set null" }),
    /** How many verified facts were available when it was written. */
    factCount: integer("fact_count").notNull().default(0),
    /** The model that wrote it. */
    model: text("model"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("ai_answers_question_method_uq").on(t.questionId, t.methodology)],
);

/**
 * How relevant each bank question is to a targeted role, from the job
 * description analysis. Drives the targeted practice picker and coverage.
 */
export const roleQuestionTargets = sqliteTable(
  "role_question_targets",
  {
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    /** 3 = tests a core competency, 2 = an important one, 1 = loosely related. */
    relevance: integer("relevance").notNull(),
    /** The role's competencies this question tests, by name. */
    competencies: text("competencies", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** The question was written from the job description, not taken from the bank. */
    predicted: integer("predicted", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("role_question_targets_uq").on(t.roleId, t.questionId), index("role_question_targets_question_idx").on(t.questionId)],
);

/** Spaced-repetition state that drives the weighted question picker. */
export const questionStats = sqliteTable("question_stats", {
  questionId: text("question_id")
    .primaryKey()
    .references(() => questions.id, { onDelete: "cascade" }),
  ease: real("ease").notNull().default(2.5),
  dueAt: integer("due_at", { mode: "timestamp_ms" }),
  rollingScore: real("rolling_score"),
  seenCount: integer("seen_count").notNull().default(0),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }),
});

export interface BriefSource {
  title: string;
  url: string;
  /** The brief quotes this page, rather than only having found it in a search. */
  cited: boolean;
}

/**
 * A company research brief written by Claude from a web search. Only the
 * company name and role title are sent; the brief and its sources are kept
 * here so the search is not repeated until the user asks.
 */
export const researchBriefs = sqliteTable(
  "research_briefs",
  {
    id: id(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    /** The role the brief was written for, if one was picked. */
    roleId: text("role_id").references(() => roles.id, { onDelete: "set null" }),
    briefMarkdown: text("brief_markdown").notNull(),
    sources: text("sources", { mode: "json" }).$type<BriefSource[]>().notNull(),
    model: text("model"),
    searchCount: integer("search_count"),
    /** The headquarters the brief's searches found, or null. Offered on the company page, never forced over the user's own. */
    hq: text("hq"),
    /** Every About card detail the searches found (ResearchDetails); null on briefs from before details were asked for. */
    details: text("details", { mode: "json" }).$type<Record<string, string | null>>(),
    fetchedAt: createdAt(),
  },
  (t) => [index("research_briefs_company_idx").on(t.companyId)],
);

/** Extra research added to a brief later: picked topics and a typed phrase, written as extra sections. */
export const researchBriefAdditions = sqliteTable(
  "research_brief_additions",
  {
    id: id(),
    briefId: text("brief_id")
      .notNull()
      .references(() => researchBriefs.id, { onDelete: "cascade" }),
    /** BRIEF_TOPICS ids that were picked. */
    topics: text("topics", { mode: "json" }).$type<string[]>().notNull(),
    /** What the user typed to search for, or null. */
    phrase: text("phrase"),
    markdown: text("markdown").notNull(),
    sources: text("sources", { mode: "json" }).$type<BriefSource[]>().notNull(),
    model: text("model"),
    searchCount: integer("search_count"),
    createdAt: createdAt(),
  },
  (t) => [index("research_brief_additions_brief_idx").on(t.briefId)],
);

// ── Company interview pack ──────────────────────────────────────────────────

export const PACK_ITEM_KINDS = ["file", "link", "text"] as const;
export type PackItemKind = (typeof PACK_ITEM_KINDS)[number];

/**
 * What a company hands every candidate about itself and its interviews: a
 * guide as a PDF, web pages, pasted emails. It belongs to the company, so
 * every job there shows it. Files, and PDFs behind links, are encrypted in the
 * vault; the readable text is kept here.
 */
export const companyPackItems = sqliteTable(
  "company_pack_items",
  {
    id: id(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PACK_ITEM_KINDS }).notNull(),
    title: text("title").notNull(),
    /** The uploaded file, or the saved copy of a PDF or picture a link led to. */
    fileId: text("file_id").references(() => encryptedFiles.id, { onDelete: "set null" }),
    /** For a link: its address, http or https. */
    url: text("url"),
    text: text("text"),
    /** For a link: whether the site lets other pages show it in a frame; null when it could not be reached. */
    frameable: integer("frameable", { mode: "boolean" }),
    /** Why there is no text to read, in words for the user. */
    readNote: text("read_note"),
    /** When the text was last read: when added, or when a link was read again. */
    readAt: integer("read_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("company_pack_items_company_idx").on(t.companyId)],
);

/** One line pulled out of the pack, with the words it rests on. */
export interface PackLine {
  text: string;
  /** Copied from the pack; empty when it was not found there. */
  quote: string;
  /** The title of the item the quote is in, or empty. */
  from: string;
}

export interface PackStage extends PackLine {
  name: string;
  /** What to bring or have ready, or empty. */
  bring: string;
}

export interface PackHighlights {
  summary: string;
  stages: PackStage[];
  lookFor: PackLine[];
  prepare: PackLine[];
  practical: PackLine[];
  company: PackLine[];
  /** Claude's own suggestions, so they carry no quote. */
  questions: string[];
}

/** An item the assessment read; `cut` when only its first part fit. */
export interface PackRead {
  id: string;
  title: string;
  cut: boolean;
}

/** The latest AI assessment of a company's pack; a new one replaces it. */
export const companyPackAssessments = sqliteTable("company_pack_assessments", {
  companyId: text("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  highlights: text("highlights", { mode: "json" }).$type<PackHighlights>().notNull(),
  read: text("read", { mode: "json" }).$type<PackRead[]>().notNull(),
  model: text("model"),
  createdAt: createdAt(),
});

// ── Grading and scorer calibration ──────────────────────────────────────────

/** The user's own 1-5 grades for an answer, used to check the scorer agrees with them. */
export const humanGrades = sqliteTable(
  "human_grades",
  {
    id: id(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    rubricId: text("rubric_id").notNull(),
    rubricVersion: integer("rubric_version").notNull(),
    /** The same answer can be graded once per methodology. */
    methodology: text("methodology", { enum: METHODOLOGIES }).notNull().default("classic"),
    grades: text("grades", { mode: "json" }).$type<Record<string, number>>().notNull(),
    /**
     * True when the grade was made without seeing Claude's score for the answer.
     * Only blind grades count toward the agreement check: a grade made after
     * reviewing Claude's score mostly measures agreement with what was shown.
     */
    blind: integer("blind", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("human_grades_attempt_method_uq").on(t.attemptId, t.methodology)],
);

/**
 * The user's review of Claude's score on one answer: their final 1-5 per
 * dimension (equal to Claude's where they agreed) and an optional note per
 * dimension. Kept apart from human_grades, which hold blind grades only.
 */
export const scoreReviews = sqliteTable(
  "score_reviews",
  {
    id: id(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    methodology: text("methodology", { enum: METHODOLOGIES }).notNull().default("classic"),
    rubricId: text("rubric_id").notNull(),
    rubricVersion: integer("rubric_version").notNull(),
    /** Claude's scores when reviewed, so a later rescore can't change what the review was about. */
    claudeScores: text("claude_scores", { mode: "json" }).$type<Record<string, number>>().notNull(),
    scores: text("scores", { mode: "json" }).$type<Record<string, number>>().notNull(),
    notes: text("notes", { mode: "json" }).$type<Record<string, string>>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("score_reviews_attempt_method_uq").on(t.attemptId, t.methodology)],
);

/**
 * "Clean up with AI" on an answer: Claude's rebuild of what you said into the
 * shape of a methodology, with every sentence's source checked in code. One per
 * answer and methodology; running it again replaces it. The answer itself and
 * its score never change.
 */
export const answerCleanups = sqliteTable(
  "answer_cleanups",
  {
    id: id(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    methodology: text("methodology", { enum: METHODOLOGIES }).notNull().default("classic"),
    sentences: text("sentences", { mode: "json" }).$type<CleanSentence[]>().notNull(),
    keyPoints: text("key_points", { mode: "json" }).$type<CleanKeyPoint[]>().notNull(),
    changes: text("changes", { mode: "json" }).$type<string[]>().notNull(),
    model: text("model"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("answer_cleanups_attempt_method_uq").on(t.attemptId, t.methodology)],
);

/**
 * Your own version of a rubric ("Make my version"), kept in the vault beside
 * the shipped files in rubrics/. The body is a whole rubric, validated with the
 * same schema as the files when loaded. Versions start at 101, so a shipped v2
 * never collides with yours, and the newest version is the one new scores use.
 */
export const userRubrics = sqliteTable(
  "user_rubrics",
  {
    id: id(),
    rubricId: text("rubric_id").notNull(),
    version: integer("version").notNull(),
    /** The version this one was copied from. */
    basedOnVersion: integer("based_on_version").notNull(),
    body: text("body", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** What changed and why, in your words. */
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("user_rubrics_id_version_uq").on(t.rubricId, t.version)],
);

export interface CalibrationDisagreement {
  attemptId: string;
  key: string;
  human: number;
  model: number;
}

export interface CalibrationRubricResult {
  version: number;
  answers: number;
  agreement: number;
  passed: boolean;
}

/**
 * Small app-wide preferences, one row per key. Lives in the encrypted
 * database, so it is only readable while the vault is unlocked.
 */
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: updatedAt(),
});

/** One run of the scorer against the user's grades: the gate before the practice loop. */
export const calibrationRuns = sqliteTable("calibration_runs", {
  id: id(),
  /** Null means classic. Each methodology is calibrated on its own. */
  methodology: text("methodology", { enum: METHODOLOGIES }),
  /** Rubric versions the graded answers were scored with, e.g. { "behavioral": 1 }. */
  rubricVersions: text("rubric_versions", { mode: "json" }).$type<Record<string, number>>(),
  answerCount: integer("answer_count").notNull(),
  answerAgreement: real("answer_agreement").notNull(),
  dimensionAgreement: real("dimension_agreement").notNull(),
  passed: integer("passed", { mode: "boolean" }).notNull(),
  perDimension: text("per_dimension", { mode: "json" })
    .$type<Record<string, { agreement: number; meanDifference: number; count: number; exact?: number }>>()
    .notNull(),
  disagreements: text("disagreements", { mode: "json" }).$type<CalibrationDisagreement[]>().notNull(),
  model: text("model").notNull(),
  /**
   * Agreement per rubric. A rubric version counts as calibrated only when its
   * own answers pass, so one well-graded question type can't vouch for another.
   * Null on runs from before this existed: those fall back to the run's pass.
   */
  rubricResults: text("rubric_results", { mode: "json" }).$type<Record<string, CalibrationRubricResult>>(),
  /** Graded answers left out because the rubric they were graded under is no longer installed. */
  skippedAnswers: integer("skipped_answers").notNull().default(0),
  createdAt: createdAt(),
});

// ── Interview cheat sheets ──────────────────────────────────────────────────

/** How a sheet was made: generated in the app, brought back from claude.ai, or built from the app's data alone. */
export const CHEAT_SHEET_MODES = ["generate", "prompt_pack", "app_data", "attached"] as const;
export type CheatSheetMode = (typeof CHEAT_SHEET_MODES)[number];

/**
 * Why a line is marked on the sheet:
 * - fill_in: a claim about the user that no verified fact backs; shows what to supply.
 * - unverified: an imported claim about the user that cites no verified fact.
 * - unsourced: an imported company figure with no source.
 * - estimate: a third-party figure, labeled as such.
 * - unconfirmed: rests on a web finding about an interviewer that their own
 *   profile does not back, so it may be about a namesake.
 * - inferred: a read of an interviewer that no web source backs.
 */
export const SHEET_FLAGS = ["fill_in", "unverified", "unsourced", "estimate", "unconfirmed", "inferred"] as const;
export type SheetFlag = (typeof SHEET_FLAGS)[number];

export interface SheetItem {
  /** A short label, such as "Founded" or a question. Empty when the line has none. */
  label: string;
  text: string;
  /** Verified fact ids the line rests on (claims about the user). */
  factIds: string[];
  /** Positions in the sheet's sources list (claims about the company). */
  sources: number[];
  flag: SheetFlag | null;
  /** For fill_in: what the user should supply. */
  note: string | null;
}

export interface CheatSheetContent {
  /** One line: the role and what the interview is. */
  headline: string;
  /** Up to four short tags shown under the title. */
  pills: string[];
  /** Sections by key (see lib/cheatsheet/model.ts), each a list of lines. */
  sections: Record<string, SheetItem[]>;
  /**
   * What the band's plan section holds, which decides its heading: the first
   * 90 days, or a case study's likely prompt and structure (see
   * lib/cheatsheet/stage.ts). Set in code from the round's kind; absent on
   * sheets made before the section existed and on imported ones.
   */
  planKind?: "ninety" | "case" | "pov";
  /**
   * The band's heading when the job's role profile gives one, such as
   * "Scenario walk-through" (see lib/cheatsheet/role-profile.ts). The user's
   * own words from the saved profile, set in code; absent means the round
   * kind's standard heading.
   */
  planTitle?: string;
  /**
   * Which page this is: "company" (a first screen: company snapshot, products,
   * terms, industry) or "interviewer" (hiring manager and later: the person,
   * their team, your stories, a short company block). Set in code from the
   * round's kind; absent means "company".
   */
  focus?: "company" | "interviewer";
  /** The interviewer's name when the sheet is about one person, for the title and the "Who … is" heading. Set in code. */
  person?: string;
  /**
   * Catalog sections the user added to this sheet (see lib/cheatsheet/extras.ts),
   * kept so building again offers the same ones. Absent when none were added.
   */
  extras?: string[];
  /** The user's own section: its heading as typed, and what they asked for in it. */
  custom?: { title: string; ask: string };
  /**
   * For a sheet read from a file or pasted text: how many lines it had, how
   * many the sections hold, and whether the page has scripts (which never
   * run inside the app). `fileOnly` and `chars` say why no sections were made
   * and how much text it has. `shortened` is the model that shortened the file
   * to this one-page version, when the user asked for that. Set in code;
   * absent on built sheets and on ones imported before.
   */
  imported?: { lines: number; kept: number; scripts: boolean; fileOnly?: "long" | "no_text"; chars?: number; shortened?: string };
  /**
   * What the check after a build found that code cannot see (see
   * lib/cheatsheet/checks.ts). Shown as warnings; nothing is rewritten.
   * Dropped when the sheet is edited, since the lines it points at may have moved.
   */
  checks?: SheetProblem[];
}

/** One problem a check found on a sheet line. */
export interface SheetProblem {
  /** The section's key and the line's place in it, 0 first. */
  section: string;
  index: number;
  /** number: a figure no cited fact holds. topic: a personal topic used as common ground. intro: too long to say in 20 seconds. length: the sheet will not fit one page. */
  kind: "number" | "topic" | "intro" | "length";
  message: string;
}

export interface SheetSource {
  title: string;
  url: string;
}

/** Cited web research kept with a generated sheet, so later rounds can reuse it. */
export interface SheetResearch {
  /**
   * Cited statements. `scope` is set in code, never by Claude:
   * - "org": about the interviewers' team or org;
   * - "person": about one interviewer, named in `person`. Shown as unconfirmed
   *   unless it matches the profile the user uploaded for them;
   * - "pay": the role's publicly posted pay range (shown on the sheet's
   *   logistics line and never passed on to the compose call).
   * "org" and "person" are researched per round (see `orgKey`). No scope means
   * the company in general, which every round of the company reuses.
   */
  items: { text: string; urls: string[]; scope?: "org" | "person" | "pay"; person?: string }[];
  sources: SheetSource[];
  searchCount: number;
  /**
   * Which interviewers the "org" and "person" statements were researched for (see
   * ai/cheat-sheet.ts orgKey). Absent on research saved before org research existed.
   */
  orgKey?: string;
  /**
   * The added sections this research was asked to cover (see
   * lib/cheatsheet/extras.ts researchTopics), so a sheet that adds another one
   * gets a short search for it instead of an empty section.
   */
  extras?: string[];
  /**
   * Set when the company statements were taken from the company's research
   * brief rather than searched: which brief, how many additions and which
   * sections were left out. A different stamp means the brief changed since.
   */
  brief?: string;
}

/** One cheat sheet per interview round, whichever way it was made. */
export const cheatSheets = sqliteTable(
  "cheat_sheets",
  {
    id: id(),
    /** The interview this sheet is for. Null for a sheet attached to a job or company only. */
    roundId: text("round_id").references(() => interviewRounds.id, { onDelete: "cascade" }),
    /** The job: the interview's job, or the job an attached sheet is tied to. */
    roleId: text("role_id").references(() => roles.id, { onDelete: "cascade" }),
    /** Set when an attached sheet is tied to a company and no job. */
    companyId: text("company_id").references(() => companies.id, { onDelete: "cascade" }),
    /**
     * A round of the job's hiring process this sheet is attached to directly,
     * for a round with no interview yet (or a sheet kept beside the
     * interview's own). An interview's sheet gets its round from the
     * interview, so this stays null there.
     */
    hiringStepId: text("hiring_step_id").references(() => hiringSteps.id, { onDelete: "set null" }),
    /** An attached sheet's own name, such as "Intro call with the CEO". */
    title: text("title"),
    /** When the meeting was, YYYY-MM-DD, for an attached sheet. */
    meetingDate: text("meeting_date"),
    /** The file it came from, kept encrypted so it can be viewed as it was. */
    originalFileId: text("original_file_id").references(() => encryptedFiles.id, { onDelete: "set null" }),
    mode: text("mode", { enum: CHEAT_SHEET_MODES }).notNull(),
    content: text("content", { mode: "json" }).$type<CheatSheetContent>().notNull(),
    sources: text("sources", { mode: "json" }).$type<SheetSource[]>().notNull(),
    /** The web research behind a generated sheet, reused by the company's later sheets for a week. */
    research: text("research", { mode: "json" }).$type<SheetResearch>(),
    researchAt: integer("research_at", { mode: "timestamp_ms" }),
    /**
     * The version before the last rebuild, import or edit, so one step can be
     * undone. `fileId` is set when that version came with another file than the
     * sheet has now (null: it had none); absent, both share the sheet's file.
     */
    previous: text("previous", { mode: "json" }).$type<{ mode: CheatSheetMode; content: CheatSheetContent; sources: SheetSource[]; fileId?: string | null }>(),
    model: text("model"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("cheat_sheets_round_uq").on(t.roundId), index("cheat_sheets_role_idx").on(t.roleId), index("cheat_sheets_company_idx").on(t.companyId), index("cheat_sheets_step_idx").on(t.hiringStepId)],
);

// ── Lessons learned ─────────────────────────────────────────────────────────

/**
 * Patterns from past interview loops ("Lead with the outcome"), shown on each
 * job page while preparing. Written by the user or imported from a playbook.
 */
export const lessons = sqliteTable("lessons", {
  id: id(),
  title: text("title").notNull(),
  text: text("text").notNull().default(""),
  sourceDocId: text("source_doc_id").references(() => sourceDocuments.id, { onDelete: "set null" }),
  /** The interview whose debrief the lesson came from, when it was added from a job's Lessons tab. */
  sourceRoundId: text("source_round_id").references(() => interviewRounds.id, { onDelete: "set null" }),
  /** How a call is checked for this lesson. Null: no check written yet. */
  checkKind: text("check_kind", { enum: LESSON_CHECK_KINDS }),
  /** What counts as keeping the lesson, in the user's words. */
  keptWhen: text("kept_when").notNull().default(""),
  /** What counts as missing it. */
  missedWhen: text("missed_when").notNull().default(""),
  /** Which answers it applies to, such as "Technical questions". Empty: every answer. */
  appliesTo: text("applies_to").notNull().default(""),
  /** The user approved the check, so calls are scored against it. A drafted check starts off. */
  checkOn: integer("check_on", { mode: "boolean" }).notNull().default(false),
  /** For a counted check: what is counted, and the limit (or, for figures, the least) that keeps it. */
  countMetric: text("count_metric", { enum: COUNT_METRICS }),
  countTarget: real("count_target"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** What was decided about a "do better" point from a debrief on the job page's Lessons tab. */
export const DEBRIEF_POINT_DECISIONS = ["added", "same", "job_only"] as const;
export type DebriefPointDecision = (typeof DEBRIEF_POINT_DECISIONS)[number];

/**
 * A "do better" point from an interview's debrief that was turned into a
 * lesson, matched to an existing one, or kept for that job only. Points with
 * no row here are still waiting in the Lessons tab's inbox. `pointKey` is the
 * point's normalized text, so an edited debrief brings a changed point back.
 */
export const debriefLessonPoints = sqliteTable(
  "debrief_lesson_points",
  {
    id: id(),
    roundId: text("round_id")
      .notNull()
      .references(() => interviewRounds.id, { onDelete: "cascade" }),
    pointKey: text("point_key").notNull(),
    decision: text("decision", { enum: DEBRIEF_POINT_DECISIONS }).notNull(),
    lessonId: text("lesson_id").references(() => lessons.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("debrief_lesson_points_round_key_uq").on(t.roundId, t.pointKey)],
);

/** "separate": not the lesson its words look like, so it is suggested on its own. */
export const LESSON_SUGGESTION_DECISIONS = ["added", "same", "dismissed", "separate"] as const;
export type LessonSuggestionDecision = (typeof LESSON_SUGGESTION_DECISIONS)[number];

/** A possible lesson the model found in the user's calls. Quotes are checked to be in the transcript. */
export interface AiLessonSuggestion {
  title: string;
  text: string;
  why: string;
  kind: "answer" | "call";
  keptWhen: string;
  missedWhen: string;
  evidence: { docId: string; part: number; quote: string; note: string }[];
  model: string;
}

/**
 * What was decided about a possible lesson on the Lessons learned page, and the
 * possible lessons the model found. Patterns counted or scored in code are
 * worked out on each visit and only get a row once decided. Debrief points
 * keep their own decisions in debrief_lesson_points.
 */
export const lessonSuggestions = sqliteTable(
  "lesson_suggestions",
  {
    id: id(),
    /** "count:fillers", "score:impact" or "ai:<the headline's words>". */
    key: text("key").notNull(),
    /** Null: found by the model and still waiting. */
    decision: text("decision", { enum: LESSON_SUGGESTION_DECISIONS }),
    lessonId: text("lesson_id").references(() => lessons.id, { onDelete: "set null" }),
    /** How bad the pattern was when dismissed; it comes back only when clearly worse. */
    level: real("level"),
    ai: text("ai", { mode: "json" }).$type<AiLessonSuggestion>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("lesson_suggestions_key_uq").on(t.key)],
);

// ── Claude usage ────────────────────────────────────────────────────────────

/**
 * One row per Claude run (an app action such as scoring an answer), kept as
 * an audit of API use and its estimated cost. Metadata only: never prompt or
 * response text. Rows are never edited or deleted by the app.
 */
export const claudeUsage = sqliteTable(
  "claude_usage",
  {
    id: id(),
    createdAt: createdAt(),
    /** An id from AI_FEATURES (src/lib/ai/features.ts). */
    feature: text("feature").notNull(),
    /** The model the app asked for. */
    model: text("model").notNull(),
    /** The model that answered; differs after a fallback, null when nothing came back. */
    servedModel: text("served_model"),
    /** "ok" or the error code the run ended with, such as RATE_LIMITED. */
    status: text("status").notNull(),
    requests: integer("requests").notNull().default(1),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    webSearches: integer("web_searches").notNull().default(0),
    /** Estimated US dollars at list price when the run happened; null when the model had no price. */
    costUsd: real("cost_usd"),
    /** PRICE_TABLE_VERSION used for costUsd, so a later price change is visible. */
    priceVersion: text("price_version").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    /** The job the run was for, when the action belongs to one. */
    roleId: text("role_id").references(() => roles.id, { onDelete: "set null" }),
  },
  (t) => [index("claude_usage_created_idx").on(t.createdAt), index("claude_usage_feature_idx").on(t.feature)],
);

// ── Speech runs ─────────────────────────────────────────────────────────────

/**
 * One row per time a speech model turned audio into text: a practice answer,
 * an imported recording, times for a pasted transcript, a model comparison or
 * the self-test. Metadata only, never the audio or the text heard. Rows are
 * never edited or deleted by the app.
 */
export const speechRuns = sqliteTable(
  "speech_runs",
  {
    id: id(),
    createdAt: createdAt(),
    /** What the run was for: a SPEECH_RUN_KINDS id (src/lib/speech/run-log.ts). */
    kind: text("kind").notNull(),
    /** The engine and model, such as "transcribe.cpp parakeet-tdt-0.6b-v2". */
    engine: text("engine").notNull(),
    /** The model's display name, such as "Parakeet TDT 0.6B v2". */
    model: text("model").notNull(),
    /** "ok" or "failed". */
    status: text("status").notNull(),
    /** Length of the audio as the engine measured it; null when the run failed. */
    audioSeconds: real("audio_seconds"),
    /** Wall-clock time the model worked, loading included when it had to load. */
    durationMs: integer("duration_ms").notNull().default(0),
    /** A short reason when the run failed. Never contains what was said. */
    error: text("error"),
  },
  (t) => [index("speech_runs_created_idx").on(t.createdAt), index("speech_runs_kind_idx").on(t.kind)],
);

// ── Questions to ask ────────────────────────────────────────────────────────

export const ASK_QUESTION_ORIGINS = ["mine", "starter", "cheat_sheet", "interview"] as const;
export type AskQuestionOrigin = (typeof ASK_QUESTION_ORIGINS)[number];

/**
 * The user's library of questions to ask the interviewer back. Kept apart
 * from `questions` (asked of the user). Each tag list narrows where the
 * question fits; an empty list means it fits any. Only the company is a hard
 * filter: a question tied to one company is never suggested for another.
 */
export const askQuestions = sqliteTable(
  "ask_questions",
  {
    id: id(),
    text: text("text").notNull(),
    /** What the user is listening for, or why the question is worth asking. */
    why: text("why"),
    /** A topic, such as "The team" or "Success in the role". Free text. */
    theme: text("theme"),
    /** Kinds of job it suits, such as "Director of Solutions Engineering". Matched loosely to job titles. */
    roleTags: text("role_tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Null: any company. */
    companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
    /** Who to ask: interviewer roles or titles, such as "Recruiter" or "VP Sales". */
    audiences: text("audiences", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** When in the process, such as "Recruiter screen" or "Final round". */
    stages: text("stages", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    origin: text("origin", { enum: ASK_QUESTION_ORIGINS }).notNull().default("mine"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ask_questions_company_idx").on(t.companyId)],
);

/**
 * A question the user asked back in one interview, and what they heard. The
 * library link is kept when the wording matches a library question; the
 * question's own wording is stored so the record survives the library item.
 */
export type AskedBackOrigin = "mine" | "transcript";

export const askedBack = sqliteTable(
  "asked_back",
  {
    id: id(),
    roundId: text("round_id")
      .notNull()
      .references(() => interviewRounds.id, { onDelete: "cascade" }),
    askQuestionId: text("ask_question_id").references(() => askQuestions.id, { onDelete: "set null" }),
    /** The wording as it stood on the interview's list. */
    question: text("question").notNull(),
    /** normalizeText(question), to find the row again from the list. */
    questionKey: text("question_key").notNull(),
    /** What they said, in the user's words or summarized from the transcript. Unverified. */
    answer: text("answer"),
    /** "transcript": found by question extraction; "mine": ticked or typed by the user. */
    origin: text("origin").$type<AskedBackOrigin>().notNull().default("mine"),
    /** How the question was worded in the call, when it differs from the list's wording. */
    askedAs: text("asked_as"),
    /** The interviewer who answered, when the transcript shows it. */
    answeredBy: text("answered_by"),
    /** The user marked this answer as worth reusing (a star on Questions to ask). */
    useful: integer("useful", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("asked_back_round_key_uq").on(t.roundId, t.questionKey), index("asked_back_question_idx").on(t.askQuestionId)],
);

// ── Background Claude runs ──────────────────────────────────────────────────

export const AI_RUN_STATUSES = ["running", "done", "failed"] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

/**
 * One Claude action started from a button and run in the background, so the
 * user can leave the page while Claude works. Holds what the header and the
 * notices show: never prompt or response text. Rows still "running" when the
 * vault unlocks are from a run the lock or a restart cut short.
 */
// ── Saved role profiles for cheat sheets ────────────────────────────────────

/**
 * The user's roles (the Roles page): each a role profile for cheat sheets,
 * offered under Role on every job, and the question categories it is about.
 * Jobs link to one with roles.role_profile_id. Each holds the user's own structure for one kind of
 * work; nothing here comes from another person's data.
 */
export const roleProfiles = sqliteTable("role_profiles", {
  id: id(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  /** How the profile is listed under Role, such as "Detection Engineer". Unique, compared without case. */
  name: text("name").notNull(),
  /** The whole profile as saved from a job's review step (see lib/cheatsheet/role-profile.ts). */
  profile: text("profile", { mode: "json" }).$type<SheetProfile>().notNull(),
});

export const ROLE_CATEGORY_WEIGHTS = ["core", "sometimes"] as const;
export type RoleCategoryWeight = (typeof ROLE_CATEGORY_WEIGHTS)[number];

/**
 * The question categories a role is about, in the user's order: "core" for
 * what every interview for the role tests, "sometimes" for what comes up in
 * some. Coverage and gaps on the Roles page are counted over these.
 */
export const roleWorkCategories = sqliteTable(
  "role_work_categories",
  {
    roleProfileId: text("role_profile_id")
      .notNull()
      .references(() => roleProfiles.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => workCategories.id, { onDelete: "cascade" }),
    weight: text("weight", { enum: ROLE_CATEGORY_WEIGHTS }).notNull().default("core"),
    position: integer("position").notNull().default(0),
  },
  (t) => [uniqueIndex("role_work_categories_uq").on(t.roleProfileId, t.categoryId), index("role_work_categories_category_idx").on(t.categoryId)],
);

export const aiRuns = sqliteTable(
  "ai_runs",
  {
    id: id(),
    createdAt: createdAt(),
    /** An id from AI_FEATURES (src/lib/ai/features.ts). */
    feature: text("feature").notNull(),
    /** What the run works on, such as "research-company:<companyId>". One running run per key. */
    runKey: text("run_key").notNull(),
    /** Shown in the header and notices, such as "Research brief: Northwind Ledger". */
    label: text("label").notNull(),
    /** The page the run belongs to: its banner shows there and Open goes there. */
    href: text("href").notNull(),
    status: text("status", { enum: AI_RUN_STATUSES }).notNull().default("running"),
    /** The outcome in one line once finished: a summary or a friendly error. */
    message: text("message"),
    /** Where Open goes once finished, with the page's own result notice. */
    resultHref: text("result_href"),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    /** When the user dismissed or opened the finished notice. */
    seenAt: integer("seen_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("ai_runs_status_idx").on(t.status), index("ai_runs_key_idx").on(t.runKey)],
);

/**
 * When each AI action last finished, by run key (one row per key, kept after
 * ai_runs are pruned), so an AI button's hover can say when it last ran.
 */
export const aiLastRuns = sqliteTable("ai_last_runs", {
  /** The run key, such as "research-company:<companyId>". */
  runKey: text("run_key").primaryKey(),
  /** An id from AI_FEATURES. */
  feature: text("feature").notNull(),
  status: text("status", { enum: ["done", "failed"] }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }).notNull(),
});
