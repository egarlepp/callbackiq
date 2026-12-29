import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { estimateRequestCost, modelLabel } from "../ai/pricing";
import { writeBankAnswer } from "../ai/bank-answer";
import type { VerifiedFact } from "../ai/suggest-answer";
import type { AppDatabase } from "../db/client";
import {
  aiAnswers,
  answerLibrary,
  attempts,
  claudeUsage,
  DEFAULT_METHODOLOGY,
  facts,
  METHODOLOGIES,
  practiceSessions,
  questions,
  questionSources,
  sourceDocuments,
  type CitedSentence,
  type LibraryStatus,
  type Methodology,
} from "../db/schema";
import { jobBriefText } from "./job-prep";
import { saveAiAnswerAsDraft } from "./library";

/*
 * Answers in the Question bank: what the user has said (interview transcripts
 * and practice), their best answer from the library, and an AI answer Claude
 * writes on request from verified facts only. Claims no verified fact backs
 * are kept as visible gaps, never filled in.
 */

/** "written": typed on the Question bank page as an answer prepared, not spoken. */
export type MyAnswerKind = "interview" | "practice" | "mock" | "flashcard" | "written";

export interface MyAnswer {
  attemptId: string;
  kind: MyAnswerKind;
  /** The transcript title for an interview answer, else null. */
  sourceTitle: string | null;
  sourceDocId: string | null;
  text: string;
  score: number | null;
  createdAt: Date;
}

export interface BestAnswerView {
  id: string;
  methodology: Methodology;
  status: LibraryStatus;
  origin: string;
  gaps: number;
  text: string;
}

export interface AiAnswerView {
  id: string;
  methodology: Methodology;
  answer: CitedSentence[];
  gaps: number;
  model: string | null;
  basedOnMine: boolean;
  factCount: number;
  updatedAt: Date;
}

export interface QuestionAnswers {
  /** Newest first. */
  mine: MyAnswer[];
  best: BestAnswerView[];
  ai: AiAnswerView[];
}

const EMPTY: QuestionAnswers = { mine: [], best: [], ai: [] };

/** Longest own answer sent with a question, in characters. */
export const MAX_OWN_ANSWER_CHARS = 4000;
/** Most questions one run takes. The bank stays well under it; it only bounds a bad request. */
export const MAX_AI_ANSWERS_PER_RUN = 500;
/** Claude calls in flight at once during a run. */
export const AI_ANSWER_CONCURRENCY = 3;

const joinText = (sentences: readonly CitedSentence[]) => sentences.map((s) => s.text.trim()).filter(Boolean).join(" ");

/** Every answer the bank shows, by question id. Questions with none are left out. */
export function questionAnswers(db: AppDatabase): Map<string, QuestionAnswers> {
  const out = new Map<string, QuestionAnswers>();
  const slot = (questionId: string) => {
    let v = out.get(questionId);
    if (!v) {
      v = { mine: [], best: [], ai: [] };
      out.set(questionId, v);
    }
    return v;
  };

  const sessions = new Map(
    db
      .select({ id: practiceSessions.id, mode: practiceSessions.mode, filters: practiceSessions.filters })
      .from(practiceSessions)
      .all()
      .map((s) => [s.id, s]),
  );
  const docTitles = new Map(db.select({ id: sourceDocuments.id, title: sourceDocuments.title }).from(sourceDocuments).all().map((d) => [d.id, d.title]));
  const rows = db
    .select({ id: attempts.id, questionId: attempts.questionId, sessionId: attempts.sessionId, transcript: attempts.transcript, transcriptSource: attempts.transcriptSource, score: attempts.overallScore, createdAt: attempts.createdAt })
    .from(attempts)
    .where(isNotNull(attempts.transcript))
    .orderBy(desc(attempts.createdAt))
    .all();
  for (const a of rows) {
    const text = a.transcript?.trim();
    if (!text) continue;
    const session = a.sessionId ? sessions.get(a.sessionId) : undefined;
    const kind: MyAnswerKind = !session && a.transcriptSource === "typed" ? "written" : session?.mode === "import" ? "interview" : session?.mode === "mock" ? "mock" : session?.mode === "flashcard" ? "flashcard" : "practice";
    const docId = kind === "interview" && typeof session?.filters.sourceDocId === "string" ? session.filters.sourceDocId : null;
    slot(a.questionId).mine.push({
      attemptId: a.id,
      kind,
      sourceTitle: docId ? (docTitles.get(docId) ?? null) : null,
      sourceDocId: docId,
      text,
      score: a.score ?? null,
      createdAt: a.createdAt,
    });
  }

  for (const b of db
    .select({ id: answerLibrary.id, questionId: answerLibrary.questionId, methodology: answerLibrary.methodology, status: answerLibrary.status, origin: answerLibrary.origin, answer: answerLibrary.answer })
    .from(answerLibrary)
    .all()) {
    slot(b.questionId).best.push({ id: b.id, methodology: b.methodology, status: b.status, origin: b.origin, gaps: b.answer.filter((s) => s.gap).length, text: joinText(b.answer) });
  }

  for (const r of db.select().from(aiAnswers).all()) {
    slot(r.questionId).ai.push({
      id: r.id,
      methodology: r.methodology,
      answer: r.answer,
      gaps: r.answer.filter((s) => s.gap).length,
      model: r.model,
      basedOnMine: r.basedOnAttemptId !== null,
      factCount: r.factCount,
      updatedAt: r.updatedAt,
    });
  }
  for (const v of out.values()) {
    v.best.sort((x, y) => METHODOLOGIES.indexOf(x.methodology) - METHODOLOGIES.indexOf(y.methodology));
    v.ai.sort((x, y) => METHODOLOGIES.indexOf(x.methodology) - METHODOLOGIES.indexOf(y.methodology));
  }
  return out;
}

