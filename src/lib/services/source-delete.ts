import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  aiAnswers,
  answerLibrary,
  attempts,
  encryptedFiles,
  facts,
  interviewRounds,
  lessons,
  practiceSessions,
  questions,
  questionSources,
  roles,
  sourceDocuments,
} from "../db/schema";

/*
 * Taking an import back out: unlinking it from its job and interview, moving
 * it to another, or deleting it. Deleting can take the import alone (what came
 * from it stays, it just no longer points at the import) or the import with
 * everything that came only from it. Neither ever touches an interview's
 * debrief or thank-you notes, your practice answers, or a question you have
 * practiced, answered or that came from somewhere else too.
 */

export type SourceLinkErrorCode =
  | "NOT_FOUND"
  | "JOB_NOT_FOUND"
  | "INTERVIEW_NOT_IN_JOB";

const MESSAGES: Record<SourceLinkErrorCode, string> = {
  NOT_FOUND: "That source no longer exists.",
  JOB_NOT_FOUND: "That job no longer exists.",
  INTERVIEW_NOT_IN_JOB: "That interview is not one of the job's interviews.",
};

export class SourceLinkError extends Error {
  readonly code: SourceLinkErrorCode;
  constructor(code: SourceLinkErrorCode) {
    super(MESSAGES[code]);
    this.name = "SourceLinkError";
    this.code = code;
  }
}

export const DELETE_SCOPES = ["import", "everything"] as const;
export type DeleteScope = (typeof DELETE_SCOPES)[number];

/** What deleting with "everything" would remove, and what it keeps. */
export interface DeletePreview {
  /** Questions that came only from this import and were never practiced or answered elsewhere. */
  questions: number;
  /** Questions from this import that stay, because they were practiced, answered or also came from somewhere else. */
  keptQuestions: number;
  /** Your answers as given in the interview, read from the transcript. */
  interviewAnswers: number;
  /** Answers in your library seeded from this document. */
  libraryAnswers: number;
  lessons: number;
  /** Profile facts read from it that you have not verified. Verified facts stay. */
  unverifiedFacts: number;
  /** Jobs that use it as their job description or CV; they just lose the link. */
  jobsUsingIt: number;
}

function docRow(db: DbExecutor, docId: string) {
  const doc = db
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, docId))
    .get();
  if (!doc) throw new SourceLinkError("NOT_FOUND");
  return doc;
}

/** The sessions review made for this import, holding its interview answers. */
function importSessionIds(db: DbExecutor, docId: string): string[] {
  return db
    .select({ id: practiceSessions.id })
    .from(practiceSessions)
    .where(
      and(
        eq(practiceSessions.mode, "import"),
        sql`json_extract(${practiceSessions.filters}, '$.sourceDocId') = ${docId}`,
      ),
    )
    .all()
    .map((s) => s.id);
}

interface Plan {
  sessionIds: string[];
  answerIds: string[];
  removable: string[];
  kept: string[];
}

function plan(db: DbExecutor, docId: string): Plan {
  const sessionIds = importSessionIds(db, docId);
  const answerIds = sessionIds.length
    ? db
        .select({ id: attempts.id })
        .from(attempts)
        .where(inArray(attempts.sessionId, sessionIds))
        .all()
        .map((a) => a.id)
    : [];
  const fromHere = [
    ...new Set(
      db
        .select({ id: questionSources.questionId })
        .from(questionSources)
        .where(eq(questionSources.sourceDocId, docId))
        .all()
        .map((r) => r.id),
    ),
  ];
  const removable: string[] = [];
  const kept: string[] = [];
  for (const questionId of fromHere) {
    const otherSource = db
      .select({ id: questionSources.id })
      .from(questionSources)
      .where(
        and(
          eq(questionSources.questionId, questionId),
          or(
            isNull(questionSources.sourceDocId),
            ne(questionSources.sourceDocId, docId),
          ),
        ),
      )
      .get();
    const otherAttempt = db
      .select({ id: attempts.id, sessionId: attempts.sessionId })
      .from(attempts)
      .where(eq(attempts.questionId, questionId))
      .all()
      .some((a) => !a.sessionId || !sessionIds.includes(a.sessionId));
    const otherLibrary = db
      .select({ id: answerLibrary.id })
      .from(answerLibrary)
      .where(
        and(
          eq(answerLibrary.questionId, questionId),
          or(
            isNull(answerLibrary.sourceDocId),
            ne(answerLibrary.sourceDocId, docId),
          ),
        ),
      )
      .get();
    const aiAnswer = db
      .select({ id: aiAnswers.id })
      .from(aiAnswers)
      .where(eq(aiAnswers.questionId, questionId))
      .get();
    (otherSource || otherAttempt || otherLibrary || aiAnswer
      ? kept
      : removable
    ).push(questionId);
  }
  return { sessionIds, answerIds, removable, kept };
}

