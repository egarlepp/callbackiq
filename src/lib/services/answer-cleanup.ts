import { and, desc, eq, isNotNull } from "drizzle-orm";
import { cleanAnswer, type CleanSentence } from "../ai/clean-answer";
import type { ClaudeClient } from "../ai/client";
import { estimateRequestCost, modelLabel } from "../ai/pricing";
import type { AppDatabase, DbExecutor } from "../db/client";
import { answerCleanups, attempts, claudeUsage, METHODOLOGIES, practiceSessions, type CitedSentence, type Methodology } from "../db/schema";
import { getRubricById, type Rubric } from "../rubrics";
import { deliveryFacts, type WordLists } from "../text/delivery-facts";
import { jobBriefText } from "./job-prep";
import { saveAiAnswerAsDraft } from "./library";
import { listFacts } from "./profile";
import { listReviewable, type ReviewableAnswer } from "./score-review";

/*
 * "Clean up with AI" on a scored answer. Claude rebuilds what you said in the
 * shape of a methodology (see ai/clean-answer.ts); the result is kept per
 * answer and methodology, and can be saved as a draft best answer. Your answer
 * and its score never change.
 */

export type AnswerCleanup = typeof answerCleanups.$inferSelect;

/** Below this many words there is nothing to clean up. */
export const MIN_CLEANUP_WORDS = 25;
/** A dimension scored below this is passed on as something to fix. */
const FIX_BELOW = 4;

const CLEANUP_MESSAGES = {
  NOT_FOUND: "That answer has no score yet, so there is nothing to clean up.",
  TOO_SHORT: `The answer is under ${MIN_CLEANUP_WORDS} words, so there is nothing to clean up.`,
  NO_CLEANUP: "Clean up the answer first, then save it.",
} as const;

export class CleanupError extends Error {
  constructor(public readonly code: keyof typeof CLEANUP_MESSAGES) {
    super(CLEANUP_MESSAGES[code]);
    this.name = "CleanupError";
  }
}

/** The scored answer, whichever methodology it was scored in. */
export function findReviewable(db: AppDatabase, attemptId: string): ReviewableAnswer | null {
  for (const m of METHODOLOGIES) {
    const hit = listReviewable(db, m).find((a) => a.attemptId === attemptId);
    if (hit) return hit;
  }
  return null;
}

export function getCleanup(db: DbExecutor, attemptId: string, methodology: Methodology): AnswerCleanup | null {
  return (
    db
      .select()
      .from(answerCleanups)
      .where(and(eq(answerCleanups.attemptId, attemptId), eq(answerCleanups.methodology, methodology)))
      .get() ?? null
  );
}

/** Weak dimensions as "Name: why", for the prompt. */
export function fixesFor(item: ReviewableAnswer, rubric: Rubric | null): string[] {
  const names = new Map(rubric?.dimensions.map((d) => [d.key, d.name]) ?? []);
  return item.dimensions.filter((d) => d.score < FIX_BELOW).map((d) => `${names.get(d.key) ?? d.key}: ${d.rationale ?? `scored ${d.score} of 5`}`);
}

function roleIdOf(db: AppDatabase, attemptId: string): string | null {
  return (
    db
      .select({ roleId: practiceSessions.roleId })
      .from(attempts)
      .leftJoin(practiceSessions, eq(attempts.sessionId, practiceSessions.id))
      .where(eq(attempts.id, attemptId))
      .get()?.roleId ?? null
  );
}

/** Runs the cleanup and stores it, replacing an earlier one for the same answer and methodology. */
export async function runCleanup(
  db: AppDatabase,
  client: ClaudeClient,
  installed: readonly Rubric[],
  attemptId: string,
  methodology: Methodology,
): Promise<AnswerCleanup> {
  const item = findReviewable(db, attemptId);
  if (!item) throw new CleanupError("NOT_FOUND");
  if (item.answer.split(/\s+/).filter(Boolean).length < MIN_CLEANUP_WORDS) throw new CleanupError("TOO_SHORT");
  let rubric: Rubric | null;
  try {
    rubric = getRubricById(installed, item.rubric.id, item.rubric.version);
  } catch {
    rubric = null;
  }
  const facts = listFacts(db, { verified: true }).map((f) => ({ id: f.id, type: f.type, text: f.text }));
  const result = await cleanAnswer(client, {
    methodology,
    category: item.category,
    question: item.question,
    answer: item.answer,
    context: item.context,
    fixes: fixesFor(item, rubric),
    facts,
    jobBrief: jobBriefText(db, roleIdOf(db, attemptId)),
  });
  const values = { sentences: result.sentences, keyPoints: result.keyPoints, changes: result.changes, model: result.model, createdAt: new Date() };
  return db
    .insert(answerCleanups)
    .values({ attemptId, methodology, ...values })
    .onConflictDoUpdate({ target: [answerCleanups.attemptId, answerCleanups.methodology], set: values })
    .returning()
    .get();
}

