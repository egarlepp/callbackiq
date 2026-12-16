import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { draftLessonChecks, MAX_SCORED_LESSONS, scoreLessons, type ScoredLesson } from "../ai/lesson-score";
import type { AppDatabase } from "../db/client";
import { companies, interviewRounds, type LessonCallResult, lessons, roles, sourceDocuments, type TranscriptLessonCheck } from "../db/schema";
import { callAnswers } from "../ingest/call-answers";
import { partsFingerprint } from "../ingest/speaker-edits";
import { isScored, type Lesson, listLessons } from "./lessons";

/*
 * Lessons followed: a call's transcript checked against the lessons learned
 * the user turned scoring on for. The result is kept on the transcript. The
 * score is the average of the lessons that came up, each counting the same,
 * so a lesson judged on twelve answers weighs no more than one judged once.
 * It is its own number: it never touches the rubric score of an answer.
 */

export type LessonScoreErrorCode = "NOT_FOUND" | "NOT_LABELLED" | "NO_LESSONS" | "NO_ANSWERS" | "NO_TRANSCRIPT" | "CHANGED";

const MESSAGES: Record<LessonScoreErrorCode, string> = {
  NOT_FOUND: "That transcript no longer exists.",
  NOT_LABELLED: "Label who said what first: your answers are found from the labeled transcript.",
  NO_LESSONS: "Turn scoring on for at least one lesson on the Lessons learned page first.",
  NO_ANSWERS: "No answers of yours were found in the transcript. Check that your own parts are labeled You.",
  NO_TRANSCRIPT: "Attach this interview's transcript and label who said what first.",
  CHANGED: "The transcript changed while it was being checked. Run it again.",
};

export class LessonScoreError extends Error {
  readonly code: LessonScoreErrorCode;
  constructor(code: LessonScoreErrorCode) {
    super(MESSAGES[code]);
    this.name = "LessonScoreError";
    this.code = code;
  }
}

/** The lessons a call is scored against, oldest first. */
export function scoredLessons(db: AppDatabase): Lesson[] {
  return listLessons(db).filter(isScored).slice(0, MAX_SCORED_LESSONS);
}

const toScored = (l: Lesson): ScoredLesson => ({
  id: l.id,
  title: l.title,
  text: l.text,
  kind: l.checkKind === "call" ? "call" : "answer",
  keptWhen: l.keptWhen,
  missedWhen: l.missedWhen,
  appliesTo: l.appliesTo,
});

function labelledDoc(db: AppDatabase, docId: string) {
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc || doc.kind !== "transcript") throw new LessonScoreError("NOT_FOUND");
  if (!doc.speakers?.parts.length) throw new LessonScoreError("NOT_LABELLED");
  return { doc, speakers: doc.speakers };
}

/** Checks one labeled transcript against the scored lessons and stores the result on it. */
export async function scoreTranscriptLessons(db: AppDatabase, client: ClaudeClient, docId: string): Promise<TranscriptLessonCheck> {
  const { doc, speakers } = labelledDoc(db, docId);
  const scored = scoredLessons(db);
  if (!scored.length) throw new LessonScoreError("NO_LESSONS");
  const { answers, exact } = callAnswers(speakers);
  if (!answers.length) throw new LessonScoreError("NO_ANSWERS");
  const partsKey = partsFingerprint(speakers.parts);
  const round = doc.roundId ? db.select({ name: interviewRounds.name }).from(interviewRounds).where(eq(interviewRounds.id, doc.roundId)).get() : undefined;
  const { results, model } = await scoreLessons(client, { lessons: scored.map(toScored), answers, exact, round: round?.name ?? null });
  const now = labelledDoc(db, docId);
  if (partsFingerprint(now.speakers.parts) !== partsKey) throw new LessonScoreError("CHANGED");
  const value: TranscriptLessonCheck = { results, answers: answers.length, partsKey, model, createdAt: new Date().toISOString() };
  db.update(sourceDocuments).set({ lessonCheck: value }).where(eq(sourceDocuments.id, docId)).run();
  return value;
}