export function answersOf(map: ReadonlyMap<string, QuestionAnswers>, questionId: string): QuestionAnswers {
  return map.get(questionId) ?? EMPTY;
}

/** What goes into the AI answers panel before a run: fact counts and which questions already have an AI answer. */
export interface AiAnswerReadiness {
  verifiedFacts: number;
  unverifiedFacts: number;
  /** Question ids with an AI answer, per methodology. */
  answered: Record<Methodology, string[]>;
}

export function aiAnswerReadiness(db: AppDatabase): AiAnswerReadiness {
  const all = db.select({ verified: facts.verified }).from(facts).all();
  const answered = { classic: [], demo: [] } as Record<Methodology, string[]>;
  for (const r of db.select({ questionId: aiAnswers.questionId, methodology: aiAnswers.methodology }).from(aiAnswers).all()) answered[r.methodology].push(r.questionId);
  return { verifiedFacts: all.filter((f) => f.verified).length, unverifiedFacts: all.filter((f) => !f.verified).length, answered };
}

export interface CostEstimate {
  /** Estimated US dollars per question at list price. */
  perQuestionUsd: number;
  /** "measured": the average of recent answer runs in the usage log; "guess": worked out from typical token counts. */
  basis: "measured" | "guess";
  modelLabel: string;
}

/** Typical token counts for one answer when there is no history yet: rules, facts, question and own answer in; thinking and the answer out. */
const GUESS_OUTPUT_TOKENS = 3000;
const GUESS_BASE_INPUT_TOKENS = 1500;

/**
 * Cost of one AI answer, from the last answer-writing runs in the usage log
 * when there are some, else from typical token counts at the model's list price.
 */
export function estimateAiAnswerCost(db: AppDatabase, model: string, verifiedFactChars: number): CostEstimate | null {
  const recent = db
    .select({ cost: claudeUsage.costUsd, requests: claudeUsage.requests })
    .from(claudeUsage)
    .where(and(inArray(claudeUsage.feature, ["bank-answer", "suggest-answer"]), eq(claudeUsage.status, "ok"), isNotNull(claudeUsage.costUsd)))
    .orderBy(desc(claudeUsage.createdAt))
    .limit(30)
    .all();
  const calls = recent.reduce((n, r) => n + Math.max(1, r.requests), 0);
  if (recent.length >= 3 && calls > 0) {
    const total = recent.reduce((n, r) => n + (r.cost ?? 0), 0);
    return { perQuestionUsd: total / calls, basis: "measured", modelLabel: modelLabel(model) };
  }
  const input = GUESS_BASE_INPUT_TOKENS + Math.ceil(verifiedFactChars / 4);
  const usd = estimateRequestCost(model, { inputTokens: input, outputTokens: GUESS_OUTPUT_TOKENS, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, webSearches: 0 });
  return usd === null ? null : { perQuestionUsd: usd, basis: "guess", modelLabel: modelLabel(model) };
}

export interface AiAnswerOutcome {
  written: number;
  skipped: number;
  failed: number;
  /** Gaps across the answers written: claims with no verified fact behind them. */
  gaps: number;
}

/** The question's most recent job, whose brief goes with it as background. */
export function latestJobOf(db: AppDatabase, questionId: string): string | null {
  return (
    db
      .select({ roleId: questionSources.roleId })
      .from(questionSources)
      .where(and(eq(questionSources.questionId, questionId), isNotNull(questionSources.roleId)))
      .orderBy(desc(questionSources.createdAt))
      .limit(1)
      .get()?.roleId ?? null
  );
}