export interface CleanupStats {
  wordsBefore: number;
  wordsAfter: number;
  fillersBefore: number;
  fillersAfter: number;
  fromAnswer: number;
  fromFacts: number;
  added: number;
  gaps: number;
  total: number;
}

/** Counts for the cards above a cleaned-up answer, all made on this computer. */
export function cleanupStats(answer: string, sentences: readonly CleanSentence[], lists?: WordLists): CleanupStats {
  const before = deliveryFacts(answer, lists);
  const after = deliveryFacts(sentences.map((s) => s.text).join(" "), lists);
  const count = (src: CleanSentence["source"]) => sentences.filter((s) => s.source === src).length;
  return {
    wordsBefore: before.words,
    wordsAfter: after.words,
    fillersBefore: before.fillers.total,
    fillersAfter: after.fillers.total,
    fromAnswer: count("answer"),
    fromFacts: count("fact"),
    added: count("added"),
    gaps: count("gap"),
    total: sentences.length,
  };
}

/** The gap note on a sentence taken from your own answer when it is saved as a best answer. */
export const FROM_YOUR_ANSWER_GAP = "From your interview answer. Add it to your profile as a verified fact to keep it in a verified best answer.";

/**
 * A cleaned-up answer in the best-answer form. Sentences from your answer and
 * Claude's additions carry no verified fact, so they arrive as gaps (or as
 * framing, when short and claim-free) and the answer stays a draft until you
 * back them; the library's own citation check decides.
 */
export function toLibrarySentences(sentences: readonly CleanSentence[], methodology: Methodology): CitedSentence[] {
  return sentences.map((s) => {
    const base: CitedSentence = {
      text: s.text,
      factIds: s.source === "fact" ? s.factIds : [],
      gap: s.source === "fact" ? null : s.source === "answer" ? FROM_YOUR_ANSWER_GAP : s.note,
      framing: s.source === "added",
    };
    if (methodology === "demo" && s.part && ["headline", "how", "proof", "handoff"].includes(s.part)) {
      base.part = s.part as NonNullable<CitedSentence["part"]>;
    }
    return base;
  });
}

/** Saves a cleanup as the draft best answer for its question and methodology. */
export function saveCleanupToLibrary(db: AppDatabase, attemptId: string, methodology: Methodology, opts: { replace?: boolean } = {}): string {
  const cleanup = getCleanup(db, attemptId, methodology);
  const attempt = db.select({ questionId: attempts.questionId }).from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!cleanup || !attempt) throw new CleanupError("NO_CLEANUP");
  return db.transaction((tx) =>
    saveAiAnswerAsDraft(tx, { questionId: attempt.questionId, methodology }, toLibrarySentences(cleanup.sentences, methodology), {
      ...(opts.replace ? { replace: true } : {}),
    }),
  );
}

const GUESS_INPUT_TOKENS = 2500;
const GUESS_OUTPUT_TOKENS = 3500;

/** Cost of one cleanup, from recent runs when there are some, else a guess at the model's list price. */
export function estimateCleanupCost(db: AppDatabase, model: string): { usd: number; basis: "measured" | "guess"; modelLabel: string } | null {
  const recent = db
    .select({ cost: claudeUsage.costUsd, requests: claudeUsage.requests })
    .from(claudeUsage)
    .where(and(eq(claudeUsage.feature, "clean-answer"), eq(claudeUsage.status, "ok"), isNotNull(claudeUsage.costUsd)))
    .orderBy(desc(claudeUsage.createdAt))
    .limit(20)
    .all();
  const calls = recent.reduce((n, r) => n + Math.max(1, r.requests), 0);
  if (recent.length >= 3 && calls > 0) {
    return { usd: recent.reduce((n, r) => n + (r.cost ?? 0), 0) / calls, basis: "measured", modelLabel: modelLabel(model) };
  }
  const usd = estimateRequestCost(model, {
    inputTokens: GUESS_INPUT_TOKENS,
    outputTokens: GUESS_OUTPUT_TOKENS,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearches: 0,
  });
  return usd === null ? null : { usd, basis: "guess", modelLabel: modelLabel(model) };
}
