import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { askedTogether, attempts, practiceSessions, questions, questionSources, sourceDocuments } from "../db/schema";
import { roundNumbers } from "./bank";

/*
 * Questions asked together: an interviewer asks two or three things in one
 * breath and the user answers them in one reply. The import files that reply
 * under one of the questions, so the others look unanswered. Linking their
 * askings in that interview shows the one answer on every question, while
 * each question stays its own row in the bank and is practiced on its own.
 *
 * The link is on the asking (question_sources), not the question: asked alone
 * in another interview, the question is not linked there. Nothing is copied
 * or moved, so unlinking puts everything back as it was.
 */

/** Where an asking happened: "round:<id>" for an interview on a job, else "doc:<id>" for a transcript not filed with one. */
export type InterviewKey = `round:${string}` | `doc:${string}`;

/** How far the bank looks past unanswered neighbors for the answer they may share. */
const SUGGESTION_REACH = 3;

interface DocInfo {
  roundId: string | null;
  title: string;
}

interface Asking {
  id: string;
  questionId: string;
  sourceDocId: string | null;
  roundId: string | null;
  askedTogetherId: string | null;
  notTogether: boolean;
  /** Where in its transcript it was asked (1 = first), when known. */
  askedOrder: number | null;
  /** Insertion order, for askings saved before the order was recorded. */
  seq: number;
}

/** An answer the user gave in one interview, saved under one of the questions. */
export interface SharedAnswer {
  attemptId: string;
  /** The question the answer is saved under (where its score is). */
  questionId: string;
  text: string;
  score: number | null;
  createdAt: Date;
  sourceDocId: string | null;
}

export interface TogetherGroup {
  id: string;
  key: InterviewKey;
  /** Such as "Round 2 · Hiring manager interview" or a transcript's title. */
  label: string;
  roleId: string | null;
  roundId: string | null;
  /** Every question in the group, in the order asked. */
  questions: { id: string; text: string }[];
  /** What the user said to the group in that interview, on whichever question it is saved under. */
  answers: SharedAnswer[];
}

/** A question from a transcript with no answer of its own, next to one that has an answer. */
export interface TogetherSuggestion {
  /** The unanswered asking. */
  sourceId: string;
  /** The answered neighbor's asking, which the link joins. */
  withSourceId: string;
  withQuestionId: string;
  withText: string;
  key: InterviewKey;
  label: string;
}

function loadDocs(db: DbExecutor): Map<string, DocInfo> {
  return new Map(db.select({ id: sourceDocuments.id, roundId: sourceDocuments.roundId, title: sourceDocuments.title }).from(sourceDocuments).all().map((d) => [d.id, { roundId: d.roundId, title: d.title }]));
}

function loadAskings(db: DbExecutor, where?: ReturnType<typeof eq>): Asking[] {
  const q = db
    .select({
      id: questionSources.id,
      questionId: questionSources.questionId,
      sourceDocId: questionSources.sourceDocId,
      roundId: questionSources.roundId,
      askedTogetherId: questionSources.askedTogetherId,
      notTogether: questionSources.notTogether,
      askedOrder: questionSources.askedOrder,
      seq: sql<number>`${questionSources}.rowid`,
    })
    .from(questionSources);
  return (where ? q.where(where) : q).orderBy(asc(questionSources.createdAt), sql`${questionSources}.rowid`).all();
}

/** The interview an asking belongs to, or null when it has none (a playbook line or a hand tag without a round). */
export function askingKey(a: Pick<Asking, "sourceDocId" | "roundId">, docs: ReadonlyMap<string, DocInfo>): InterviewKey | null {
  const doc = a.sourceDocId ? docs.get(a.sourceDocId) : undefined;
  const roundId = doc?.roundId ?? a.roundId;
  if (roundId) return `round:${roundId}`;
  return a.sourceDocId ? `doc:${a.sourceDocId}` : null;
}

/** Labels for interview keys: the round's number and name on its job, else the transcript's title. */
function keyLabeler(db: DbExecutor, docs: ReadonlyMap<string, DocInfo>) {
  const rounds = roundNumbers(db);
  return (key: InterviewKey): { label: string; roleId: string | null; roundId: string | null } => {
    const [kind, id] = key.split(":", 2) as ["round" | "doc", string];
    if (kind === "round") {
      const r = rounds.get(id);
      return r ? { label: `Round ${r.number} · ${r.name}`, roleId: r.roleId, roundId: r.roundId } : { label: "An interview", roleId: null, roundId: id };
    }
    return { label: docs.get(id)?.title ?? "A transcript", roleId: null, roundId: null };
  };
}

