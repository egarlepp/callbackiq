import { and, asc, desc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import { AiError, type ClaudeClient } from "../ai/client";
import { extractAnswers } from "../ai/extract-answers";
import { applyLinks, LINK_BATCH, linkFacts, type LinkRequest } from "../ai/link-facts";
import { enforceStoredAnswer } from "../ai/suggest-answer";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  ANSWER_PARTS,
  answerLibrary,
  attempts,
  DEFAULT_METHODOLOGY,
  encryptedFiles,
  facts,
  LIBRARY_STATUSES,
  METHODOLOGIES,
  QUESTION_CATEGORIES,
  questions,
  roleQuestionTargets,
  sourceDocuments,
  type CitedSentence,
  type LibraryStatus,
  type Methodology,
  type QuestionCategory,
  type AnswerUpgrade,
  type StoredAnswerImport,
} from "../db/schema";
import { guessCategory, matchUpgradeQuestion, normalizeQuestion, parsePlaybookHtml } from "../ingest/playbook";
import { findSimilar, type DuplicateMatch } from "./dedup";
import { addImportedFacts, profileMatcher, type ImportFactCandidate } from "./fact-import";
import { importLessons, LESSON_CHOICES, listLessons, matchLesson, type LessonMatch } from "./lessons";
import { MAX_IMPORT_BYTES } from "./sources";
import { bankRefs } from "./targeting";

/*
 * "My best answer" library. One answer per question per methodology. Every
 * write goes through enforceStoredAnswer, so a sentence can only cite facts
 * that are verified at that moment; anything else is a visible gap. An answer
 * can be marked verified only when it has no gaps, and it is flagged stale
 * when a fact it cites is edited, unverified or deleted.
 */

export type LibraryErrorCode =
  | "ATTEMPT_NOT_FOUND"
  | "NO_SUGGESTION"
  | "VERIFIED_EXISTS"
  | "ENTRY_NOT_FOUND"
  | "HAS_GAPS"
  | "EMPTY_ANSWER"
  | "ANSWER_CHANGED"
  | "BLANK_LEFT"
  | "FACT_NOT_FOUND"
  | "NO_FACTS"
  | "NO_PROPOSAL"
  | "IMPORT_NOT_FOUND"
  | "IMPORT_NOT_READY";

const MESSAGES: Record<LibraryErrorCode, string> = {
  ATTEMPT_NOT_FOUND: "That answer no longer exists.",
  NO_SUGGESTION: "This attempt has no suggested answer to save.",
  VERIFIED_EXISTS: "You already have a verified best answer for this question and methodology. Tick replace to overwrite it.",
  ENTRY_NOT_FOUND: "That library answer no longer exists.",
  HAS_GAPS: "Fill or remove every gap before marking this answer verified. Each claim needs a verified fact behind it.",
  EMPTY_ANSWER: "The answer is empty.",
  ANSWER_CHANGED: "This answer changed since you opened the page. Check it and try again.",
  BLANK_LEFT: "Fill in the ___ in the sentence first.",
  FACT_NOT_FOUND: "That fact can't be used here. Check it on your Profile.",
  NO_FACTS: "You have no verified facts yet. Verify some on your Profile first: the AI writes from those only.",
  NO_PROPOSAL: "That AI version is no longer there. Run it again.",
  IMPORT_NOT_FOUND: "That document no longer exists.",
  IMPORT_NOT_READY: "Pull the answers out of this document first.",
};

/** Errors safe to show the user: messages never include answer or fact text. */
export class LibraryError extends Error {
  readonly code: LibraryErrorCode;
  constructor(code: LibraryErrorCode) {
    super(MESSAGES[code]);
    this.name = "LibraryError";
    this.code = code;
  }
}

type Entry = typeof answerLibrary.$inferSelect;

export function verifiedFactIds(db: DbExecutor): Set<string> {
  return new Set(db.select({ id: facts.id }).from(facts).where(eq(facts.verified, true)).all().map((f) => f.id));
}

function verifiedFactList(db: DbExecutor) {
  return db
    .select({ id: facts.id, type: facts.type, text: facts.text })
    .from(facts)
    .where(eq(facts.verified, true))
    .orderBy(asc(facts.type), asc(facts.createdAt))
    .all();
}

function findSlot(db: DbExecutor, questionId: string, methodology: Methodology): Entry | undefined {
  return db
    .select()
    .from(answerLibrary)
    .where(and(eq(answerLibrary.questionId, questionId), eq(answerLibrary.methodology, methodology)))
    .get();
}

/**
 * Writes an answer into a question's slot for one methodology, replacing a
 * draft. A verified answer is replaced only when `replace` is set.
 */
function writeSlot(
  db: DbExecutor,
  slot: { questionId: string; methodology: Methodology },
  answer: readonly CitedSentence[],
  origin: { origin: Entry["origin"]; promotedFromAttemptId?: string | null; sourceDocId?: string | null },
  replace: boolean,
): string {
  const checked = enforceStoredAnswer(answer, verifiedFactIds(db), slot.methodology);
  if (checked.sentences.length === 0) throw new LibraryError("EMPTY_ANSWER");
  const existing = findSlot(db, slot.questionId, slot.methodology);
  if (existing?.status === "verified" && !replace) throw new LibraryError("VERIFIED_EXISTS");
  const values = {
    answer: checked.sentences,
    status: "draft" as const,
    origin: origin.origin,
    promotedFromAttemptId: origin.promotedFromAttemptId ?? null,
    sourceDocId: origin.sourceDocId ?? null,
    stale: false,
    verifiedAt: null,
  };
  if (existing) {
    db.update(answerLibrary).set(values).where(eq(answerLibrary.id, existing.id)).run();
    return existing.id;
  }
  return db
    .insert(answerLibrary)
    .values({ questionId: slot.questionId, methodology: slot.methodology, ...values })
    .returning({ id: answerLibrary.id })
    .get().id;
}

