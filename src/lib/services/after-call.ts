import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { readOwnQuestions } from "../ai/own-questions";
import type { AppDatabase } from "../db/client";
import { askedBack, askQuestions, type CouldHaveAsked, interviewers, interviewRounds, type QuestionMatch, roundInterviewers, sourceDocuments, type StoredExtraction } from "../db/schema";
import { minutesOf } from "../ingest/transcript-sections";
import { transcriptTimes } from "../ingest/transcript-times";
import type { CallLength } from "../jobs/call-length";
import { askLines } from "../jobs/run-of-show";
import { getSheet } from "./cheat-sheets";
import type { RecapQuestion } from "./round-prep";
import { normalizeText, textSimilarity } from "./similar";
import { callLength, plannedRunOfShow, transcriptShow } from "./transcript-sections";

/*
 * What the interview page shows once the call is over: the questions the
 * candidate asked (from the transcript) beside the ones they prepared, the
 * questions the interviewer asked beside the ones expected, how long the call
 * ran, and whether the Live view was used.
 */

/** A question asked in the call counts as the prepared or likely one at or above this likeness. */
export const SAME_QUESTION_THRESHOLD = 0.5;

// ── The candidate's own questions, from the transcript ──────────────────────

/** The questions to ask on an interview: the user's list, else the cheat sheet's. */
export function preparedAsks(db: AppDatabase, roundId: string): string[] {
  const row = db.select({ ask: interviewRounds.askQuestions }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (row?.ask) return row.ask;
  return askLines((getSheet(db, roundId)?.content.sections.ask ?? []).map((it) => it.text || it.label).join("\n"));
}

function bestMatch<T>(text: string, items: readonly T[], textOf: (item: T) => string): { item: T; score: number } | null {
  const key = normalizeText(text);
  let best: { item: T; score: number } | null = null;
  for (const item of items) {
    const other = textOf(item);
    const score = normalizeText(other) === key && key ? 1 : textSimilarity(text, other);
    if (score >= SAME_QUESTION_THRESHOLD && (!best || score > best.score)) best = { item, score };
  }
  return best;
}

/**
 * Files what an extraction found about the candidate's own questions under
 * the transcript's interview: each question they asked becomes an asked-back
 * row (under the prepared question it matches, when there is one), and the
 * questions they could have asked replace the earlier suggestions. Rows the
 * user ticked or wrote themselves are kept; only an empty answer is filled.
 * Returns how many asked questions were recorded.
 */
export function recordTranscriptAsks(db: AppDatabase, roundId: string, extraction: Pick<StoredExtraction, "candidateQuestions" | "couldHaveAsked">): number {
  const asked = extraction.candidateQuestions ?? [];
  const prepared = preparedAsks(db, roundId);
  return db.transaction((tx) => {
    tx.delete(askedBack).where(and(eq(askedBack.roundId, roundId), eq(askedBack.origin, "transcript"))).run();
    const mine = new Map(tx.select().from(askedBack).where(eq(askedBack.roundId, roundId)).all().map((r) => [r.questionKey, r]));
    const lib = new Map(tx.select({ id: askQuestions.id, text: askQuestions.text }).from(askQuestions).all().map((l) => [normalizeText(l.text), l.id]));
    const used = new Set<string>();
    let recorded = 0;
    for (const q of asked) {
      const match = bestMatch(q.question, prepared, (p) => p);
      const question = match?.item ?? q.question;
      const key = normalizeText(question);
      if (!key || used.has(key)) continue;
      used.add(key);
      recorded += 1;
      const askedAs = normalizeText(q.question) === key ? null : q.question;
      const existing = mine.get(key);
      if (existing) {
        tx.update(askedBack)
          .set({ answer: existing.answer || q.answer || null, askedAs, answeredBy: q.answeredBy })
          .where(eq(askedBack.id, existing.id))
          .run();
        continue;
      }
      tx.insert(askedBack)
        .values({ roundId, question, questionKey: key, answer: q.answer || null, askQuestionId: lib.get(key) ?? null, origin: "transcript", askedAs, answeredBy: q.answeredBy })
        .run();
    }
    const could: CouldHaveAsked[] = (extraction.couldHaveAsked ?? []).filter((c) => !bestMatch(c.question, [...prepared, ...asked.map((a) => a.question)], (p) => p));
    tx.update(interviewRounds).set({ couldHaveAsked: could.length ? could : null }).where(eq(interviewRounds.id, roundId)).run();
    return recorded;
  });
}

/**
 * Has Claude read the interview's transcripts and notes for the questions the
 * user asked and could have asked, for a transcript whose extraction did not
 * return them (extracted before it did, or already reviewed). Returns how many
 * asked questions it found.
 */
export async function readRoundOwnQuestions(db: AppDatabase, client: ClaudeClient, roundId: string): Promise<number> {
  const round = db.select({ name: interviewRounds.name }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) throw new Error("That interview no longer exists.");
  const documents = db
    .select({ title: sourceDocuments.title, text: sourceDocuments.parsedText, kind: sourceDocuments.kind })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.roundId, roundId))
    .orderBy(asc(sourceDocuments.createdAt))
    .all()
    .flatMap((d) => ((d.kind === "transcript" || d.kind === "notes") && d.text?.trim() ? [{ title: d.title, text: d.text }] : []));
  if (!documents.length) throw new Error("Attach this interview's transcript or notes first.");
  const people = db
    .select({ name: interviewers.name, role: interviewers.interviewRole })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(eq(roundInterviewers.roundId, roundId))
    .all();
  const found = await readOwnQuestions(client, {
    roundName: round.name,
    interviewers: people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)),
    prepared: preparedAsks(db, roundId),
    documents,
  });
  return recordTranscriptAsks(db, roundId, found);
}

