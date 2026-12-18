"use server";

import { eq } from "drizzle-orm";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { attemptQuestionLabel, scoreRunKey } from "@/lib/app/run-labels";
import { claudeClient, friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { attempts, PREP_STATUSES, QUESTION_CATEGORIES } from "@/lib/db/schema";
import { listQuestions, parseAskedInFilter } from "@/lib/services/bank";
import { answersOf, questionAnswers } from "@/lib/services/bank-answers";
import { askedTogetherByQuestion } from "@/lib/services/asked-together";
import { hasAnyAnswer, matchesRailFilters, parseRailFilters } from "@/lib/questions/bank-view";
import { bankWithProgress, pickRandomQuestion } from "@/lib/services/overview";
import {
  endSession,
  rerecordAttempt,
  retryQuestion,
  saveAnswerForScoring,
  scorePracticeAttempt,
  sessionFiltersSchema,
  skipAttempt,
  startSession,
} from "@/lib/services/practice";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, err: unknown) => `${path}?error=${encodeURIComponent(friendlyError(err))}`;

/** The drill's question ids, from repeated "questions" fields; undefined when there are none. */
function questionIdsFrom(form: FormData): string[] | undefined {
  const ids = [...new Set(form.getAll("questions").filter((v): v is string => typeof v === "string" && v.length > 0))];
  return ids.length ? ids : undefined;
}

export async function startPracticeAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const filters = sessionFiltersSchema.safeParse({
    category: str(form, "category") || undefined,
    companyId: str(form, "company") || undefined,
    roleId: str(form, "role") || undefined,
    interviewerId: str(form, "interviewer") || undefined,
    questionId: str(form, "question") || undefined,
    theme: str(form, "theme") || undefined,
    askedIn: str(form, "round") || undefined,
    questionIds: questionIdsFrom(form),
    lessonId: str(form, "lesson") || undefined,
  });
  let id: string;
  try {
    id = startSession(ctx.database.db, {
      methodology: str(form, "methodology") === "demo" ? "demo" : "classic",
      filters: filters.success ? filters.data : {},
    });
  } catch (err) {
    redirect(withError("/practice", err));
  }
  redirect(`/practice/${id}`);
}

export async function skipAction(sessionId: string, attemptId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await skipAttempt(ctx, attemptId);
  } catch (err) {
    redirect(withError(`/practice/${sessionId}`, err));
  }
  redirect(`/practice/${sessionId}`);
}

export async function rerecordAction(sessionId: string, attemptId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await rerecordAttempt(ctx, attemptId);
  } catch (err) {
    redirect(withError(`/practice/${sessionId}`, err));
  }
  redirect(`/practice/${sessionId}`);
}

export async function scoreAction(sessionId: string, attemptId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const db = ctx.database.db;
  const client = await claudeClient();
  if (!client) redirect(`/practice/${sessionId}?error=NO_API_KEY`);
  try {
    saveAnswerForScoring(db, attemptId, str(form, "transcript"));
  } catch (err) {
    redirect(withError(`/practice/${sessionId}`, err));
  }
  const href = `/practice/${sessionId}`;
  startBackgroundRun(ctx, { feature: "score-answer", key: scoreRunKey(attemptId), label: `Scoring: ${attemptQuestionLabel(db, attemptId)}`, href }, async () => {
    const saved = db.select({ transcript: attempts.transcript }).from(attempts).where(eq(attempts.id, attemptId)).get()?.transcript ?? "";
    const { suggestionError } = await scorePracticeAttempt(ctx, client, rubrics(), attemptId, saved);
    return {
      message: suggestionError ? "Your answer is scored. The suggested answer could not be written this time." : "Your answer is scored, with a suggested answer.",
      href: `/practice/attempts/${attemptId}${suggestionError ? `?suggestion=${encodeURIComponent(suggestionError)}` : ""}`,
    };
  });
  redirect(href);
}

export async function retryAction(sessionId: string, attemptId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    retryQuestion(ctx.database.db, attemptId);
  } catch (err) {
    redirect(withError(`/practice/attempts/${attemptId}`, err));
  }
  redirect(`/practice/${sessionId}`);
}

export async function endSessionAction(sessionId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    endSession(ctx.database.db, sessionId);
  } catch (err) {
    redirect(withError("/practice", err));
  }
  redirect(`/practice?ended=${sessionId}`);
}

/**
 * The Question bank's Random question button: one question from the rows the
 * bank's filters show, never practiced first, then due for review.
 */
export async function randomQuestionAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const category = QUESTION_CATEGORIES.find((c) => c === str(form, "category"));
  const rows = bankWithProgress(
    db,
    listQuestions(db, {
      category,
      categoryId: str(form, "cat") || undefined,
      companyId: str(form, "company") || undefined,
      roleId: str(form, "role") || undefined,
      interviewerId: str(form, "interviewer") || undefined,
      search: str(form, "q") || undefined,
      theme: str(form, "theme") || undefined,
      ...parseAskedInFilter(str(form, "round") || undefined),
      region: str(form, "region") || undefined,
      prep: str(form, "prep") === "none" ? "none" : PREP_STATUSES.find((p) => p === str(form, "prep")),
      needsDetail: str(form, "detail") === "1",
      tailor: str(form, "tailor") === "1",
    }),
  );
  const status = str(form, "status");
  // The Question bank's left rail lists (No answer yet, Asked 2+ times, Added this week).
  const rail = parseRailFilters({ answered: str(form, "answered"), asked: str(form, "asked"), recent: str(form, "recent") });
  const answers = rail.answered ? questionAnswers(db) : null;
  const together = rail.answered ? askedTogetherByQuestion(db) : null;
  const hasAnswer = (id: string) => (answers && together ? hasAnyAnswer(id, answersOf(answers, id), together.get(id)) : false);
  const pick = pickRandomQuestion(rows.filter((r) => (!status || r.progress.status === status) && matchesRailFilters(r, rail, hasAnswer)));
  // A page other than the bank (a role's page) can ask to be sent back to itself.
  const back = /^\/roles\/[\w-]+$/.test(str(form, "back")) ? str(form, "back") : "/questions";
  if (!pick) redirect(withError(back, new Error(back === "/questions" ? "No questions match these filters." : "No questions in that category yet. Add some in the Question bank.")));
  let id: string;
  try {
    id = startSession(db, { methodology: str(form, "methodology") === "demo" ? "demo" : "classic", filters: { questionId: pick.id } });
  } catch (err) {
    redirect(withError("/questions", err));
  }
  redirect(`/practice/${id}`);
}