/** The interview's labeled transcript to check: the one with the most speaker parts. */
function roundTranscript(db: AppDatabase, roundId: string): string | null {
  const docs = db
    .select({ id: sourceDocuments.id, speakers: sourceDocuments.speakers })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.roundId, roundId), eq(sourceDocuments.kind, "transcript"), isNotNull(sourceDocuments.speakers)))
    .orderBy(asc(sourceDocuments.createdAt))
    .all();
  let best: { id: string; parts: number } | null = null;
  for (const d of docs) {
    const parts = d.speakers?.parts.length ?? 0;
    if (parts > 0 && (!best || parts > best.parts)) best = { id: d.id, parts };
  }
  return best?.id ?? null;
}

export async function scoreRoundLessons(db: AppDatabase, client: ClaudeClient, roundId: string): Promise<LessonsFollowed> {
  const docId = roundTranscript(db, roundId);
  if (!docId) throw new LessonScoreError("NO_TRANSCRIPT");
  return lessonsFollowed((await scoreTranscriptLessons(db, client, docId)).results);
}

// ── The score ───────────────────────────────────────────────────────────────

export interface LessonsFollowed {
  /** 0 to 100; null when no lesson came up in the call. */
  percent: number | null;
  /** Lessons that came up. */
  counted: number;
  /** Of those, kept every time. */
  fullyKept: number;
  /** The lesson kept least, when any was missed. */
  weakest: string | null;
}

export const rateOf = (r: Pick<LessonCallResult, "applicable" | "kept">): number | null => (r.applicable > 0 ? r.kept / r.applicable : null);

/** The average of the lessons that came up, each counting the same. */
export function lessonsFollowed(results: readonly LessonCallResult[]): LessonsFollowed {
  const counted = results.flatMap((r) => {
    const rate = rateOf(r);
    return rate === null ? [] : [{ title: r.title, rate }];
  });
  if (!counted.length) return { percent: null, counted: 0, fullyKept: 0, weakest: null };
  const weakest = counted.reduce((a, b) => (b.rate < a.rate ? b : a));
  return {
    percent: Math.round((counted.reduce((n, c) => n + c.rate, 0) / counted.length) * 100),
    counted: counted.length,
    fullyKept: counted.filter((c) => c.rate === 1).length,
    weakest: weakest.rate < 1 ? weakest.title : null,
  };
}

// ── What the interview page shows ───────────────────────────────────────────

export interface RoundLessonCheck {
  /** How many lessons have scoring on. */
  scoredLessons: number;
  /** How many lessons there are at all. */
  lessons: number;
  /** The transcript a check would read; null when none is labeled yet. */
  docId: string | null;
  /** The interview has a transcript, labeled or not. */
  hasTranscript: boolean;
  check: (TranscriptLessonCheck & { docId: string; title: string }) | null;
  followed: LessonsFollowed | null;
  /** The transcript's speaker parts changed since the check. */
  outdated: boolean;
  /** Lessons or their checks changed since the check. */
  lessonsChanged: boolean;
}

export function roundLessonCheck(db: AppDatabase, roundId: string): RoundLessonCheck {
  const all = listLessons(db);
  const scored = all.filter(isScored);
  const docs = db
    .select({ id: sourceDocuments.id, title: sourceDocuments.title, speakers: sourceDocuments.speakers, lessonCheck: sourceDocuments.lessonCheck })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.roundId, roundId), eq(sourceDocuments.kind, "transcript")))
    .orderBy(asc(sourceDocuments.createdAt))
    .all();
  const checked = docs.filter((d) => d.lessonCheck).sort((a, b) => (b.lessonCheck?.createdAt ?? "").localeCompare(a.lessonCheck?.createdAt ?? ""))[0];
  const base = { scoredLessons: scored.length, lessons: all.length, docId: roundTranscript(db, roundId), hasTranscript: docs.length > 0 };
  if (!checked?.lessonCheck) return { ...base, check: null, followed: null, outdated: false, lessonsChanged: false };
  const check = checked.lessonCheck;
  const at = new Date(check.createdAt).getTime();
  const then = new Set(check.results.map((r) => r.lessonId));
  return {
    ...base,
    check: { ...check, docId: checked.id, title: checked.title },
    followed: lessonsFollowed(check.results),
    outdated: partsFingerprint(checked.speakers?.parts ?? []) !== check.partsKey,
    lessonsChanged: scored.length !== then.size || scored.some((l) => !then.has(l.id) || l.updatedAt.getTime() > at),
  };
}