// ── Saving and editing ──────────────────────────────────────────────────────

/**
 * Saves an answer outline from a cheat sheet as a draft best answer, unless
 * the question already has one for this methodology. Unverified claims become
 * gaps, as for every other draft. Returns the entry id, or null when taken.
 */
export function saveSheetDraft(
  db: DbExecutor,
  slot: { questionId: string; methodology: Methodology },
  answer: readonly CitedSentence[],
): string | null {
  if (findSlot(db, slot.questionId, slot.methodology)) return null;
  return writeSlot(db, slot, answer, { origin: "imported" }, false);
}

/**
 * Saves a suggested answer (every sentence citing verified facts, or marked as
 * a gap) as a draft best answer, unless the question already has one for this
 * methodology. Returns the entry id, or null when a slot was already taken.
 */
export function saveSuggestedDraft(
  db: DbExecutor,
  slot: { questionId: string; methodology: Methodology },
  answer: readonly CitedSentence[],
  from: { attemptId: string | null; sourceDocId: string | null },
): string | null {
  if (findSlot(db, slot.questionId, slot.methodology)) return null;
  return writeSlot(db, slot, answer, { origin: "attempt", promotedFromAttemptId: from.attemptId, sourceDocId: from.sourceDocId }, false);
}

/**
 * Saves an AI answer from the Question bank as the draft best answer for its
 * question and methodology. Citations are checked again against the facts
 * verified now. A verified best answer is only replaced when asked.
 */
export function saveAiAnswerAsDraft(
  db: DbExecutor,
  slot: { questionId: string; methodology: Methodology },
  answer: readonly CitedSentence[],
  opts: { replace?: boolean } = {},
): string {
  return writeSlot(db, slot, answer, { origin: "ai" }, opts.replace ?? false);
}

/** Saves a scored attempt's suggested answer as the draft best answer for its question and methodology. */
export function saveAttemptToLibrary(db: AppDatabase, attemptId: string, opts: { replace?: boolean } = {}): string {
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt) throw new LibraryError("ATTEMPT_NOT_FOUND");
  const suggested = attempt.improvedAnswer;
  if (attempt.status !== "scored" || !suggested?.length) throw new LibraryError("NO_SUGGESTION");
  return db.transaction((tx) =>
    writeSlot(
      tx,
      { questionId: attempt.questionId, methodology: attempt.methodology ?? DEFAULT_METHODOLOGY },
      suggested,
      { origin: "attempt", promotedFromAttemptId: attempt.id },
      opts.replace ?? false,
    ),
  );
}

export const editedSentenceSchema = z.object({
  text: z.string().max(2000),
  factIds: z.array(z.string()).max(20),
  gap: z.string().trim().max(300).nullable(),
  framing: z.boolean(),
  part: z.enum(ANSWER_PARTS).nullable(),
});
export type EditedSentence = z.infer<typeof editedSentenceSchema>;

/** Whether an edited sentence has the same words and facts as one already saved. */
function untouched(s: EditedSentence, saved: readonly CitedSentence[]): boolean {
  const facts = [...new Set(s.factIds)].sort().join();
  return saved.some((p) => p.text === s.text.trim() && [...p.factIds].sort().join() === facts);
}

/**
 * Saves the user's edit. The citation rule is enforced again on every
 * sentence. The answer stays verified only if the edit leaves no gaps;
 * saving also clears the stale flag, because the user has just re-read it.
 */
export function updateLibraryAnswer(db: AppDatabase, entryId: string, edited: readonly EditedSentence[]): { gaps: number } {
  const entry = db.select().from(answerLibrary).where(eq(answerLibrary.id, entryId)).get();
  if (!entry) throw new LibraryError("ENTRY_NOT_FOUND");
  const sentences = z.array(editedSentenceSchema).max(60).parse(edited);
  const checked = enforceStoredAnswer(
    // Citing a fact answers the gap note, but only when this edit did it: a sentence left as it was keeps its gap.
    sentences.map((s) => ({ text: s.text, factIds: s.factIds, gap: s.factIds.length && !untouched(s, entry.answer) ? null : s.gap, framing: s.framing, ...(s.part ? { part: s.part } : {}) })),
    verifiedFactIds(db),
    entry.methodology,
  );
  if (checked.sentences.length === 0) throw new LibraryError("EMPTY_ANSWER");
  const status: LibraryStatus = entry.status === "verified" && checked.gaps === 0 ? "verified" : "draft";
  db.update(answerLibrary)
    .set({ answer: checked.sentences, status, stale: false, verifiedAt: status === "verified" ? new Date() : null })
    .where(eq(answerLibrary.id, entryId))
    .run();
  return { gaps: checked.gaps };
}

/** Marks an answer as the user's verified best answer. Refused while any claim lacks a verified fact. */
export function verifyLibraryAnswer(db: AppDatabase, entryId: string, now = new Date()): void {
  const blocked = db.transaction((tx): LibraryErrorCode | null => {
    const entry = tx.select().from(answerLibrary).where(eq(answerLibrary.id, entryId)).get();
    if (!entry) return "ENTRY_NOT_FOUND";
    const checked = enforceStoredAnswer(entry.answer, verifiedFactIds(tx), entry.methodology);
    if (checked.gaps > 0 || checked.sentences.length === 0) {
      // Keep what the check found, so the page shows the gaps that blocked it.
      tx.update(answerLibrary).set({ answer: checked.sentences, status: "draft", verifiedAt: null }).where(eq(answerLibrary.id, entryId)).run();
      return checked.sentences.length === 0 ? "EMPTY_ANSWER" : "HAS_GAPS";
    }
    tx.update(answerLibrary)
      .set({ answer: checked.sentences, status: "verified", stale: false, verifiedAt: now })
      .where(eq(answerLibrary.id, entryId))
      .run();
    return null;
  });
  if (blocked) throw new LibraryError(blocked);
}