/** The questions the transcript suggests the user could have asked, minus ones saved to the library since. */
export function couldHaveAskedFor(db: AppDatabase, roundId: string): (CouldHaveAsked & { inLibrary: boolean })[] {
  const row = db.select({ could: interviewRounds.couldHaveAsked }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!row?.could?.length) return [];
  const lib = new Set(db.select({ text: askQuestions.text }).from(askQuestions).all().map((l) => normalizeText(l.text)));
  return row.could.map((c) => ({ ...c, inLibrary: lib.has(normalizeText(c.question)) }));
}

// ── Likely questions beside the ones asked ──────────────────────────────────

export type MatchLevel = "same" | "similar" | "attached";

export interface BeforeQuestion {
  key: string;
  question: string;
  questionId: string | null;
}

export interface AskedMatch {
  asked: RecapQuestion;
  level: MatchLevel;
  /** 0 to 1; 1 for the same question or one attached by hand. */
  score: number;
}

export interface QuestionComparison<B extends BeforeQuestion = BeforeQuestion> {
  /** Every likely question, in its own order, with the asked questions that match it. */
  rows: { before: B; asked: AskedMatch[] }[];
  /** Asked in the call and not one of the likely questions. */
  unexpected: RecapQuestion[];
  /** Likely questions that came up. */
  cameUp: number;
}

/**
 * Sets the questions asked in the call beside the likely ones from before it.
 * A pairing the user made by hand wins; otherwise an asked question goes to
 * the likely question it is (same bank question or wording) or most resembles.
 */
export function compareQuestions<B extends BeforeQuestion>(before: readonly B[], asked: readonly RecapQuestion[], manual: readonly QuestionMatch[] = []): QuestionComparison<B> {
  const rows = before.map((b) => ({ before: b, asked: [] as AskedMatch[] }));
  const byText = new Map(rows.map((r) => [normalizeText(r.before.question), r]));
  const byId = new Map(rows.flatMap((r) => (r.before.questionId ? [[r.before.questionId, r] as const] : [])));
  const pinned = new Map(manual.map((m) => [m.askedId, m.before]));
  const unexpected: RecapQuestion[] = [];
  for (const q of asked) {
    if (pinned.has(q.questionId)) {
      const key = pinned.get(q.questionId);
      const row = key ? byText.get(key) : undefined;
      if (row) row.asked.push({ asked: q, level: "attached", score: 1 });
      else unexpected.push(q);
      continue;
    }
    const exact = byId.get(q.questionId) ?? byText.get(normalizeText(q.text));
    if (exact) {
      exact.asked.push({ asked: q, level: "same", score: 1 });
      continue;
    }
    const like = bestMatch(q.text, rows, (r) => r.before.question);
    if (like) like.item.asked.push({ asked: q, level: like.score >= 1 ? "same" : "similar", score: like.score });
    else unexpected.push(q);
  }
  return { rows, unexpected, cameUp: rows.filter((r) => r.asked.length).length };
}