/** Interview answers (import sessions), each with the key of the interview its transcript belongs to. */
function interviewAnswers(db: DbExecutor, docs: ReadonlyMap<string, DocInfo>, questionIds?: readonly string[]): (SharedAnswer & { key: InterviewKey })[] {
  const sessionDoc = new Map<string, string>();
  for (const s of db.select({ id: practiceSessions.id, filters: practiceSessions.filters }).from(practiceSessions).where(eq(practiceSessions.mode, "import")).all()) {
    if (typeof s.filters.sourceDocId === "string") sessionDoc.set(s.id, s.filters.sourceDocId);
  }
  if (!sessionDoc.size || (questionIds && !questionIds.length)) return [];
  const rows = db
    .select({ id: attempts.id, questionId: attempts.questionId, sessionId: attempts.sessionId, transcript: attempts.transcript, score: attempts.overallScore, createdAt: attempts.createdAt })
    .from(attempts)
    .where(
      questionIds
        ? and(inArray(attempts.sessionId, [...sessionDoc.keys()]), inArray(attempts.questionId, [...questionIds]), isNotNull(attempts.transcript))
        : and(inArray(attempts.sessionId, [...sessionDoc.keys()]), isNotNull(attempts.transcript)),
    )
    .orderBy(asc(attempts.createdAt))
    .all();
  const out: (SharedAnswer & { key: InterviewKey })[] = [];
  for (const a of rows) {
    const text = a.transcript?.trim();
    const docId = sessionDoc.get(a.sessionId as string);
    if (!text || !docId) continue;
    const key = askingKey({ sourceDocId: docId, roundId: null }, docs);
    if (!key) continue;
    out.push({ attemptId: a.id, questionId: a.questionId, text, score: a.score ?? null, createdAt: a.createdAt, sourceDocId: docId, key });
  }
  return out;
}

/** Every group of questions asked together, by the id of each question in it. A question can sit in several groups (one per interview). */
export function askedTogetherByQuestion(db: DbExecutor): Map<string, TogetherGroup[]> {
  const docs = loadDocs(db);
  const linked = loadAskings(db).filter((a) => a.askedTogetherId);
  const byGroup = new Map<string, Asking[]>();
  for (const a of linked) byGroup.set(a.askedTogetherId as string, [...(byGroup.get(a.askedTogetherId as string) ?? []), a]);

  const memberIds = [...new Set(linked.map((a) => a.questionId))];
  const texts = new Map(memberIds.length ? db.select({ id: questions.id, text: questions.text }).from(questions).where(inArray(questions.id, memberIds)).all().map((q) => [q.id, q.text]) : []);
  const answers = interviewAnswers(db, docs, memberIds);
  const label = keyLabeler(db, docs);

  const out = new Map<string, TogetherGroup[]>();
  for (const [groupId, members] of byGroup) {
    const qIds = [...new Set(members.map((m) => m.questionId))];
    // A group needs two questions: linking two wordings as one question can leave one behind.
    if (qIds.length < 2) continue;
    const key = askingKey(members[0] as Asking, docs);
    if (!key) continue;
    const group: TogetherGroup = {
      id: groupId,
      key,
      ...label(key),
      questions: qIds.map((id) => ({ id, text: texts.get(id) ?? "" })),
      answers: answers.filter((a) => a.key === key && qIds.includes(a.questionId)).map(({ key: _key, ...a }) => a),
    };
    for (const id of qIds) out.set(id, [...(out.get(id) ?? []), group]);
  }
  return out;
}

/** The interviews each question was asked in, by question id, with a label for each, for the bank's "Asked together" picker. */
export function togetherChoices(db: DbExecutor): { keys: Record<string, InterviewKey[]>; labels: Record<string, string> } {
  const docs = loadDocs(db);
  const label = keyLabeler(db, docs);
  const keys: Record<string, InterviewKey[]> = {};
  const labels: Record<string, string> = {};
  for (const a of loadAskings(db)) {
    const key = askingKey(a, docs);
    if (!key) continue;
    const list = (keys[a.questionId] ??= []);
    if (!list.includes(key)) list.push(key);
    labels[key] ??= label(key).label;
  }
  return { keys, labels };
}

export const linkTogetherSchema = z.object({
  questionIds: z.array(z.string().min(1)).min(2, "Tick at least two questions asked together.").max(20, "Link at most 20 questions at a time."),
  key: z.string().regex(/^(round|doc):.+$/, "Pick the interview they were asked in."),
});

/**
 * Links the askings of these questions in one interview as asked together.
 * Groups they already belong to in that interview are joined into one.
 * Returns the group's id.
 */
export function linkAskedTogether(db: AppDatabase, input: z.input<typeof linkTogetherSchema>): string {
  const v = linkTogetherSchema.parse(input);
  return db.transaction((tx) => {
    const docs = loadDocs(tx);
    const ids = [...new Set(v.questionIds)];
    const live = tx.select({ id: questions.id }).from(questions).where(and(inArray(questions.id, ids), sql`${questions.canonicalId} is null`)).all();
    if (live.length !== ids.length) throw new Error("One of those questions is no longer in the bank.");
    const askings = loadAskings(tx).filter((a) => ids.includes(a.questionId) && askingKey(a, docs) === v.key);
    const missing = ids.filter((id) => !askings.some((a) => a.questionId === id));
    if (missing.length) throw new Error("Every question has to have been asked in that interview. Tag the missing ones with its round first (Tag selected).");
    return joinAskings(tx, askings);
  });
}