// ── Across calls ────────────────────────────────────────────────────────────

export interface CallLessonScore {
  roundId: string;
  roleId: string;
  round: string;
  date: string;
  job: string;
  company: string | null;
  followed: LessonsFollowed;
  results: LessonCallResult[];
}

/** Every checked call, newest interview first; one row per interview (its newest check). For one job when roleId is given. */
export function callLessonScores(db: AppDatabase, roleId?: string): CallLessonScore[] {
  const rows = db
    .select({
      roundId: interviewRounds.id,
      roleId: interviewRounds.roleId,
      round: interviewRounds.name,
      date: interviewRounds.date,
      job: roles.title,
      company: companies.name,
      check: sourceDocuments.lessonCheck,
    })
    .from(sourceDocuments)
    .innerJoin(interviewRounds, eq(sourceDocuments.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(and(eq(sourceDocuments.kind, "transcript"), isNotNull(sourceDocuments.lessonCheck), roleId ? eq(interviewRounds.roleId, roleId) : undefined))
    .orderBy(desc(interviewRounds.date))
    .all();
  const newest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const seen = newest.get(r.roundId);
    if (!seen || (r.check?.createdAt ?? "") > (seen.check?.createdAt ?? "")) newest.set(r.roundId, r);
  }
  return [...newest.values()].flatMap((r) =>
    r.check ? [{ roundId: r.roundId, roleId: r.roleId, round: r.round, date: r.date, job: r.job, company: r.company, followed: lessonsFollowed(r.check.results), results: r.check.results }] : [],
  );
}

export interface LessonTrend {
  /** Calls the lesson came up in. */
  calls: number;
  /** Of those, calls where it was missed at least once. */
  missedIn: number;
  /** Average of its rate across those calls, 0 to 100. */
  percent: number;
}

/** How each lesson has gone across checked calls, by lesson id. */
export function lessonTrends(calls: readonly CallLessonScore[]): Map<string, LessonTrend> {
  const sums = new Map<string, { calls: number; missedIn: number; total: number }>();
  for (const call of calls) {
    for (const r of call.results) {
      const rate = rateOf(r);
      if (rate === null || !r.lessonId) continue;
      const s = sums.get(r.lessonId) ?? { calls: 0, missedIn: 0, total: 0 };
      sums.set(r.lessonId, { calls: s.calls + 1, missedIn: s.missedIn + (rate < 1 ? 1 : 0), total: s.total + rate });
    }
  }
  return new Map([...sums].map(([id, s]) => [id, { calls: s.calls, missedIn: s.missedIn, percent: Math.round((s.total / s.calls) * 100) }]));
}

// ── Drafting checks ─────────────────────────────────────────────────────────

/**
 * Has the model draft a check for every lesson that has none. Drafts are saved
 * switched off: nothing is scored until the user reads a check and turns it on.
 * A lesson the user gave a check while this ran is left alone. Returns how many were drafted.
 */
export async function draftMissingChecks(db: AppDatabase, client: ClaudeClient): Promise<number> {
  const missing = listLessons(db).filter((l) => l.checkKind === null);
  if (!missing.length) return 0;
  const drafts = await draftLessonChecks(client, missing);
  let n = 0;
  for (const d of drafts) {
    n += db
      .update(lessons)
      .set({ checkKind: d.kind, keptWhen: d.keptWhen, missedWhen: d.missedWhen, appliesTo: d.appliesTo, checkOn: false })
      .where(and(eq(lessons.id, d.id), isNull(lessons.checkKind)))
      .run().changes;
  }
  return n;
}
