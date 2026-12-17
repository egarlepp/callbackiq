import { and, asc, eq, inArray, or } from "drizzle-orm";
import { writeSynopsis } from "../ai/debrief-synopsis";
import { parseOutline } from "../debrief/outline";
import { suggestPrepQuestions } from "../ai/prep-questions";
import { suggestAnswer } from "../ai/suggest-answer";
import type { ClaudeClient } from "../ai/client";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import {
  answerLibrary,
  attempts,
  interviewers,
  interviewRounds,
  practiceSessions,
  questions,
  questionSources,
  roundInterviewers,
  sourceDocuments,
  type LibraryStatus,
  type Methodology,
  type QuestionCategory,
} from "../db/schema";
import { JobError } from "./jobs";
import { jobBriefText } from "./job-prep";
import { saveSuggestedDraft } from "./library";
import { listFacts } from "./profile";
import { importSource } from "./sources";
import { inheritJobRegions } from "../jobs/job-regions";

/*
 * An interview round's transcript and what comes out of it: the questions
 * asked (and by whom), what the candidate answered, draft best answers, and
 * questions to prepare for next.
 *
 * The transcript goes through the existing import, extraction and review
 * steps, so nothing joins the bank without the user's review and nothing is
 * sent to Claude until they ask. Best answers cite verified facts only and are
 * saved as drafts; prep questions wait for the user to pick them.
 */

/** Best answers drafted per click, to keep one click's API use bounded. */
export const MAX_DRAFTS_PER_RUN = 10;

function roundRow(db: AppDatabase, roundId: string) {
  const round = db.select().from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) throw new JobError("ROUND_NOT_FOUND");
  return round;
}

function roundPeople(db: AppDatabase, roundId: string): { name: string; role: string | null }[] {
  return db
    .select({ name: interviewers.name, role: interviewers.interviewRole })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(eq(roundInterviewers.roundId, roundId))
    .orderBy(asc(interviewers.name))
    .all();
}

// ── Attaching a transcript ──────────────────────────────────────────────────

export interface RoundTranscriptInput {
  kind: "transcript" | "notes";
  title: string | null;
  text: string;
  fileName: string | null;
  consentConfirmed: boolean;
}

/**
 * Imports a transcript or notes for one round: filed under the round's job,
 * dated and with its interviewers as hints for extraction. Returns the source
 * id; extraction and review happen on the source's page as for any import.
 */
export async function attachRoundTranscript(ctx: UnlockedContext, roundId: string, input: RoundTranscriptInput, original?: Buffer): Promise<string> {
  const { db } = ctx.database;
  const round = roundRow(db, roundId);
  return importSource(
    ctx,
    {
      title: input.title?.trim() || input.fileName?.replace(/\.[^.]+$/, "") || `${round.name} ${input.kind === "notes" ? "notes" : "transcript"}`,
      kind: input.kind,
      text: input.text,
      fileName: input.fileName,
      roleId: round.roleId,
      roundId,
      interviewDate: round.date,
      interviewers: roundPeople(db, roundId).map((p) => p.name),
      consentConfirmed: input.consentConfirmed as true,
    },
    original,
  );
}

// ── What came out of a round ────────────────────────────────────────────────

export interface RecapQuestion {
  questionId: string;
  text: string;
  category: QuestionCategory;
  askedBy: string | null;
  askedByRole: string | null;
  /** What the candidate said, from the transcript. */
  answer: string | null;
  attemptId: string | null;
  sourceDocId: string | null;
  best: { id: string; status: LibraryStatus } | null;
  /** The asking this row came from, for linking questions asked together. */
  sourceId: string;
  /** The group of questions asked together this asking is in, if any. */
  askedTogetherId: string | null;
}

export interface RoundRecap {
  sources: { id: string; title: string; kind: string; status: string }[];
  questions: RecapQuestion[];
}