export function unverifyLibraryAnswer(db: AppDatabase, entryId: string): void {
  const res = db.update(answerLibrary).set({ status: "draft", verifiedAt: null }).where(eq(answerLibrary.id, entryId)).run();
  if (res.changes === 0) throw new LibraryError("ENTRY_NOT_FOUND");
}

export function deleteLibraryAnswer(db: AppDatabase, entryId: string): void {
  db.delete(answerLibrary).where(eq(answerLibrary.id, entryId)).run();
}

/**
 * Flags every library answer that cites one of these facts. Called when a fact
 * is edited, unverified or deleted. Scans in code rather than with JSON SQL,
 * to keep the schema portable; the library is small.
 */
export function markStaleForFacts(db: DbExecutor, factIds: readonly string[]): number {
  if (factIds.length === 0) return 0;
  const changed = new Set(factIds);
  const hit = db
    .select({ id: answerLibrary.id, answer: answerLibrary.answer })
    .from(answerLibrary)
    .where(eq(answerLibrary.stale, false))
    .all()
    .filter((e) => e.answer.some((s) => s.factIds.some((id) => changed.has(id))))
    .map((e) => e.id);
  if (hit.length) db.update(answerLibrary).set({ stale: true }).where(inArray(answerLibrary.id, hit)).run();
  return hit.length;
}

// ── Read models ─────────────────────────────────────────────────────────────

export interface LibraryItem {
  id: string;
  questionId: string;
  question: string;
  category: QuestionCategory;
  methodology: Methodology;
  status: LibraryStatus;
  stale: boolean;
  gaps: number;
  origin: Entry["origin"];
  drillCount: number;
  drillDueAt: Date | null;
  lastDrilledAt: Date | null;
  updatedAt: Date;
}

export const libraryFiltersSchema = z.object({
  methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
  status: z.enum(LIBRARY_STATUSES).optional(),
});

export function listLibrary(db: AppDatabase, filters: z.input<typeof libraryFiltersSchema> = {}): LibraryItem[] {
  const f = libraryFiltersSchema.parse(filters);
  return db
    .select({ entry: answerLibrary, question: questions.text, category: questions.category })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .where(and(eq(answerLibrary.methodology, f.methodology), f.status ? eq(answerLibrary.status, f.status) : undefined))
    .orderBy(desc(answerLibrary.updatedAt))
    .all()
    .map(({ entry, question, category }) => ({
      id: entry.id,
      questionId: entry.questionId,
      question,
      category,
      methodology: entry.methodology,
      status: entry.status,
      stale: entry.stale,
      gaps: entry.answer.filter((s) => s.gap).length,
      origin: entry.origin,
      drillCount: entry.drillCount,
      drillDueAt: entry.drillDueAt,
      lastDrilledAt: entry.lastDrilledAt,
      updatedAt: entry.updatedAt,
    }));
}

export interface LibraryEntryView {
  entry: Entry;
  question: { id: string; text: string; category: QuestionCategory; upgrade: AnswerUpgrade | null; tip: string | null };
  /** Every fact the answer cites, by id, with whether it is still verified. Deleted facts are absent. */
  citedFacts: Map<string, { text: string; verified: boolean }>;
  /** Facts that can be cited now, for the editor. */
  verifiedFacts: { id: string; type: string; text: string }[];
  gaps: number;
  /** The same question's answer under the other methodology, if there is one. */
  sibling: { id: string; methodology: Methodology; status: LibraryStatus } | null;
}

export function getLibraryEntry(db: AppDatabase, entryId: string): LibraryEntryView | null {
  const row = db
    .select({
      entry: answerLibrary,
      question: { id: questions.id, text: questions.text, category: questions.category, upgrade: questions.upgrade, tip: questions.tip },
    })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .where(eq(answerLibrary.id, entryId))
    .get();
  if (!row) return null;
  const citedIds = [...new Set(row.entry.answer.flatMap((s) => s.factIds))];
  const cited = citedIds.length
    ? db.select({ id: facts.id, text: facts.text, verified: facts.verified }).from(facts).where(inArray(facts.id, citedIds)).all()
    : [];
  const sibling = db
    .select({ id: answerLibrary.id, methodology: answerLibrary.methodology, status: answerLibrary.status })
    .from(answerLibrary)
    .where(and(eq(answerLibrary.questionId, row.question.id), eq(answerLibrary.methodology, row.entry.methodology === "classic" ? "demo" : "classic")))
    .get();
  const citedFacts = new Map(cited.map((f) => [f.id, { text: f.text, verified: f.verified }]));
  return {
    ...row,
    citedFacts,
    verifiedFacts: verifiedFactList(db),
    gaps: countGaps(row.entry.answer, citedFacts),
    sibling: sibling ?? null,
  };
}

/** Sentences that block verifying: a gap note, or a cited fact that is gone or no longer verified. */
function countGaps(answer: readonly CitedSentence[], cited: ReadonlyMap<string, { verified: boolean }>): number {
  return answer.filter((s) => s.gap || s.factIds.some((id) => !cited.get(id)?.verified)).length;
}

/** A best answer with what it cites, to show and act on in place (under a question in a table). */
export interface LibraryEntryDetail {
  entry: Entry;
  citedFacts: Map<string, { text: string; verified: boolean }>;
  gaps: number;
}