/** Puts askings in one group, joining any groups they already belong to. */
function joinAskings(tx: DbExecutor, askings: readonly Asking[]): string {
  const existing = [...new Set(askings.map((a) => a.askedTogetherId).filter((g): g is string => Boolean(g)))];
  const groupId = existing[0] ?? tx.insert(askedTogether).values({}).returning({ id: askedTogether.id }).get().id;
  const others = existing.slice(1);
  if (others.length) {
    tx.update(questionSources).set({ askedTogetherId: groupId }).where(inArray(questionSources.askedTogetherId, others)).run();
    tx.delete(askedTogether).where(inArray(askedTogether.id, others)).run();
  }
  tx.update(questionSources)
    .set({ askedTogetherId: groupId, notTogether: false })
    .where(inArray(questionSources.id, askings.map((a) => a.id)))
    .run();
  return groupId;
}

/** Takes one question out of a group. A group left with one question is removed. */
export function unlinkAskedTogether(db: AppDatabase, questionId: string, groupId: string): void {
  db.transaction((tx) => {
    tx.update(questionSources)
      .set({ askedTogetherId: null })
      .where(and(eq(questionSources.questionId, questionId), eq(questionSources.askedTogetherId, groupId)))
      .run();
    const left = new Set(tx.select({ q: questionSources.questionId }).from(questionSources).where(eq(questionSources.askedTogetherId, groupId)).all().map((r) => r.q));
    if (left.size < 2) {
      tx.update(questionSources).set({ askedTogetherId: null }).where(eq(questionSources.askedTogetherId, groupId)).run();
      tx.delete(askedTogether).where(eq(askedTogether.id, groupId)).run();
    }
  });
}

/**
 * Questions from a transcript with no answer of their own whose answered
 * neighbor (the next one asked, else the one before) may have answered them
 * too. The bank shows these as "Possibly asked together", by question id.
 */
export function togetherSuggestions(db: DbExecutor): Map<string, TogetherSuggestion> {
  const docs = loadDocs(db);
  const askings = loadAskings(db).filter((a) => a.sourceDocId);
  if (!askings.length) return new Map();
  const answered = new Set(interviewAnswers(db, docs).map((a) => `${a.sourceDocId}:${a.questionId}`));
  const has = (a: Asking) => answered.has(`${a.sourceDocId}:${a.questionId}`);
  const byDoc = new Map<string, Asking[]>();
  for (const a of askings) byDoc.set(a.sourceDocId as string, [...(byDoc.get(a.sourceDocId as string) ?? []), a]);

  const qIds = [...new Set(askings.map((a) => a.questionId))];
  const texts = new Map(db.select({ id: questions.id, text: questions.text }).from(questions).where(inArray(questions.id, qIds)).all().map((q) => [q.id, q.text]));
  const label = keyLabeler(db, docs);
  const out = new Map<string, TogetherSuggestion>();
  for (const list of byDoc.values()) {
    list.sort((a, b) => (a.askedOrder ?? Number.MAX_SAFE_INTEGER) - (b.askedOrder ?? Number.MAX_SAFE_INTEGER) || a.seq - b.seq);
    list.forEach((a, i) => {
      if (a.notTogether || has(a) || out.has(a.questionId)) return;
      const neighbor = findAnswered(list, i, 1, has) ?? findAnswered(list, i, -1, has);
      if (!neighbor || neighbor.questionId === a.questionId) return;
      if (a.askedTogetherId && a.askedTogetherId === neighbor.askedTogetherId) return;
      const key = askingKey(a, docs);
      if (!key) return;
      out.set(a.questionId, { sourceId: a.id, withSourceId: neighbor.id, withQuestionId: neighbor.questionId, withText: texts.get(neighbor.questionId) ?? "", key, label: label(key).label });
    });
  }
  return out;
}

function findAnswered(list: readonly Asking[], from: number, step: 1 | -1, has: (a: Asking) => boolean): Asking | undefined {
  for (let n = 1; n <= SUGGESTION_REACH; n += 1) {
    const a = list[from + step * n];
    if (!a) return undefined;
    if (has(a)) return a;
    // Looking back, only the question right before counts: an earlier answer belongs to an earlier exchange.
    if (step === -1) return undefined;
  }
  return undefined;
}

/** Accepts a "Possibly asked together" suggestion: the unanswered asking joins its answered neighbor. */
export function acceptSuggestion(db: AppDatabase, sourceId: string, withSourceId: string): string {
  return db.transaction((tx) => {
    const docs = loadDocs(tx);
    const pair = loadAskings(tx).filter((a) => a.id === sourceId || a.id === withSourceId);
    if (pair.length !== 2) throw new Error("That suggestion is out of date. Reload the page.");
    const [a, b] = pair as [Asking, Asking];
    if (askingKey(a, docs) !== askingKey(b, docs)) throw new Error("Those two were asked in different interviews.");
    if (a.questionId === b.questionId) throw new Error("That is one question already.");
    return joinAskings(tx, pair);
  });
}

/** Turns down a suggestion: this asking is not part of its neighbor's question, and the bank stops offering it. */
export function dismissSuggestion(db: AppDatabase, sourceId: string): void {
  db.update(questionSources).set({ notTogether: true }).where(eq(questionSources.id, sourceId)).run();
}