/** Sources, questions, answers and best answers for each round of one job. */
export function roundRecaps(db: AppDatabase, roundIds: readonly string[], methodology: Methodology = "classic"): Map<string, RoundRecap> {
  const out = new Map<string, RoundRecap>(roundIds.map((id) => [id, { sources: [], questions: [] }]));
  if (!roundIds.length) return out;
  const docs = db
    .select({ id: sourceDocuments.id, roundId: sourceDocuments.roundId, title: sourceDocuments.title, kind: sourceDocuments.kind, status: sourceDocuments.status })
    .from(sourceDocuments)
    .where(inArray(sourceDocuments.roundId, [...roundIds]))
    .orderBy(asc(sourceDocuments.createdAt))
    .all();
  const docRound = new Map(docs.map((d) => [d.id, d.roundId as string]));
  for (const d of docs) out.get(d.roundId as string)?.sources.push({ id: d.id, title: d.title, kind: d.kind, status: d.status });

  const asked = db
    .select({
      sourceId: questionSources.id,
      askedTogetherId: questionSources.askedTogetherId,
      askedOrder: questionSources.askedOrder,
      questionId: questions.id,
      text: questions.text,
      category: questions.category,
      sourceDocId: questionSources.sourceDocId,
      ownRoundId: questionSources.roundId,
      askedBy: interviewers.name,
      askedByRole: interviewers.interviewRole,
    })
    .from(questionSources)
    .innerJoin(questions, eq(questionSources.questionId, questions.id))
    .leftJoin(interviewers, eq(questionSources.interviewerId, interviewers.id))
    // From a transcript attached to the interview, or tagged to it by hand in the Question bank.
    .where(docRound.size ? or(inArray(questionSources.sourceDocId, [...docRound.keys()]), inArray(questionSources.roundId, [...roundIds])) : inArray(questionSources.roundId, [...roundIds]))
    .orderBy(asc(questionSources.createdAt))
    .all();
  // Transcripts in the order attached, each in the order its questions were asked; hand-tagged questions last.
  const docIndex = new Map(docs.map((d, i) => [d.id, i]));
  const place = (q: (typeof asked)[number]) => [q.sourceDocId ? (docIndex.get(q.sourceDocId) ?? docs.length) : docs.length + 1, q.askedOrder ?? Number.MAX_SAFE_INTEGER] as const;
  asked.sort((a, b) => place(a)[0] - place(b)[0] || place(a)[1] - place(b)[1]);

  // Answers from a transcript are attempts in its import session.
  const sessions = db.select({ id: practiceSessions.id, filters: practiceSessions.filters }).from(practiceSessions).where(eq(practiceSessions.mode, "import")).all();
  const sessionDoc = new Map(
    sessions.filter((s) => typeof s.filters.sourceDocId === "string" && docRound.has(s.filters.sourceDocId)).map((s) => [s.id, s.filters.sourceDocId as string]),
  );
  const answers = new Map<string, { id: string; transcript: string | null }>();
  if (sessionDoc.size) {
    for (const a of db
      .select({ id: attempts.id, questionId: attempts.questionId, sessionId: attempts.sessionId, transcript: attempts.transcript })
      .from(attempts)
      .where(inArray(attempts.sessionId, [...sessionDoc.keys()]))
      .all()) {
      answers.set(`${sessionDoc.get(a.sessionId as string)}:${a.questionId}`, { id: a.id, transcript: a.transcript });
    }
  }
  const qIds = [...new Set(asked.map((q) => q.questionId))];
  const best = new Map(
    qIds.length
      ? db
          .select({ id: answerLibrary.id, questionId: answerLibrary.questionId, status: answerLibrary.status })
          .from(answerLibrary)
          .where(and(inArray(answerLibrary.questionId, qIds), eq(answerLibrary.methodology, methodology)))
          .all()
          .map((b) => [b.questionId, { id: b.id, status: b.status }])
      : [],
  );

  for (const q of asked) {
    const roundId = q.ownRoundId ?? docRound.get(q.sourceDocId as string);
    const recap = roundId ? out.get(roundId) : undefined;
    if (!recap || recap.questions.some((x) => x.questionId === q.questionId)) continue;
    const answer = answers.get(`${q.sourceDocId}:${q.questionId}`);
    recap.questions.push({
      questionId: q.questionId,
      text: q.text,
      category: q.category,
      askedBy: q.askedBy,
      askedByRole: q.askedByRole,
      answer: answer?.transcript ?? null,
      attemptId: answer?.id ?? null,
      sourceDocId: q.sourceDocId,
      best: best.get(q.questionId) ?? null,
      sourceId: q.sourceId,
      askedTogetherId: q.askedTogetherId,
    });
  }
  return out;
}

// ── Claude steps, each on the user's click ──────────────────────────────────

export interface DraftOutcome {
  drafted: number;
  /** Questions still without a best answer after this run (over the per-run cap, or failed). */
  remaining: number;
  failed: number;
}

/**
 * Drafts a best answer for each question in the round that has none yet, from
 * what the candidate said and their verified facts only. Saved as drafts for
 * the user to check and verify in the Library.
 */
export async function draftRoundBestAnswers(
  db: AppDatabase,
  client: ClaudeClient,
  roundId: string,
  methodology: Methodology = "classic",
): Promise<DraftOutcome> {
  const round = roundRow(db, roundId);
  const recap = roundRecaps(db, [roundId], methodology).get(roundId);
  const todo = (recap?.questions ?? []).filter((q) => !q.best && q.answer?.trim());
  const facts = listFacts(db, { verified: true }).map((f) => ({ id: f.id, type: f.type, text: f.text }));
  const brief = jobBriefText(db, round.roleId);
  let drafted = 0;
  let failed = 0;
  for (const q of todo.slice(0, MAX_DRAFTS_PER_RUN)) {
    try {
      const s = await suggestAnswer(client, {
        methodology,
        category: q.category,
        question: q.text,
        answer: q.answer ?? "",
        fixes: [],
        facts,
        jobBrief: brief,
      });
      if (saveSuggestedDraft(db, { questionId: q.questionId, methodology }, s.sentences, { attemptId: q.attemptId, sourceDocId: q.sourceDocId })) drafted += 1;
    } catch {
      failed += 1;
    }
  }
  return { drafted, failed, remaining: todo.length - drafted };
}