/** Several best answers at once, by id, with one query for all the facts they cite. */
export function getLibraryEntryDetails(db: AppDatabase, entryIds: readonly string[]): Map<string, LibraryEntryDetail> {
  const ids = [...new Set(entryIds)];
  if (!ids.length) return new Map();
  const entries = db.select().from(answerLibrary).where(inArray(answerLibrary.id, ids)).all();
  const citedIds = [...new Set(entries.flatMap((e) => e.answer.flatMap((s) => s.factIds)))];
  const cited = citedIds.length
    ? db.select({ id: facts.id, text: facts.text, verified: facts.verified }).from(facts).where(inArray(facts.id, citedIds)).all()
    : [];
  const all = new Map(cited.map((f) => [f.id, { text: f.text, verified: f.verified }]));
  return new Map(
    entries.map((entry) => {
      const own = new Map(
        entry.answer.flatMap((s) => s.factIds).flatMap((id) => {
          const fact = all.get(id);
          return fact ? [[id, fact] as const] : [];
        }),
      );
      return [entry.id, { entry, citedFacts: own, gaps: countGaps(entry.answer, own) }];
    }),
  );
}

/** Facts that can be cited now, for the answer editor. */
export function listVerifiedFacts(db: DbExecutor): { id: string; type: string; text: string }[] {
  return verifiedFactList(db);
}

/** The library slot an attempt would be saved into, for the save button's label. */
/** The best answer a question has for one methodology, if any. */
export function slotFor(db: DbExecutor, questionId: string, methodology: Methodology): { id: string; status: LibraryStatus } | null {
  const slot = findSlot(db, questionId, methodology);
  return slot ? { id: slot.id, status: slot.status } : null;
}

export function slotForAttempt(db: AppDatabase, attemptId: string): { id: string; status: LibraryStatus; fromThisAttempt: boolean } | null {
  const attempt = db.select({ questionId: attempts.questionId, methodology: attempts.methodology }).from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt) return null;
  const slot = findSlot(db, attempt.questionId, attempt.methodology ?? DEFAULT_METHODOLOGY);
  return slot ? { id: slot.id, status: slot.status, fromThisAttempt: slot.promotedFromAttemptId === attemptId } : null;
}

// ── Flashcard drill ─────────────────────────────────────────────────────────

export const DRILL_RATINGS = ["again", "hard", "good", "easy"] as const;
export type DrillRating = (typeof DRILL_RATINGS)[number];

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * Next drill date for a library answer, a light SM-2. "Again" brings the card
 * back in ten minutes; the others push it out by a growing interval.
 */
export function nextDrill(
  prev: { drillEase: number; drillDueAt: Date | null; lastDrilledAt: Date | null; drillCount: number },
  rating: DrillRating,
  now: Date,
): { drillEase: number; drillDueAt: Date; lastDrilledAt: Date; drillCount: number } {
  const delta = { again: -0.2, hard: -0.15, good: 0, easy: 0.15 }[rating];
  const drillEase = Math.min(3, Math.max(1.3, prev.drillEase + delta));
  const prevInterval =
    prev.drillDueAt && prev.lastDrilledAt ? Math.max(DAY_MS, prev.drillDueAt.getTime() - prev.lastDrilledAt.getTime()) : 0;
  let intervalMs: number;
  if (rating === "again") intervalMs = 10 * MINUTE_MS;
  else if (prevInterval === 0) intervalMs = { hard: 1, good: 2, easy: 4 }[rating] * DAY_MS;
  else intervalMs = prevInterval * { hard: 1.2, good: drillEase, easy: drillEase * 1.3 }[rating];
  return {
    drillEase,
    drillDueAt: new Date(now.getTime() + Math.min(intervalMs, 180 * DAY_MS)),
    lastDrilledAt: now,
    drillCount: prev.drillCount + 1,
  };
}

export const drillOptionsSchema = z.object({
  methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
  /** Only answers to questions targeted for this role. */
  roleId: z.string().uuid().optional(),
  /** Include drafts as well as verified answers. */
  includeDrafts: z.boolean().default(false),
});

export type DrillCard = { kind: "card"; entryId: string; due: number } | { kind: "done"; nextDueAt: Date | null; total: number };

/**
 * The next card to drill: due cards first (never-drilled ones count as due),
 * most overdue first, and within a targeted role the most relevant first.
 */
export function nextDrillCard(db: AppDatabase, options: z.input<typeof drillOptionsSchema>, now = new Date()): DrillCard {
  const o = drillOptionsSchema.parse(options);
  const scope = and(
    eq(answerLibrary.methodology, o.methodology),
    o.includeDrafts ? undefined : eq(answerLibrary.status, "verified"),
    o.roleId
      ? inArray(
          answerLibrary.questionId,
          db.select({ id: roleQuestionTargets.questionId }).from(roleQuestionTargets).where(eq(roleQuestionTargets.roleId, o.roleId)),
        )
      : undefined,
  );
  const all = db
    .select({ id: answerLibrary.id, questionId: answerLibrary.questionId, drillDueAt: answerLibrary.drillDueAt })
    .from(answerLibrary)
    .where(scope)
    .all();
  const due = db
    .select({ id: answerLibrary.id, questionId: answerLibrary.questionId, drillDueAt: answerLibrary.drillDueAt })
    .from(answerLibrary)
    .where(and(scope, or(isNull(answerLibrary.drillDueAt), lte(answerLibrary.drillDueAt, now))))
    .all();
  if (due.length === 0) {
    const next = all.map((a) => a.drillDueAt).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime())[0];
    return { kind: "done", nextDueAt: next ?? null, total: all.length };
  }
  const relevance = o.roleId
    ? new Map(
        db
          .select({ questionId: roleQuestionTargets.questionId, relevance: roleQuestionTargets.relevance })
          .from(roleQuestionTargets)
          .where(eq(roleQuestionTargets.roleId, o.roleId))
          .all()
          .map((t) => [t.questionId, t.relevance]),
      )
    : null;
  due.sort(
    (a, b) =>
      (relevance ? (relevance.get(b.questionId) ?? 0) - (relevance.get(a.questionId) ?? 0) : 0) ||
      (a.drillDueAt?.getTime() ?? 0) - (b.drillDueAt?.getTime() ?? 0),
  );
  const first = due[0];
  return first ? { kind: "card", entryId: first.id, due: due.length } : { kind: "done", nextDueAt: null, total: all.length };
}