/** The user's own answer sent with the question: the newest interview answer, else the newest practice one. */
export function ownAnswerFor(mine: readonly MyAnswer[]): MyAnswer | null {
  return mine.find((a) => a.kind === "interview") ?? mine[0] ?? null;
}

/**
 * Writes an AI answer for each question, from the user's verified facts, their
 * own newest answer and the question's job brief. Each answer is saved as it
 * comes back, so a run cut short by a lock keeps what it finished. With
 * skipExisting, questions that already have an AI answer in this methodology
 * are left alone; otherwise their AI answer is replaced.
 */
export async function writeAiAnswers(
  db: AppDatabase,
  client: ClaudeClient,
  questionIds: readonly string[],
  opts: { methodology?: Methodology; skipExisting?: boolean; concurrency?: number } = {},
): Promise<AiAnswerOutcome> {
  const methodology = opts.methodology ?? DEFAULT_METHODOLOGY;
  const ids = [...new Set(questionIds)].slice(0, MAX_AI_ANSWERS_PER_RUN);
  const found = ids.length ? db.select({ id: questions.id, text: questions.text, category: questions.category }).from(questions).where(inArray(questions.id, ids)).all() : [];
  const byId = new Map(found.map((q) => [q.id, q]));
  const have = new Set(
    db.select({ questionId: aiAnswers.questionId }).from(aiAnswers).where(eq(aiAnswers.methodology, methodology)).all().map((r) => r.questionId),
  );
  const todo = ids.flatMap((id) => {
    const q = byId.get(id);
    return q && !(opts.skipExisting && have.has(id)) ? [q] : [];
  });
  const outcome: AiAnswerOutcome = { written: 0, skipped: ids.length - todo.length, failed: 0, gaps: 0 };
  if (!todo.length) return outcome;

  // Same order as the library uses, so the cached part of the prompt matches across questions.
  const factList: VerifiedFact[] = db
    .select({ id: facts.id, type: facts.type, text: facts.text })
    .from(facts)
    .where(eq(facts.verified, true))
    .orderBy(asc(facts.type), asc(facts.createdAt))
    .all();
  const answers = questionAnswers(db);
  const briefs = new Map<string, string | null>();

  let next = 0;
  const worker = async () => {
    for (let q = todo[next++]; q; q = todo[next++]) {
      try {
        const own = ownAnswerFor(answersOf(answers, q.id).mine);
        const roleId = latestJobOf(db, q.id);
        if (roleId && !briefs.has(roleId)) briefs.set(roleId, jobBriefText(db, roleId));
        const s = await writeBankAnswer(
          client,
          {
            methodology,
            category: q.category,
            question: q.text,
            answer: own ? own.text.slice(0, MAX_OWN_ANSWER_CHARS) : "",
            fixes: [],
            facts: factList,
            jobBrief: roleId ? (briefs.get(roleId) ?? null) : null,
          },
          "medium",
        );
        if (!s.sentences.length) {
          outcome.failed += 1;
          continue;
        }
        const values = { answer: s.sentences, roleId, basedOnAttemptId: own?.attemptId ?? null, factCount: factList.length, model: s.model, updatedAt: new Date() };
        db.insert(aiAnswers)
          .values({ questionId: q.id, methodology, ...values })
          .onConflictDoUpdate({ target: [aiAnswers.questionId, aiAnswers.methodology], set: values })
          .run();
        outcome.written += 1;
        outcome.gaps += s.gaps;
      } catch {
        outcome.failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? AI_ANSWER_CONCURRENCY, todo.length)) }, worker));
  return outcome;
}

export type AiAnswerErrorCode = "NOT_FOUND";

export class AiAnswerError extends Error {
  readonly code: AiAnswerErrorCode;
  constructor(code: AiAnswerErrorCode) {
    super("That AI answer no longer exists. It may have been replaced or deleted.");
    this.name = "AiAnswerError";
    this.code = code;
  }
}

/** Copies an AI answer into the best-answer library as a draft. Returns the library entry id. */
export function saveAiAnswerToLibrary(db: AppDatabase, aiAnswerId: string, opts: { replace?: boolean } = {}): string {
  const row = db.select().from(aiAnswers).where(eq(aiAnswers.id, aiAnswerId)).get();
  if (!row) throw new AiAnswerError("NOT_FOUND");
  return db.transaction((tx) => saveAiAnswerAsDraft(tx, { questionId: row.questionId, methodology: row.methodology }, row.answer, opts));
}

export function deleteAiAnswer(db: AppDatabase, aiAnswerId: string): boolean {
  return db.delete(aiAnswers).where(eq(aiAnswers.id, aiAnswerId)).run().changes > 0;
}