/** Asks Claude which questions a later round is likely to ask, and keeps them on the round for the user to pick. */
export async function writeRoundPrepQuestions(db: AppDatabase, client: ClaudeClient, roundId: string, now: Date = new Date()): Promise<number> {
  const round = roundRow(db, roundId);
  const asked = roundRecaps(db, [roundId]).get(roundId)?.questions.map((q) => q.text) ?? [];
  if (!asked.length) throw new RoundPrepError("NO_QUESTIONS");
  const next = db
    .select({ name: interviewRounds.name, date: interviewRounds.date })
    .from(interviewRounds)
    .where(eq(interviewRounds.roleId, round.roleId))
    .all()
    .filter((r) => r.date > round.date)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const { questions: suggested } = await suggestPrepQuestions(client, {
    roundName: round.name,
    interviewers: roundPeople(db, roundId).map((p) => (p.role ? `${p.name} (${p.role})` : p.name)),
    asked,
    nextRound: next?.name ?? null,
    jobBrief: jobBriefText(db, round.roleId),
  });
  db.update(interviewRounds).set({ prepQuestions: suggested, prepQuestionsAt: now }).where(eq(interviewRounds.id, roundId)).run();
  return suggested.length;
}

/**
 * Reads the round's transcripts and notes and has Claude write a short
 * debrief draft: what was asked and discussed, grouped by topic, plus what went
 * well and what to do better. Kept as a draft in the debrief
 * form until the user saves the debrief. Returns how many topics it wrote.
 */
export async function writeDebriefSynopsis(db: AppDatabase, client: ClaudeClient, roundId: string): Promise<number> {
  const round = roundRow(db, roundId);
  const documents = db
    .select({ title: sourceDocuments.title, text: sourceDocuments.parsedText })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.roundId, roundId), inArray(sourceDocuments.kind, ["transcript", "notes"])))
    .orderBy(asc(sourceDocuments.createdAt))
    .all()
    .flatMap((d) => (d.text?.trim() ? [{ title: d.title, text: d.text }] : []));
  if (!documents.length) throw new RoundPrepError("NO_TRANSCRIPT");
  const { draft } = await writeSynopsis(client, {
    roundName: round.name,
    interviewers: roundPeople(db, roundId).map((p) => (p.role ? `${p.name} (${p.role})` : p.name)),
    documents,
    preparedQuestions: round.askQuestions ?? [],
    bookedMinutes: round.durationMinutes,
  });
  db.update(interviewRounds).set({ debriefDraft: draft }).where(eq(interviewRounds.id, roundId)).run();
  return parseOutline(draft.topics).length;
}

/**
 * Adds the picked prep questions to the bank, tagged with the job, as
 * predicted (not asked) questions. Questions already in the bank with the same
 * wording are tagged rather than added twice. Clears the suggestions.
 */
export function acceptRoundPrepQuestions(db: AppDatabase, roundId: string, picked: readonly number[]): number {
  const round = roundRow(db, roundId);
  const list = round.prepQuestions ?? [];
  const chosen = [...new Set(picked)].flatMap((i) => (Number.isInteger(i) && list[i] ? [list[i]] : []));
  return db.transaction((tx) => {
    for (const q of chosen) {
      // The same text may be a linked wording: use the question it belongs to.
      const existing = tx.select({ id: questions.id, canonicalId: questions.canonicalId }).from(questions).where(eq(questions.text, q.text)).get();
      const questionId =
        existing?.canonicalId ??
        existing?.id ??
        tx.insert(questions).values({ text: q.text, category: q.category, isSynthetic: true }).returning({ id: questions.id }).get().id;
      tx.insert(questionSources)
        .values({ questionId, roleId: round.roleId, context: `Expected after the ${round.name}: ${q.why}`.slice(0, 500) })
        .run();
      inheritJobRegions(tx, questionId, round.roleId);
    }
    tx.update(interviewRounds).set({ prepQuestions: null, prepQuestionsAt: null }).where(eq(interviewRounds.id, roundId)).run();
    return chosen.length;
  });
}

export type RoundPrepErrorCode = "NO_QUESTIONS" | "NO_TRANSCRIPT";

const ROUND_PREP_MESSAGES: Record<RoundPrepErrorCode, string> = {
  NO_QUESTIONS: "Import this round's transcript and review its questions first.",
  NO_TRANSCRIPT: "Attach this interview's transcript or notes first.",
};

export class RoundPrepError extends Error {
  readonly code: RoundPrepErrorCode;
  constructor(code: RoundPrepErrorCode) {
    super(ROUND_PREP_MESSAGES[code]);
    this.name = "RoundPrepError";
    this.code = code;
  }
}