export function rateDrill(db: AppDatabase, entryId: string, rating: DrillRating, now = new Date()): void {
  const entry = db.select().from(answerLibrary).where(eq(answerLibrary.id, entryId)).get();
  if (!entry) throw new LibraryError("ENTRY_NOT_FOUND");
  db.update(answerLibrary).set(nextDrill(entry, rating, now)).where(eq(answerLibrary.id, entryId)).run();
}

// ── Seeding from a document of model answers ────────────────────────────────

export const answersDocumentSchema = z.object({
  title: z.string().trim().min(1, "Give the document a title").max(200),
  text: z.string().trim().min(50, "The document is empty or too short").max(MAX_IMPORT_BYTES),
  fileName: z.string().trim().max(255).nullable(),
});

const MIME_BY_EXT: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf",
};
const FORMAT_BY_EXT: Record<string, "text" | "markdown" | "docx" | "pdf"> = { ".txt": "text", ".md": "markdown", ".markdown": "markdown", ".docx": "docx", ".pdf": "pdf" };
const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

/** Stores a document of model answers encrypted. Nothing is sent anywhere until the user asks. */
export async function storeAnswersDocument(ctx: UnlockedContext, input: z.input<typeof answersDocumentSchema>, original?: Buffer): Promise<string> {
  const data = answersDocumentSchema.parse(input);
  const stored = await ctx.files.put(original ?? Buffer.from(data.text, "utf8"));
  const { db } = ctx.database;
  try {
    return db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: data.fileName ?? `${data.title}.txt`,
          mimeType: MIME_BY_EXT[extOf(data.fileName ?? ".txt")] ?? "application/octet-stream",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      return tx
        .insert(sourceDocuments)
        .values({
          kind: "answers",
          format: data.fileName ? (FORMAT_BY_EXT[extOf(data.fileName)] ?? "text") : "pasted",
          title: data.title,
          fileId: stored.id,
          parsedText: data.text,
          status: "pending",
          consentConfirmed: true,
        })
        .returning({ id: sourceDocuments.id })
        .get().id;
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}

export const playbookDocumentSchema = z.object({
  title: z.string().trim().max(200),
  fileName: z.string().trim().min(1).max(255),
});

/** Bank questions by normalized wording, pointing at the canonical question. */
function bankByWording(db: DbExecutor): Map<string, string> {
  const rows = db
    .select({ id: questions.id, text: questions.text, canonicalId: questions.canonicalId })
    .from(questions)
    .where(eq(questions.mockFollowUp, false))
    .orderBy(asc(questions.createdAt))
    .all();
  const map = new Map<string, string>();
  for (const r of rows) {
    const key = normalizeQuestion(r.text);
    if (!map.has(key) || !r.canonicalId) map.set(key, r.canonicalId ?? r.id);
  }
  return map;
}

/**
 * Stores an interview playbook saved as HTML, encrypted, and reads its
 * questions and answers on this computer straight away. Nothing is sent to
 * Claude. The answers wait on the review screen like any other import;
 * questions already in the bank with the same wording are matched, so
 * importing a newer copy does not add duplicates.
 */
export async function storePlaybookDocument(ctx: UnlockedContext, input: z.input<typeof playbookDocumentSchema>, html: Buffer): Promise<string> {
  const data = playbookDocumentSchema.parse(input);
  const playbook = parsePlaybookHtml(html.toString("utf8"));
  const { db } = ctx.database;
  const bank = bankByWording(db);
  const items: StoredAnswerImport["items"] = playbook.questions.map((q) => ({
    question: q.question,
    matchedQuestionId: bank.get(normalizeQuestion(q.question)) ?? null,
    category: q.category,
    answer: q.classic,
    demoAnswer: q.demo,
    theme: q.theme,
    askedIn: q.askedIn,
    tip: q.tips.length ? q.tips.join("\n") : null,
  }));
  const title = data.title || playbook.title || data.fileName.replace(/\.[^.]+$/, "") || "Interview playbook";
  const readable = playbook.questions
    .map((q) => [`## ${q.question}`, q.classic.map((s) => s.text).join(" "), q.demo ? q.demo.map((s) => s.text).join(" ") : ""].filter(Boolean).join("\n\n"))
    .join("\n\n")
    .slice(0, MAX_IMPORT_BYTES);
  const stored = await ctx.files.put(html);
  try {
    return db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({ id: stored.id, originalName: data.fileName, mimeType: "text/html", sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
        .run();
      return tx
        .insert(sourceDocuments)
        .values({
          kind: "answers",
          format: "html",
          title: title.slice(0, 200),
          fileId: stored.id,
          parsedText: readable,
          status: "parsed",
          consentConfirmed: true,
          answerImport: {
            methodology: "classic",
            reader: "playbook",
            items,
            extras: { proof: playbook.proof, lessons: playbook.lessons, upgrades: playbook.upgrades },
          },
        })
        .returning({ id: sourceDocuments.id })
        .get().id;
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}

export type AnswerImportOutcome = { ok: true; answers: number } | { ok: false; code: string };

/** Sends the document, the verified facts and the bank's questions to Claude, and holds the answers for review. */
export async function runAnswerImport(ctx: UnlockedContext, client: ClaudeClient, docId: string, methodology: Methodology): Promise<AnswerImportOutcome> {
  const { db } = ctx.database;
  const doc = db.select().from(sourceDocuments).where(and(eq(sourceDocuments.id, docId), eq(sourceDocuments.kind, "answers"))).get();
  if (!doc) return { ok: false, code: "IMPORT_NOT_FOUND" };
  if (doc.status === "reviewed") return { ok: false, code: "ALREADY_REVIEWED" };
  if (!doc.parsedText) return { ok: false, code: "NO_TEXT" };
  try {
    const items = await extractAnswers(client, doc.parsedText, methodology, verifiedFactList(db), bankRefs(db));
    db.update(sourceDocuments)
      .set({ answerImport: { methodology, items }, status: "parsed", errorCode: null })
      .where(eq(sourceDocuments.id, docId))
      .run();
    return { ok: true, answers: items.length };
  } catch (err) {
    const code = err instanceof AiError ? err.code : "UNEXPECTED";
    db.update(sourceDocuments).set({ status: "failed", errorCode: code }).where(eq(sourceDocuments.id, docId)).run();
    return { ok: false, code };
  }
}

export function listAnswerDocuments(db: AppDatabase) {
  return db
    .select({ id: sourceDocuments.id, title: sourceDocuments.title, status: sourceDocuments.status, errorCode: sourceDocuments.errorCode, createdAt: sourceDocuments.createdAt })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.kind, "answers"))
    .orderBy(desc(sourceDocuments.createdAt))
    .all();
}

export interface AnswerImportReview {
  doc: { id: string; title: string; status: string; errorCode: string | null };
  methodology: Methodology | null;
  items: {
    index: number;
    question: string;
    category: QuestionCategory;
    matchedQuestion: { id: string; text: string } | null;
    /**
     * With no same-wording match: bank questions worded much like this one,
     * best first. The user picks one to file the answer under, or keeps it new.
     */
    similarQuestions: DuplicateMatch[];
    /** What already sits in the library slot this would go into. */
    existing: LibraryStatus | null;
    answer: CitedSentence[];
    gaps: number;
    /** Playbook imports: the Demo answer and what already sits in that slot. */
    demoAnswer: CitedSentence[] | null;
    existingDemo: LibraryStatus | null;
    theme: string | null;
    askedIn: string[];
    tip: string | null;
  }[];
  citedFacts: Map<string, string>;
  /** "playbook" when the answers were read from a playbook page on this computer. */
  reader: "playbook" | "claude" | null;
  /** Playbook imports: the other panels, each marked when it is already in the app. */
  extras: {
    /** match: the profile fact this proof point repeats ("same", skipped) or resembles ("similar", flagged on Profile). */
    proof: { label: string; text: string; match: { level: "same" | "similar"; text: string; verified: boolean; score: number } | null }[];
    lessons: { title: string; text: string; match: LessonMatch | null }[];
    /** existingUpgrade: what the question already holds, which attaching this replaces. */
    upgrades: { question: string; askedIn: string[]; whatHappened: string; stronger: string; attachesTo: string | null; existingUpgrade: string | null }[];
  } | null;
}

/** A proof point as the fact it becomes. */
function proofFact(p: { label: string; text: string; isNew?: boolean }): ImportFactCandidate {
  const text = p.label ? `${p.label}: ${p.text}` : p.text;
  return {
    type: /\d/.test(text) ? "metric" : "achievement",
    text: text.slice(0, 1000),
    proofLabel: (p.label || "Proof point").slice(0, 60),
    proofNew: p.isNew === true,
  };
}

/** Canonical bank questions, for attaching answer upgrades and suggesting similar questions. */
function bankForUpgrades(db: DbExecutor): { id: string; text: string; upgrade: AnswerUpgrade | null }[] {
  return db
    .select({ id: questions.id, text: questions.text, upgrade: questions.upgrade })
    .from(questions)
    .where(and(isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .orderBy(asc(questions.createdAt))
    .all();
}

export function getAnswerImport(db: AppDatabase, docId: string): AnswerImportReview | null {
  const doc = db.select().from(sourceDocuments).where(and(eq(sourceDocuments.id, docId), eq(sourceDocuments.kind, "answers"))).get();
  if (!doc) return null;
  const pending = doc.answerImport;
  const matchedIds = [...new Set((pending?.items ?? []).map((i) => i.matchedQuestionId).filter((id): id is string => Boolean(id)))];
  const matched = new Map(
    (matchedIds.length ? db.select({ id: questions.id, text: questions.text }).from(questions).where(inArray(questions.id, matchedIds)).all() : []).map((q) => [q.id, q]),
  );
  const factIds = [...new Set((pending?.items ?? []).flatMap((i) => [...i.answer, ...(i.demoAnswer ?? [])].flatMap((s) => s.factIds)))];
  const cited = factIds.length ? db.select({ id: facts.id, text: facts.text }).from(facts).where(inArray(facts.id, factIds)).all() : [];
  const bank = pending?.items.some((i) => !i.matchedQuestionId) ? bankForUpgrades(db) : [];
  return {
    doc: { id: doc.id, title: doc.title, status: doc.status, errorCode: doc.errorCode },
    methodology: pending?.methodology ?? null,
    items: (pending?.items ?? []).map((item, index) => {
      const q = item.matchedQuestionId ? (matched.get(item.matchedQuestionId) ?? null) : null;
      return {
        index,
        question: item.question,
        category: item.category,
        matchedQuestion: q,
        similarQuestions: q ? [] : findSimilar(item.question, bank, { limit: 3 }),
        existing: q && pending ? (findSlot(db, q.id, pending.methodology)?.status ?? null) : null,
        answer: item.answer,
        gaps: item.answer.filter((s) => s.gap).length,
        demoAnswer: item.demoAnswer ?? null,
        existingDemo: q && item.demoAnswer?.length ? (findSlot(db, q.id, "demo")?.status ?? null) : null,
        theme: item.theme ?? null,
        askedIn: item.askedIn ?? [],
        tip: item.tip ?? null,
      };
    }),
    citedFacts: new Map(cited.map((f) => [f.id, f.text])),
    reader: pending ? (pending.reader ?? "claude") : null,
    extras: pending?.extras ? reviewExtras(db, pending.extras, pending.items.map((i) => i.question)) : null,
  };
}

function reviewExtras(db: DbExecutor, extras: NonNullable<StoredAnswerImport["extras"]>, importing: readonly string[]): NonNullable<AnswerImportReview["extras"]> {
  const matcher = profileMatcher(db);
  // Upgrades attach to a question from this playbook or already in the bank.
  const bank = bankForUpgrades(db);
  const candidates = [...importing, ...bank.map((q) => q.text)];
  const existingLessons = listLessons(db);
  return {
    proof: extras.proof.map((p) => {
      const m = matcher.match(proofFact(p));
      return { ...p, match: m ? { level: m.level, text: m.existing.text, verified: m.existing.verified ?? false, score: m.score } : null };
    }),
    lessons: extras.lessons.map((l) => ({ ...l, match: matchLesson(existingLessons, l) })),
    upgrades: extras.upgrades.map((u) => {
      const i = matchUpgradeQuestion(u.question, candidates);
      const target = i >= 0 ? (candidates[i] ?? null) : null;
      // A question from this playbook that is not in the bank yet has no upgrade to replace.
      const inBank = target ? bank.find((q) => normalizeQuestion(q.text) === normalizeQuestion(target)) : undefined;
      return { ...u, attachesTo: target, existingUpgrade: inBank?.upgrade?.stronger ?? null };
    }),
  };
}

/**
 * Which playbook extras to add. true takes all (lessons: all that do not
 * repeat one you have); a list picks item by item, by position on the review
 * screen. Lessons take a choice each: add, skip, or replace the one it resembles.
 */
export const importExtrasSchema = z.object({
  proof: z.union([z.boolean(), z.array(z.number().int().min(0).max(500)).max(500)]).default(false),
  lessons: z.union([z.boolean(), z.array(z.enum(LESSON_CHOICES).optional()).max(500)]).default(false),
  upgrades: z.union([z.boolean(), z.array(z.number().int().min(0).max(500)).max(500)]).default(false),
});

const picked = <T>(items: readonly T[], choice: boolean | readonly number[]): T[] =>
  choice === true ? [...items] : choice === false ? [] : items.filter((_, i) => choice.includes(i));

export interface AnswerImportResult {
  saved: number;
  skipped: number;
  /** Playbook extras added: proof points as unverified facts, lessons, and upgrades attached to questions. */
  facts: number;
  lessons: number;
  upgrades: number;
}

export const importDecisionSchema = z.object({
  index: z.number().int().min(0),
  include: z.boolean(),
  /** Keep the matched bank question, file under a similar one the user picked, or add the imported wording as a new question. */
  target: z.enum(["matched", "similar", "new"]),
  /** With target "similar": the bank question picked from the suggestions. */
  similarId: z.string().trim().max(64).nullable().optional(),
  category: z.enum(QUESTION_CATEGORIES),
  /** Overwrite a verified answer already in the slot. */
  replace: z.boolean(),
});
export type ImportDecision = z.infer<typeof importDecisionSchema>;

/**
 * Saves the chosen answers into the library as drafts, after enforcing the
 * citation rule against the facts verified now. Slots holding a verified
 * answer are skipped unless the user ticked replace.
 */
export function saveAnswerImport(
  db: AppDatabase,
  docId: string,
  decisions: readonly ImportDecision[],
  extrasChoice: z.input<typeof importExtrasSchema> = {},
): AnswerImportResult {
  const doc = db.select().from(sourceDocuments).where(and(eq(sourceDocuments.id, docId), eq(sourceDocuments.kind, "answers"))).get();
  if (!doc) throw new LibraryError("IMPORT_NOT_FOUND");
  const pending = doc.answerImport;
  if (!pending || doc.status !== "parsed") throw new LibraryError("IMPORT_NOT_READY");
  const valid = z.array(importDecisionSchema).parse(decisions);
  const choice = importExtrasSchema.parse(extrasChoice);
  return db.transaction((tx) => {
    let saved = 0;
    let skipped = 0;
    for (const d of valid) {
      const item = pending.items[d.index];
      if (!item || !d.include) continue;
      let questionId = d.target === "matched" ? item.matchedQuestionId : d.target === "similar" ? (d.similarId ?? null) : null;
      if (questionId && !tx.select({ id: questions.id }).from(questions).where(eq(questions.id, questionId)).get()) questionId = null;
      const playbookTags = item.theme !== undefined || item.askedIn !== undefined || item.tip !== undefined;
      if (!questionId) {
        questionId = tx
          .insert(questions)
          .values({ text: item.question, category: d.category, isSynthetic: true, theme: item.theme ?? null, askedIn: item.askedIn ?? [], tip: item.tip ?? null })
          .returning({ id: questions.id })
          .get().id;
      } else if (playbookTags) {
        // A newer copy of the playbook owns its theme and tips; rounds add up.
        const current = tx.select({ askedIn: questions.askedIn }).from(questions).where(eq(questions.id, questionId)).get();
        tx.update(questions)
          .set({
            theme: item.theme ?? null,
            tip: item.tip ?? null,
            askedIn: [...new Set([...(current?.askedIn ?? []), ...(item.askedIn ?? [])])],
          })
          .where(eq(questions.id, questionId))
          .run();
      }
      const slots: [Methodology, CitedSentence[] | null | undefined][] = [
        [pending.methodology, item.answer],
        ["demo", pending.reader === "playbook" ? item.demoAnswer : null],
      ];
      for (const [i, [methodology, answer]] of slots.entries()) {
        if (!answer?.length) {
          if (i === 0) skipped += 1;
          continue;
        }
        try {
          writeSlot(tx, { questionId, methodology }, answer, { origin: "imported", sourceDocId: docId }, d.replace);
          saved += 1;
        } catch (err) {
          if (err instanceof LibraryError && (err.code === "VERIFIED_EXISTS" || err.code === "EMPTY_ANSWER")) skipped += 1;
          else throw err;
        }
      }
    }
    const extras = pending.extras;
    let factCount = 0;
    let lessonCount = 0;
    let upgradeCount = 0;
    if (extras && choice.proof !== false) {
      // Word-for-word repeats are skipped; similar ones are added flagged, for a decision on Profile.
      factCount = addImportedFacts(tx, docId, picked(extras.proof, choice.proof).map(proofFact)).added;
    }
    if (extras && choice.lessons !== false) {
      lessonCount = importLessons(tx, extras.lessons, docId, choice.lessons === true ? undefined : choice.lessons);
    }
    if (extras && choice.upgrades !== false) {
      const bank = bankForUpgrades(tx);
      for (const u of picked(extras.upgrades, choice.upgrades)) {
        const i = matchUpgradeQuestion(u.question, bank.map((q) => q.text));
        const upgrade = { whatHappened: u.whatHappened, stronger: u.stronger, askedIn: u.askedIn };
        if (i >= 0) {
          tx.update(questions).set({ upgrade }).where(eq(questions.id, (bank[i] as { id: string }).id)).run();
        } else {
          // No question in the bank asks this yet: add it, so the upgrade has somewhere to live.
          const text = /[?.!]$/.test(u.question) ? u.question : `${u.question}?`;
          const created = tx
            .insert(questions)
            .values({ text, category: guessCategory(text, "Answer upgrades"), isSynthetic: true, theme: "Answer upgrades", askedIn: u.askedIn, upgrade })
            .returning({ id: questions.id, text: questions.text, upgrade: questions.upgrade })
            .get();
          bank.push(created);
        }
        upgradeCount += 1;
      }
    }
    tx.update(sourceDocuments).set({ answerImport: null, status: "reviewed" }).where(eq(sourceDocuments.id, docId)).run();
    return { saved, skipped, facts: factCount, lessons: lessonCount, upgrades: upgradeCount };
  });
}

// ── Linking imported answers to verified facts ──────────────────────────────

export type LinkOutcome = { ok: true; answers: number; sentences: number } | { ok: false; code: string; answers: number; sentences: number };

/** Draft answers imported from one document that still have claims without a fact. */
export function linkableAnswers(db: AppDatabase, docId: string) {
  return db
    .select({ id: answerLibrary.id, answer: answerLibrary.answer, question: questions.text, methodology: answerLibrary.methodology })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .where(and(eq(answerLibrary.sourceDocId, docId), eq(answerLibrary.status, "draft")))
    .all()
    .filter((e) => e.answer.some((s) => s.gap && s.factIds.length === 0));
}

/**
 * Asks Claude which verified facts back each sentence of the draft answers
 * imported from a document, a few answers per request. Wording never changes;
 * the citation check runs on every save. Answers stay drafts.
 */
export async function linkImportedAnswers(ctx: UnlockedContext, client: ClaudeClient, docId: string): Promise<LinkOutcome> {
  const { db } = ctx.database;
  const factsNow = verifiedFactList(db);
  if (!factsNow.length) return { ok: false, code: "NO_VERIFIED_FACTS", answers: 0, sentences: 0 };
  const entries = linkableAnswers(db, docId);
  let answers = 0;
  let sentences = 0;
  for (let i = 0; i < entries.length; i += LINK_BATCH) {
    const batch = entries.slice(i, i + LINK_BATCH);
    const requests: LinkRequest[] = batch.map((e, j) => ({ key: `A${j + 1}`, question: e.question, sentences: e.answer.map((x) => x.text) }));
    let links: Awaited<ReturnType<typeof linkFacts>>;
    try {
      links = await linkFacts(client, requests, factsNow);
    } catch (err) {
      return { ok: false, code: err instanceof AiError ? err.code : "UNEXPECTED", answers, sentences };
    }
    db.transaction((tx) => {
      const verified = verifiedFactIds(tx);
      batch.forEach((e, j) => {
        // Re-read: the user may have edited the answer while Claude was working.
        const current = tx.select().from(answerLibrary).where(eq(answerLibrary.id, e.id)).get();
        if (!current || current.status !== "draft") return;
        const applied = applyLinks(current.answer, links.get(`A${j + 1}`));
        if (!applied.linked) return;
        const checked = enforceStoredAnswer(applied.sentences, verified, current.methodology);
        tx.update(answerLibrary).set({ answer: checked.sentences }).where(eq(answerLibrary.id, e.id)).run();
        answers += 1;
        sentences += applied.linked;
      });
    });
  }
  return { ok: true, answers, sentences };
}