export function questionMatchesFor(db: AppDatabase, roundId: string): QuestionMatch[] {
  return db.select({ m: interviewRounds.questionMatches }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()?.m ?? [];
}

/**
 * Attaches a question asked in the call to a likely question (by its
 * wording), or with `before` null marks it as not one of them. `undefined`
 * forgets the user's choice, so the wording decides again.
 */
export function setQuestionMatch(db: AppDatabase, roleId: string, roundId: string, askedId: string, before: string | null | undefined): void {
  const row = db
    .select({ m: interviewRounds.questionMatches })
    .from(interviewRounds)
    .where(and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId)))
    .get();
  if (!row) throw new Error("That interview was not found for this job.");
  if (!askedId || askedId.length > 100) throw new Error("Pick a question first.");
  const rest = (row.m ?? []).filter((m) => m.askedId !== askedId);
  const key = typeof before === "string" ? normalizeText(before).slice(0, 600) : before;
  if (key === "") throw new Error("Pick the likely question to attach it to.");
  const next = key === undefined ? rest : [...rest, { askedId, before: key }];
  db.update(interviewRounds).set({ questionMatches: next.length ? next.slice(-200) : null }).where(eq(interviewRounds.id, roundId)).run();
}

// ── Live view use ───────────────────────────────────────────────────────────

/** Notes that the Live view's timer was started for this interview; the first start is the one kept. */
export function markLiveUsed(db: AppDatabase, roleId: string, roundId: string, now: Date = new Date()): void {
  db.update(interviewRounds)
    .set({ liveUsedAt: now })
    .where(and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId), isNull(interviewRounds.liveUsedAt)))
    .run();
}

export interface LiveUse {
  used: boolean;
  /** When the timer was first started. */
  startedAt: Date | null;
  /** When notes were last typed on the Live view. */
  notesAt: Date | null;
}

export function liveUse(db: AppDatabase, roundId: string): LiveUse {
  const row = db
    .select({ usedAt: interviewRounds.liveUsedAt, notesAt: interviewRounds.liveNotesAt })
    .from(interviewRounds)
    .where(eq(interviewRounds.id, roundId))
    .get();
  return { used: Boolean(row?.usedAt || row?.notesAt), startedAt: row?.usedAt ?? null, notesAt: row?.notesAt ?? null };
}

// ── How long the call ran ───────────────────────────────────────────────────

export interface CallTiming {
  /** Minutes the call lasted, from its longest transcript. */
  actualMinutes: number;
  /** Times came from a recording rather than the word count. */
  exact: boolean;
  /** The length it is measured against; null when none is booked or planned. */
  call: CallLength | null;
  /** Minutes past that length; negative when it ended early. Null with no length. */
  overMinutes: number | null;
}

/** How long the call ran against its booked length. Null until a transcript with speaker parts is attached. */
export function callTiming(db: AppDatabase, roundId: string): CallTiming | null {
  const docs = db
    .select({ id: sourceDocuments.id, title: sourceDocuments.title, speakers: sourceDocuments.speakers, sections: sourceDocuments.sections })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.roundId, roundId), eq(sourceDocuments.kind, "transcript"), isNotNull(sourceDocuments.speakers)))
    .orderBy(asc(sourceDocuments.createdAt))
    .all();
  const call = callLength(db, roundId);
  const { planned } = plannedRunOfShow(db, roundId);
  let best: { minutes: number; exact: boolean } | null = null;
  for (const doc of docs) {
    const parts = doc.speakers?.parts ?? [];
    if (!parts.length) continue;
    const times = transcriptTimes(parts);
    const show = doc.sections ? transcriptShow(doc, planned, call) : null;
    const minutes = show?.actualMinutes || minutesOf(times.startMs.at(-1) ?? 0);
    if (minutes > 0 && (!best || minutes > best.minutes)) best = { minutes, exact: times.exact };
  }
  if (!best) return null;
  return { actualMinutes: best.minutes, exact: best.exact, call, overMinutes: call ? best.minutes - call.minutes : null };
}