export function deletePreview(db: AppDatabase, docId: string): DeletePreview {
  docRow(db, docId);
  const p = plan(db, docId);
  const n = (rows: unknown[]) => rows.length;
  return {
    questions: p.removable.length,
    keptQuestions: p.kept.length,
    interviewAnswers: p.answerIds.length,
    libraryAnswers: n(
      db
        .select({ id: answerLibrary.id })
        .from(answerLibrary)
        .where(eq(answerLibrary.sourceDocId, docId))
        .all(),
    ),
    lessons: n(
      db
        .select({ id: lessons.id })
        .from(lessons)
        .where(eq(lessons.sourceDocId, docId))
        .all(),
    ),
    unverifiedFacts: n(
      db
        .select({ id: facts.id })
        .from(facts)
        .where(and(eq(facts.sourceDocId, docId), eq(facts.verified, false)))
        .all(),
    ),
    jobsUsingIt: n(
      db
        .select({ id: roles.id })
        .from(roles)
        .where(
          or(eq(roles.jobDescriptionDocId, docId), eq(roles.cvDocId, docId)),
        )
        .all(),
    ),
  };
}

/**
 * Deletes an import and its encrypted file. With "everything" it also removes
 * the questions that came only from it, your answers as read from it, the
 * library answers and lessons seeded from it and its unverified facts.
 * Returns where the source was linked, for the page to go back to.
 */
export async function deleteSource(
  ctx: UnlockedContext,
  docId: string,
  scope: DeleteScope,
): Promise<{ roleId: string | null; roundId: string | null }> {
  const { db } = ctx.database;
  const doc = docRow(db, docId);
  db.transaction((tx) => {
    if (scope === "everything") {
      const p = plan(tx, docId);
      if (p.answerIds.length)
        tx.delete(attempts).where(inArray(attempts.id, p.answerIds)).run();
      if (p.sessionIds.length)
        tx.delete(practiceSessions)
          .where(inArray(practiceSessions.id, p.sessionIds))
          .run();
      // Questions cascade to their sources, stats and job tags.
      if (p.removable.length)
        tx.delete(questions).where(inArray(questions.id, p.removable)).run();
      tx.delete(questionSources)
        .where(eq(questionSources.sourceDocId, docId))
        .run();
      tx.delete(answerLibrary)
        .where(eq(answerLibrary.sourceDocId, docId))
        .run();
      tx.delete(lessons).where(eq(lessons.sourceDocId, docId)).run();
      tx.delete(facts)
        .where(and(eq(facts.sourceDocId, docId), eq(facts.verified, false)))
        .run();
    }
    tx.delete(sourceDocuments).where(eq(sourceDocuments.id, docId)).run();
    if (doc.fileId)
      tx.delete(encryptedFiles).where(eq(encryptedFiles.id, doc.fileId)).run();
  });
  // The row is gone either way; a file left on disk is unreadable without its row.
  if (doc.fileId) await ctx.files.remove(doc.fileId).catch(() => undefined);
  return { roleId: doc.roleId, roundId: doc.roundId };
}

/**
 * Ties an import to another job and interview, or to none (target null).
 * Questions from it move with it; their interviewer is kept only while the
 * company stays the same. The interview's debrief and notes are not moved.
 */
export function relinkSource(
  db: AppDatabase,
  docId: string,
  target: { roleId: string; roundId: string | null } | null,
): void {
  db.transaction((tx) => {
    const doc = docRow(tx, docId);
    let roleId: string | null = null;
    let roundId: string | null = null;
    let companyId: string | null = null;
    if (target) {
      const role = tx
        .select({ id: roles.id, companyId: roles.companyId })
        .from(roles)
        .where(eq(roles.id, target.roleId))
        .get();
      if (!role) throw new SourceLinkError("JOB_NOT_FOUND");
      if (target.roundId) {
        const round = tx
          .select({ id: interviewRounds.id })
          .from(interviewRounds)
          .where(
            and(
              eq(interviewRounds.id, target.roundId),
              eq(interviewRounds.roleId, role.id),
            ),
          )
          .get();
        if (!round) throw new SourceLinkError("INTERVIEW_NOT_IN_JOB");
      }
      roleId = role.id;
      roundId = target.roundId;
      companyId = role.companyId;
    }
    tx.update(sourceDocuments)
      .set({ roleId, roundId, companyId })
      .where(eq(sourceDocuments.id, docId))
      .run();
    const sameCompany = companyId !== null && companyId === doc.companyId;
    tx.update(questionSources)
      .set(
        sameCompany
          ? { roleId, roundId, companyId }
          : { roleId, roundId, companyId, interviewerId: null },
      )
      .where(eq(questionSources.sourceDocId, docId))
      .run();
    const sessions = importSessionIds(tx, docId);
    if (sessions.length)
      tx.update(practiceSessions)
        .set({ roleId })
        .where(inArray(practiceSessions.id, sessions))
        .run();
  });
}
