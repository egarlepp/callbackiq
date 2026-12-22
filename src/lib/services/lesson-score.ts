import { and, asc, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { draftLessonChecks, MAX_SCORED_LESSONS, scoreLessons, type ScoredLesson } from "../ai/lesson-score";
import type { AppDatabase } from "../db/client";
import { companies, interviewRounds, type LessonCallResult, lessons, roles, sourceDocuments, type TranscriptLessonCheck, type TranscriptSpeakers } from "../db/schema";
import { callAnswers } from "../ingest/call-answers";
import { partsFingerprint } from "../ingest/speaker-edits";
import { countCall, keepsUms, measure } from "../lessons/counted";
import type { WordLists } from "../text/delivery-facts";
import { isAiScored, isCounted, isScored, type Lesson, listLessons } from "./lessons";
import { getWordLists } from "./settings";

/*
 * Lessons followed: a call's transcript checked against the lessons learned
 * the user turned scoring on for. The result is kept on the transcript. The
 * score is the average of the lessons that came up, each counting the same,
 * so a lesson judged on twelve answers weighs no more than one judged once.
 * It is its own number: it never touches the rubric score of an answer.
 *
 * Counted lessons (filler words, answer length and so on) need no model: they
 * are worked out from the labeled transcript each time a page is read and
 * never stored, so a changed transcript, limit or word list shows at once.
 */

export type LessonScoreErrorCode = "NOT_FOUND" | "NOT_LABELLED" | "NO_LESSONS" | "NO_ANSWERS" | "NO_TRANSCRIPT" | "CHANGED";

const MESSAGES: Record<LessonScoreErrorCode, string> = {
  NOT_FOUND: "That transcript no longer exists.",
  NOT_LABELLED: "Label who said what first: your answers are found from the labeled transcript.",
  NO_LESSONS: "Turn scoring on for at least one lesson the AI judges on the Lessons learned page first.",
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

/** The lessons the model checks a call against, oldest first. Counted ones are left out: they need no model. */
export function scoredLessons(db: AppDatabase): Lesson[] {
  return listLessons(db).filter(isAiScored).slice(0, MAX_SCORED_LESSONS);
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
  const { results } = await scoreTranscriptLessons(db, client, docId);
  return roundLessonCheck(db, roundId).followed ?? lessonsFollowed(results);
}

// ── Counted lessons ─────────────────────────────────────────────────────────

/**
 * The transcript to count from when a call has several: one that kept um and uh
 * wins, since meeting tools drop them, then the one with the most speaker parts.
 */
export function countingDoc<T extends { speakers: TranscriptSpeakers | null }>(docs: readonly T[]): T | null {
  const labeled = docs.filter((d) => d.speakers?.parts.length);
  const rank = (d: T) => [keepsUms(d.speakers?.parts ?? []) ? 1 : 0, d.speakers?.parts.length ?? 0] as const;
  return labeled.reduce<T | null>((best, d) => {
    if (!best) return d;
    const [a, b] = [rank(d), rank(best)];
    return a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) ? d : best;
  }, null);
}

function countedResults(counted: readonly Lesson[], speakers: TranscriptSpeakers | null | undefined, lists: WordLists): { results: LessonCallResult[]; answers: number } {
  if (!counted.length || !speakers?.parts.length) return { results: [], answers: 0 };
  const read = callAnswers(speakers);
  if (!read.answers.length) return { results: [], answers: 0 };
  const call = countCall(read, speakers.parts, lists);
  return {
    results: counted.flatMap((l) => (l.countMetric && l.countTarget !== null ? [{ lessonId: l.id, title: l.title, ...measure(l.countMetric, l.countTarget, call) }] : [])),
    answers: read.answers.length,
  };
}

/** A stored check without the lessons that have since switched to counting. */
const judgedResults = (check: TranscriptLessonCheck, countedIds: ReadonlySet<string>) => check.results.filter((r) => !r.lessonId || !countedIds.has(r.lessonId));

const EMPTY_LISTS: WordLists = { fillers: [], hedges: [] };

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
  /** Of those, how many the model judges; the rest are counted by the app. */
  aiLessons: number;
  /** The model has checked this call. False when only counted lessons show. */
  aiChecked: boolean;
  /** How many lessons there are at all. */
  lessons: number;
  /** The transcript a check would read; null when none is labeled yet. */
  docId: string | null;
  /** The interview has a transcript, labeled or not. */
  hasTranscript: boolean;
  /** `model` is null when every result was counted by the app. */
  check: { results: LessonCallResult[]; answers: number; model: string | null; docId: string; title: string } | null;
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
  const countLessons = all.filter(isCounted);
  const aiLessons = scored.filter(isAiScored);
  const countedDoc = countLessons.length ? countingDoc(docs) : null;
  const counted = countedResults(countLessons, countedDoc?.speakers, countLessons.length ? getWordLists(db) : EMPTY_LISTS);
  const base = { scoredLessons: scored.length, aiLessons: aiLessons.length, lessons: all.length, docId: roundTranscript(db, roundId), hasTranscript: docs.length > 0 };
  const countedIds = new Set(countLessons.map((l) => l.id));
  const judged = checked?.lessonCheck ? judgedResults(checked.lessonCheck, countedIds) : [];
  if (!checked?.lessonCheck || !judged.length) {
    if (!countedDoc || !counted.results.length) return { ...base, aiChecked: false, check: null, followed: null, outdated: false, lessonsChanged: false };
    const check = { ...counted, model: null, docId: countedDoc.id, title: countedDoc.title };
    return { ...base, aiChecked: false, check, followed: lessonsFollowed(check.results), outdated: false, lessonsChanged: false };
  }
  const stored = checked.lessonCheck;
  const at = new Date(stored.createdAt).getTime();
  const then = new Set(judged.map((r) => r.lessonId));
  const results = [...judged, ...counted.results];
  return {
    ...base,
    aiChecked: true,
    check: { results, answers: stored.answers, model: stored.model, docId: checked.id, title: checked.title },
    followed: lessonsFollowed(results),
    outdated: partsFingerprint(checked.speakers?.parts ?? []) !== stored.partsKey,
    // With no lesson left for the model there is nothing to check again.
    lessonsChanged: aiLessons.length > 0 && (aiLessons.length !== then.size || aiLessons.some((l) => !then.has(l.id) || l.updatedAt.getTime() > at)),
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

/**
 * Every checked call, newest interview first; one row per interview (its newest
 * check). A call no model checked still shows when a counted lesson applies to
 * it. For one job when roleId is given.
 */
export function callLessonScores(db: AppDatabase, roleId?: string): CallLessonScore[] {
  const countLessons = listLessons(db).filter(isCounted);
  const countedIds = new Set(countLessons.map((l) => l.id));
  const lists = countLessons.length ? getWordLists(db) : EMPTY_LISTS;
  const rows = db
    .select({
      roundId: interviewRounds.id,
      roleId: interviewRounds.roleId,
      round: interviewRounds.name,
      date: interviewRounds.date,
      job: roles.title,
      company: companies.name,
      check: sourceDocuments.lessonCheck,
      speakers: sourceDocuments.speakers,
    })
    .from(sourceDocuments)
    .innerJoin(interviewRounds, eq(sourceDocuments.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(
      and(
        eq(sourceDocuments.kind, "transcript"),
        countLessons.length ? or(isNotNull(sourceDocuments.lessonCheck), isNotNull(sourceDocuments.speakers)) : isNotNull(sourceDocuments.lessonCheck),
        roleId ? eq(interviewRounds.roleId, roleId) : undefined,
      ),
    )
    .orderBy(desc(interviewRounds.date))
    .all();
  const byRound = new Map<string, typeof rows>();
  for (const r of rows) byRound.set(r.roundId, [...(byRound.get(r.roundId) ?? []), r]);
  return [...byRound.values()].flatMap((docs) => {
    const first = docs[0];
    if (!first) return [];
    const newest = docs.reduce<(typeof docs)[number] | null>((best, d) => (d.check && d.check.createdAt > (best?.check?.createdAt ?? "") ? d : best), null);
    const results = [
      ...(newest?.check ? judgedResults(newest.check, countedIds) : []),
      ...countedResults(countLessons, countingDoc(docs)?.speakers, lists).results,
    ];
    if (!results.length) return [];
    return [{ roundId: first.roundId, roleId: first.roleId, round: first.round, date: first.date, job: first.job, company: first.company, followed: lessonsFollowed(results), results }];
  });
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
