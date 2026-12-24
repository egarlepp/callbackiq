import { jobBriefText } from "./job-prep";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { AiError, type ClaudeClient } from "../ai/client";
import { decideFollowUp, decideInterrupt, writeDebrief, type DebriefTurn } from "../ai/mock-interview";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  attempts,
  companies,
  DEFAULT_METHODOLOGY,
  METHODOLOGIES,
  MOCK_PRESSURES,
  practiceSessions,
  questions,
  roles,
  type Methodology,
  type MockCutInReason,
  type MockDebrief,
  type MockPlan,
  type MockPressure,
  type QuestionCategory,
} from "../db/schema";
import type { Rubric } from "../rubrics";
import {
  candidatesFor,
  isCalibrated,
  nextAttemptNo,
  pickWeight,
  PracticeError,
  scorePracticeAttempt,
  skipAttempt,
  type PickCandidate,
} from "./practice";

/*
 * Mock interview: a fixed plan of 5 to 8 questions shaped like a real
 * interview (an opener, the core, a curveball, a closing question), read out
 * one at a time. After each main answer Claude decides whether an interviewer
 * would follow up: once with a standard interviewer, up to twice with a probing
 * or tough one, who also may cut into an answer. Nothing is scored until the end, so the interview
 * keeps its pace; then every answer is scored against its rubric and a debrief
 * reads the whole conversation. Nothing here logs question or answer text.
 */

export type MockErrorCode = "TOO_FEW_QUESTIONS" | "NOT_MOCK" | "MOCK_ENDED" | "NOTHING_ANSWERED";

const MESSAGES: Record<MockErrorCode, string> = {
  TOO_FEW_QUESTIONS: "A mock interview needs at least three questions in your bank for this choice. Import a transcript or target a job first.",
  NOT_MOCK: "That mock interview no longer exists.",
  MOCK_ENDED: "That mock interview has ended.",
  NOTHING_ANSWERED: "Answer at least one question before asking for the debrief.",
};

export class MockError extends Error {
  readonly code: MockErrorCode;
  constructor(code: MockErrorCode) {
    super(MESSAGES[code]);
    this.name = "MockError";
    this.code = code;
  }
}

export const MOCK_MIN_LENGTH = 5;
export const MOCK_MAX_LENGTH = 8;
/** How many follow-ups at most, for a given number of planned questions. */
export const followUpBudget = (length: number, pressure: MockPressure = "standard") =>
  pressure === "standard" ? Math.min(3, Math.ceil(length / 2)) : Math.min(8, length);
/** How many times in a row one answer can be followed up. */
export const followUpChain = (pressure: MockPressure = "standard") => (pressure === "standard" ? 1 : 2);
/** How many times a tough interviewer may cut in. */
export const cutInBudget = (plan: MockPlan) => (plan.pressure !== "tough" || plan.maxFollowUps === 0 ? 0 : plan.questionIds.length > 6 ? 3 : 2);

/** The interview moves on rather than wait longer than this for a follow-up. */
export const FOLLOW_UP_DEADLINE_MS = 12_000;
/** A decision to cut in is stale after this. */
export const INTERRUPT_DEADLINE_MS = 8_000;
/** Seconds past the answer's limit before the interviewer cuts in on time alone. */
export const TIME_CUT_IN_GRACE_SECONDS = 15;

export const startMockSchema = z.object({
  methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
  length: z.coerce.number().int().min(MOCK_MIN_LENGTH).max(MOCK_MAX_LENGTH).default(6),
  /** Interview for one targeted role: only questions rated relevant to it. */
  targetRoleId: z.string().uuid().optional(),
  followUps: z.boolean().default(true),
  pressure: z.enum(MOCK_PRESSURES).default("standard"),
});

// ── Planning ────────────────────────────────────────────────────────────────

export interface PlanCandidate extends PickCandidate {
  category: QuestionCategory;
  competencies: readonly string[];
}

const CORE: ReadonlySet<QuestionCategory> = new Set(["behavioral", "technical", "situational"]);

function weightedTake(pool: PlanCandidate[], now: Date, rng: () => number, bias: (c: PlanCandidate) => number = () => 1): PlanCandidate | null {
  if (pool.length === 0) return null;
  const weights = pool.map((c) => pickWeight(c, now) * bias(c));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  let index = pool.length - 1;
  for (let i = 0; i < pool.length; i += 1) {
    r -= weights[i] ?? 0;
    if (r < 0) {
      index = i;
      break;
    }
  }
  const [picked] = pool.splice(index, 1);
  return picked ?? null;
}

/**
 * Orders a mock like a real interview: a motivation opener, core questions
 * spread across competencies, at most one curveball near the end, and a
 * closing question last. Slots with no question of that kind are filled from
 * the core. Within each slot the practice picker's weights apply, so weak,
 * due and unseen questions come up more. `rng` is injectable for tests.
 */
export function planMock(candidates: readonly PlanCandidate[], length: number, now: Date, rng: () => number = Math.random): string[] {
  const pool = [...candidates];
  const take = (filter: (c: PlanCandidate) => boolean, bias?: (c: PlanCandidate) => number) => {
    const sub = pool.filter(filter);
    const picked = weightedTake(sub, now, rng, bias);
    if (picked) pool.splice(pool.indexOf(picked), 1);
    return picked;
  };

  const opener = take((c) => c.category === "motivation");
  const closing = take((c) => c.category === "closing");
  const curveball = length >= 6 ? take((c) => c.category === "curveball") : null;
  const fixed = [opener, curveball, closing].filter(Boolean).length;

  const covered = new Set<string>();
  const core: PlanCandidate[] = [];
  const norm = (s: string) => s.trim().toLowerCase();
  // A question that only tests competencies already asked about is less likely to come up.
  const spread = (c: PlanCandidate) => (c.competencies.length && c.competencies.every((x) => covered.has(norm(x))) ? 0.35 : 1);
  while (core.length < length - fixed) {
    const next = take((c) => CORE.has(c.category), spread) ?? take(() => true, spread);
    if (!next) break;
    core.push(next);
    for (const x of next.competencies) covered.add(norm(x));
  }
  return [opener, ...core, curveball, closing].filter((c): c is PlanCandidate => Boolean(c)).map((c) => c.questionId);
}

export function startMock(db: AppDatabase, input: z.input<typeof startMockSchema>, opts: { now?: Date; rng?: () => number } = {}): string {
  const data = startMockSchema.parse(input);
  const filters = data.targetRoleId ? { targetRoleId: data.targetRoleId } : {};
  const pool = candidatesFor(db, filters, new Set());
  const meta = new Map(
    (pool.length
      ? db
          .select({ id: questions.id, category: questions.category, competencies: questions.competencies })
          .from(questions)
          .where(inArray(questions.id, pool.map((p) => p.questionId)))
          .all()
      : []
    ).map((q) => [q.id, q]),
  );
  const candidates: PlanCandidate[] = pool.flatMap((p) => {
    const q = meta.get(p.questionId);
    return q ? [{ ...p, category: q.category, competencies: q.competencies }] : [];
  });
  const questionIds = planMock(candidates, data.length, opts.now ?? new Date(), opts.rng);
  if (questionIds.length < 3) throw new MockError("TOO_FEW_QUESTIONS");
  const plan: MockPlan = { questionIds, maxFollowUps: data.followUps ? followUpBudget(questionIds.length, data.pressure) : 0, pressure: data.pressure };
  return db
    .insert(practiceSessions)
    .values({ mode: "mock", methodology: data.methodology, roleId: data.targetRoleId ?? null, filters, plan })
    .returning({ id: practiceSessions.id })
    .get().id;
}

// ── Running the interview ───────────────────────────────────────────────────

type SessionRow = typeof practiceSessions.$inferSelect;

function loadMock(db: DbExecutor, sessionId: string): SessionRow & { plan: MockPlan; methodology: Methodology } {
  const row = db
    .select()
    .from(practiceSessions)
    .where(and(eq(practiceSessions.id, sessionId), eq(practiceSessions.mode, "mock")))
    .get();
  if (!row?.plan) throw new MockError("NOT_MOCK");
  return { ...row, plan: row.plan, methodology: row.methodology ?? DEFAULT_METHODOLOGY };
}

function requireOpenMock(db: DbExecutor, sessionId: string) {
  const mock = loadMock(db, sessionId);
  if (mock.endedAt) throw new MockError("MOCK_ENDED");
  return mock;
}

export type MockTurn = { kind: "turn"; attemptId: string } | { kind: "finished" };

/**
 * The question being asked now: a pending follow-up or answer first, else the
 * next planned question, created on demand. "finished" once every planned
 * question has been answered or skipped.
 */
export function ensureMockTurn(db: AppDatabase, sessionId: string): MockTurn {
  const mock = requireOpenMock(db, sessionId);
  const open = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.sessionId, sessionId), eq(attempts.status, "pending")))
    .orderBy(desc(attempts.createdAt))
    .limit(1)
    .get();
  if (open) return { kind: "turn", attemptId: open.id };

  const asked = new Set(
    db
      .select({ questionId: attempts.questionId })
      .from(attempts)
      .where(and(eq(attempts.sessionId, sessionId), isNull(attempts.followUpOfAttemptId)))
      .all()
      .map((a) => a.questionId),
  );
  const nextId = mock.plan.questionIds.find((id) => !asked.has(id));
  if (!nextId) return { kind: "finished" };
  // A planned question deleted from the bank since the mock started is skipped over.
  if (!db.select({ id: questions.id }).from(questions).where(eq(questions.id, nextId)).get()) {
    mock.plan.questionIds = mock.plan.questionIds.filter((id) => id !== nextId);
    db.update(practiceSessions).set({ plan: mock.plan }).where(eq(practiceSessions.id, sessionId)).run();
    return ensureMockTurn(db, sessionId);
  }
  const attemptId = db
    .insert(attempts)
    .values({ questionId: nextId, sessionId, attemptNo: nextAttemptNo(db, nextId), methodology: mock.methodology, status: "pending" })
    .returning({ id: attempts.id })
    .get().id;
  return { kind: "turn", attemptId };
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export interface SubmitOutcome {
  followUp: boolean;
}

/** Lines for an answer that ran past its time. Fixed, so cutting in needs no AI call. */
const TIME_CUT_INS = [
  "Sorry, I have to stop you there, we're short on time. In one sentence, what was the result?",
  "Let me jump in, I want to get through a few more things. What's the one point you'd want me to remember?",
  "I'm going to cut you off there. Give me the short version: what did you do, and what changed?",
  "Hold on, that's a lot of detail. What was the outcome, in one line?",
] as const;

/** The same line each time for one answer, so the page and the saved follow-up agree. */
export function timeCutInLine(attemptId: string): string {
  const n = [...attemptId].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return TIME_CUT_INS[n % TIME_CUT_INS.length] ?? TIME_CUT_INS[0];
}

type AttemptRow = typeof attempts.$inferSelect;

function followUpsAsked(db: DbExecutor, sessionId: string): AttemptRow[] {
  return db
    .select()
    .from(attempts)
    .where(eq(attempts.sessionId, sessionId))
    .orderBy(asc(attempts.createdAt))
    .all()
    .filter((a) => a.followUpOfAttemptId !== null);
}

/** Whether the interviewer may cut into this answer: a tough interviewer, a planned question, and something left to spend. */
function canCutIn(db: DbExecutor, mock: { id: string; plan: MockPlan }, attempt: AttemptRow): boolean {
  if (attempt.status !== "pending" || attempt.followUpOfAttemptId) return false;
  const used = (mock.plan.cutIns ?? []).filter((c) => c.used).length;
  if (used >= cutInBudget(mock.plan)) return false;
  // Presenting a part, or asking them your questions, is not an answer to cut into.
  if (mock.plan.round?.promptIds.includes(attempt.questionId)) return false;
  const category = db.select({ c: questions.category }).from(questions).where(eq(questions.id, attempt.questionId)).get()?.c;
  if (!category || category === "closing") return false;
  return followUpsAsked(db, mock.id).length < mock.plan.maxFollowUps;
}

export interface CutInPlan {
  /** Seconds into the answer to ask the AI whether to cut in; null when the answer is too short for it. */
  checkAtSeconds: number | null;
  /** The line for running over, and when it is said. */
  time: { atSeconds: number; line: string };
}

/** When the interviewer may cut into this answer, given how long it should take; null when they won't. */
export function cutInPlan(db: AppDatabase, attemptId: string, limitSeconds: number): CutInPlan | null {
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt?.sessionId) return null;
  const mock = loadMock(db, attempt.sessionId);
  if (mock.endedAt || !canCutIn(db, mock, attempt)) return null;
  const checkAt = Math.min(60, Math.max(30, Math.round(limitSeconds * 0.4)));
  return {
    checkAtSeconds: checkAt <= limitSeconds * 0.75 ? checkAt : null,
    time: { atSeconds: limitSeconds + TIME_CUT_IN_GRACE_SECONDS, line: timeCutInLine(attemptId) },
  };
}

function updatePlan(db: DbExecutor, sessionId: string, change: (plan: MockPlan) => MockPlan): void {
  const plan = db.select({ plan: practiceSessions.plan }).from(practiceSessions).where(eq(practiceSessions.id, sessionId)).get()?.plan;
  if (plan) db.update(practiceSessions).set({ plan: change(plan) }).where(eq(practiceSessions.id, sessionId)).run();
}

/**
 * Asks whether the interviewer would cut into an answer still being given.
 * Returns the line to say, or null to let the candidate talk. The line is kept
 * on the plan and only counts once the answer is saved as cut short. A slow or
 * failed call means no interruption.
 */
export async function considerCutIn(
  ctx: UnlockedContext,
  client: ClaudeClient,
  attemptId: string,
  soFar: string,
  timing: { seconds: number; limitSeconds: number },
): Promise<string | null> {
  const { db } = ctx.database;
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt?.sessionId) throw new PracticeError("ATTEMPT_NOT_FOUND");
  const mock = requireOpenMock(db, attempt.sessionId);
  // Too little heard to judge: silence, or a transcript that failed.
  if (!canCutIn(db, mock, attempt) || wordCount(soFar) < 25) return null;
  const question = db.select({ text: questions.text }).from(questions).where(eq(questions.id, attempt.questionId)).get();
  if (!question) return null;
  let line: string | null;
  try {
    line = await decideInterrupt(client, {
      question: question.text,
      soFar: soFar.slice(0, 8_000),
      ...timing,
      round: roundContextLine(mock.plan),
      timeoutMs: INTERRUPT_DEADLINE_MS,
    });
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    return null;
  }
  // The answer may have been sent while the AI was deciding.
  const now = db.select({ status: attempts.status }).from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!line || now?.status !== "pending") return null;
  const offer = { attemptId, line, reason: "ai" as const, atSeconds: null, used: false };
  updatePlan(db, mock.id, (plan) => ({ ...plan, cutIns: [...(plan.cutIns ?? []).filter((c) => c.attemptId !== attemptId), offer] }));
  return line;
}

/** The interviewer cut this answer short: why, and how many seconds in. */
export interface CutInReport {
  reason: MockCutInReason;
  atSeconds: number | null;
}

/** Marks the cut-in as used and returns the interviewer's words, or null when it does not hold up. */
function acceptCutIn(db: AppDatabase, mock: { id: string; plan: MockPlan }, attempt: AttemptRow, report: CutInReport): string | null {
  if (!canCutIn(db, mock, attempt)) return null;
  const line = report.reason === "time" ? timeCutInLine(attempt.id) : mock.plan.cutIns?.find((c) => c.attemptId === attempt.id)?.line;
  if (!line) return null;
  const atSeconds = report.atSeconds !== null && Number.isFinite(report.atSeconds) ? Math.max(0, Math.round(report.atSeconds)) : null;
  updatePlan(db, mock.id, (plan) => ({
    ...plan,
    cutIns: [...(plan.cutIns ?? []).filter((c) => c.attemptId !== attempt.id), { attemptId: attempt.id, line, reason: report.reason, atSeconds, used: true }],
  }));
  return line;
}

/**
 * Saves an answer as given (the transcript, edited if the user changed it) and
 * asks the AI whether to follow up, unless the interviewer already cut in: then
 * what they said is the follow-up. A failed, slow or missing AI call simply
 * means no follow-up: the interview never stalls on it.
 */
export async function submitMockAnswer(
  ctx: UnlockedContext,
  client: ClaudeClient | null,
  attemptId: string,
  transcriptInput: string,
  opts: { cutIn?: CutInReport | null } = {},
): Promise<SubmitOutcome> {
  const { db } = ctx.database;
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt?.sessionId) throw new PracticeError("ATTEMPT_NOT_FOUND");
  const mock = requireOpenMock(db, attempt.sessionId);
  if (attempt.status !== "pending") throw new PracticeError("NOT_PENDING");
  const transcript = transcriptInput.replace(/\r\n/g, "\n").trim().slice(0, 20_000);
  if (wordCount(transcript) < 3) throw new PracticeError("EMPTY_TRANSCRIPT");
  const source = attempt.transcript === null ? "typed" : transcript === attempt.transcript.trim() ? (attempt.transcriptSource ?? "typed") : "edited";
  const cutInLine = opts.cutIn ? acceptCutIn(db, mock, attempt, opts.cutIn) : null;
  db.update(attempts).set({ transcript, transcriptSource: source, status: "answered" }).where(eq(attempts.id, attemptId)).run();

  const question = db.select().from(questions).where(eq(questions.id, attempt.questionId)).get();
  if (!question) return { followUp: false };
  // Every follow-up on one topic hangs off the planned question's answer, however many there are.
  const rootId = attempt.followUpOfAttemptId ?? attemptId;
  const ask = (text: string): SubmitOutcome => {
    db.transaction((tx) => {
      const questionId = tx
        .insert(questions)
        .values({ text, category: question.category, competencies: question.competencies, isSynthetic: true, mockFollowUp: true })
        .returning({ id: questions.id })
        .get().id;
      tx.insert(attempts)
        .values({ questionId, sessionId: mock.id, attemptNo: 1, methodology: mock.methodology, status: "pending", followUpOfAttemptId: rootId })
        .run();
    });
    return { followUp: true };
  };
  if (cutInLine) return ask(cutInLine);

  if (!client || question.category === "closing") return { followUp: false };
  const asked = followUpsAsked(db, mock.id);
  const onTopic = asked.filter((a) => a.followUpOfAttemptId === rootId);
  if (asked.length >= mock.plan.maxFollowUps || onTopic.length >= followUpChain(mock.plan.pressure)) return { followUp: false };

  const round = mock.plan.round;
  const competencies = round
    ? round.judged
    : mock.roleId
      ? (db.select({ c: roles.competencies }).from(roles).where(eq(roles.id, mock.roleId)).get()?.c ?? [])
      : [];
  let followUp: string | null;
  const askedAt = Date.now();
  try {
    ({ followUp } = await decideFollowUp(client, {
      question: question.text,
      answer: transcript,
      roleCompetencies: competencies,
      jobBrief: jobBriefText(db, mock.roleId),
      round: roundContextLine(mock.plan),
      pressure: mock.plan.pressure ?? "standard",
      earlier: attempt.followUpOfAttemptId ? exchangesOn(db, mock.id, rootId, attemptId) : [],
      timeoutMs: FOLLOW_UP_DEADLINE_MS,
    }));
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    if (Date.now() - askedAt >= FOLLOW_UP_DEADLINE_MS * 0.95) updatePlan(db, mock.id, (plan) => ({ ...plan, slowReplies: (plan.slowReplies ?? 0) + 1 }));
    return { followUp: false };
  }
  return followUp ? ask(followUp) : { followUp: false };
}

/** What was said on one topic before the given attempt: the planned question, then its follow-ups. */
function exchangesOn(db: AppDatabase, sessionId: string, rootId: string, beforeAttemptId: string): { question: string; answer: string }[] {
  const topic = conversation(db, sessionId).filter((t) => t.attemptId === rootId || t.followUpOf === rootId);
  const end = topic.findIndex((t) => t.attemptId === beforeAttemptId);
  return topic.slice(0, end < 0 ? topic.length : end).map((t) => ({ question: t.question, answer: t.status === "skipped" ? "(skipped)" : (t.transcript ?? "(no answer)") }));
}

/** The planned question after the one being asked, so its audio can be made ahead; null at the end. */
export function upcomingQuestion(db: AppDatabase, sessionId: string): string | null {
  const mock = loadMock(db, sessionId);
  const asked = new Set(db.select({ q: attempts.questionId }).from(attempts).where(eq(attempts.sessionId, sessionId)).all().map((a) => a.q));
  const nextId = mock.plan.questionIds.find((id) => !asked.has(id));
  return nextId ? (db.select({ text: questions.text }).from(questions).where(eq(questions.id, nextId)).get()?.text ?? null) : null;
}

/** Skips the current question. A skipped follow-up simply moves on. */
export async function skipMockTurn(ctx: UnlockedContext, attemptId: string): Promise<void> {
  await skipAttempt(ctx, attemptId);
}

// ── Finishing: score, debrief, end ──────────────────────────────────────────

export interface FinishOutcome {
  scored: number;
  failed: number;
}

async function inBatches<T>(items: readonly T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * Ends the interview: unanswered questions are dropped, every answer is scored
 * (three at a time), then the debrief is written and the mock is closed. Safe to
 * run again after a failure: answers already scored are not scored twice.
 */
export async function finishMock(
  ctx: UnlockedContext,
  client: ClaudeClient,
  rubrics: readonly Rubric[],
  sessionId: string,
  opts: { now?: Date } = {},
): Promise<FinishOutcome> {
  const { db } = ctx.database;
  const mock = requireOpenMock(db, sessionId);
  // A take recorded but not yet sent counts as the answer; an untouched question is dropped.
  db.delete(attempts)
    .where(and(eq(attempts.sessionId, sessionId), eq(attempts.status, "pending"), isNull(attempts.transcript), isNull(attempts.audioFileId)))
    .run();
  db.update(attempts).set({ status: "skipped" }).where(and(eq(attempts.sessionId, sessionId), eq(attempts.status, "pending"), isNull(attempts.transcript))).run();
  for (const a of db.select().from(attempts).where(and(eq(attempts.sessionId, sessionId), eq(attempts.status, "pending"))).all()) {
    if (a.transcript && wordCount(a.transcript) >= 3) db.update(attempts).set({ status: "answered" }).where(eq(attempts.id, a.id)).run();
    else db.update(attempts).set({ status: "skipped" }).where(eq(attempts.id, a.id)).run();
  }

  const rows = db.select().from(attempts).where(eq(attempts.sessionId, sessionId)).orderBy(asc(attempts.createdAt)).all();
  if (!rows.some((r) => r.status === "answered" || r.status === "scored")) throw new MockError("NOTHING_ANSWERED");

  // A part's opening and the close are judged in the debrief, not against a question rubric.
  const prompts = new Set(mock.plan.round?.promptIds ?? []);
  // Nor is an answer the interviewer stopped halfway: it never got to its result.
  const stopped = new Set((mock.plan.cutIns ?? []).filter((c) => c.used && c.reason === "ai").map((c) => c.attemptId));
  const toScore = rows.filter((r) => r.status === "answered" && !prompts.has(r.questionId) && !stopped.has(r.id));
  const failed: string[] = [];
  await inBatches(toScore, 3, async (r) => {
    try {
      await scorePracticeAttempt(ctx, client, rubrics, r.id, r.transcript ?? "", opts);
    } catch (err) {
      if (!(err instanceof AiError) && !(err instanceof PracticeError) && !(err instanceof Error && /Scorer omitted/.test(err.message))) throw err;
      failed.push(r.id);
    }
  });

  const turns = conversation(db, sessionId);
  const role = mock.roleId
    ? db
        .select({ title: roles.title, company: companies.name, competencies: roles.competencies })
        .from(roles)
        .leftJoin(companies, eq(roles.companyId, companies.id))
        .where(eq(roles.id, mock.roleId))
        .get()
    : undefined;
  const debriefTurns: DebriefTurn[] = turns.map((t) => ({
    attemptId: t.attemptId,
    question: t.question,
    answer: t.status === "skipped" ? null : t.transcript,
    isFollowUp: t.isFollowUp,
    score: t.overallScore,
    cutShort: t.cutShort,
  }));
  const result = await writeDebrief(client, {
    methodology: mock.methodology,
    roleTitle: role?.title ?? null,
    company: role?.company ?? null,
    competencies: mock.plan.round ? mock.plan.round.judged : (role?.competencies ?? []),
    turns: debriefTurns,
    jobBrief: jobBriefText(db, mock.roleId),
    round: roundContextLine(mock.plan),
    pressure: mock.plan.pressure ?? "standard",
  });
  const scores = turns.map((t) => t.overallScore).filter((s): s is number => s !== null);
  const debrief: MockDebrief = {
    overall: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    impression: result.impression,
    strengths: result.strengths,
    fixes: result.fixes,
    competencies: result.competencies,
    underPressure: result.underPressure,
    unscored: failed,
    model: result.model,
    writtenAt: (opts.now ?? new Date()).getTime(),
  };
  db.update(practiceSessions)
    .set({ debrief, endedAt: failed.length ? null : (opts.now ?? new Date()) })
    .where(eq(practiceSessions.id, sessionId))
    .run();
  return { scored: toScore.length - failed.length, failed: failed.length };
}

// ── Read models ─────────────────────────────────────────────────────────────

export interface ConversationTurn {
  attemptId: string;
  questionId: string;
  question: string;
  category: QuestionCategory;
  isFollowUp: boolean;
  /** The planned question's attempt this follows up on. */
  followUpOf: string | null;
  /** The interviewer cut this answer short, and why. */
  cutShort: MockCutInReason | null;
  status: (typeof attempts.$inferSelect)["status"];
  transcript: string | null;
  overallScore: number | null;
  durationSeconds: number | null;
  wordsPerMinute: number | null;
  fillerCount: number | null;
  longPauses: number | null;
  transcriptSource: string | null;
  transcriber: string | null;
  calibrated: boolean | null;
}

/** Every exchange of a mock in the order it happened, each follow-up straight after its answer. */
export function conversation(db: AppDatabase, sessionId: string): ConversationTurn[] {
  const rows = db
    .select({ attempt: attempts, question: questions.text, category: questions.category })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .where(and(eq(attempts.sessionId, sessionId), inArray(attempts.status, ["pending", "answered", "scored", "skipped"])))
    .orderBy(asc(attempts.createdAt))
    .all();
  const plan = db.select({ plan: practiceSessions.plan }).from(practiceSessions).where(eq(practiceSessions.id, sessionId)).get()?.plan;
  const cutShort = new Map((plan?.cutIns ?? []).filter((c) => c.used).map((c) => [c.attemptId, c.reason]));
  const mains = rows.filter((r) => r.attempt.followUpOfAttemptId === null);
  const followUps = rows.filter((r) => r.attempt.followUpOfAttemptId !== null);
  const ordered = mains.flatMap((m) => [m, ...followUps.filter((f) => f.attempt.followUpOfAttemptId === m.attempt.id)]);
  // A follow-up whose parent was deleted still shows, at the end.
  for (const f of followUps) if (!ordered.includes(f)) ordered.push(f);
  return ordered.map(({ attempt: a, question, category }) => ({
    attemptId: a.id,
    questionId: a.questionId,
    question,
    category,
    isFollowUp: a.followUpOfAttemptId !== null,
    followUpOf: a.followUpOfAttemptId,
    cutShort: cutShort.get(a.id) ?? null,
    status: a.status,
    transcript: a.transcript,
    overallScore: a.status === "scored" ? a.overallScore : null,
    durationSeconds: a.durationSeconds,
    wordsPerMinute: a.wordsPerMinute,
    fillerCount: a.fillerCount,
    longPauses: a.longPauses,
    transcriptSource: a.transcriptSource,
    transcriber: a.transcriber,
    calibrated:
      a.status === "scored" && a.rubricId && a.rubricVersion !== null
        ? isCalibrated(db, { methodology: a.methodology ?? DEFAULT_METHODOLOGY, rubricId: a.rubricId, rubricVersion: a.rubricVersion, model: a.scoredModel })
        : null,
  }));
}

export interface DeliverySummary {
  spokenAnswers: number;
  totalSeconds: number | null;
  wordsPerMinute: number | null;
  fillersPerMinute: number | null;
  /** Null when no answer had timings to measure pauses with (e.g. Qwen3-ASR, or typed answers). */
  longPausesPerAnswer: number | null;
  /** Speech engines that produced the transcripts, for the timing caveat. */
  transcribers: string[];
}

/** Delivery across the whole mock. Typed answers and captions-only filler counts are left out, as on Progress. */
export function deliverySummary(turns: readonly ConversationTurn[]): DeliverySummary {
  const spoken = turns.filter((t) => t.transcriptSource !== "typed" && t.durationSeconds && t.status !== "skipped");
  const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  const total = spoken.reduce((a, t) => a + (t.durationSeconds ?? 0), 0);
  const withFillers = spoken.filter((t) => t.fillerCount !== null);
  const fillerSeconds = withFillers.reduce((a, t) => a + (t.durationSeconds ?? 0), 0);
  const fillers = withFillers.reduce((a, t) => a + (t.fillerCount ?? 0), 0);
  return {
    spokenAnswers: spoken.length,
    totalSeconds: spoken.length ? Math.round(total) : null,
    wordsPerMinute: mean(spoken.map((t) => t.wordsPerMinute).filter((x): x is number => x !== null)),
    fillersPerMinute: fillerSeconds > 0 ? Math.round((fillers / (fillerSeconds / 60)) * 10) / 10 : null,
    longPausesPerAnswer: mean(spoken.map((t) => t.longPauses).filter((x): x is number => x !== null)),
    transcribers: [...new Set(spoken.map((t) => t.transcriber).filter((x): x is string => Boolean(x)))],
  };
}

export interface MockView {
  id: string;
  methodology: Methodology;
  role: { id: string; title: string; company: string | null } | null;
  plannedQuestions: number;
  maxFollowUps: number;
  /** The round this mock rehearses, for a round mock. */
  plan: MockPlan;
  startedAt: Date;
  endedAt: Date | null;
  debrief: MockDebrief | null;
  turns: ConversationTurn[];
}

export function getMock(db: AppDatabase, sessionId: string): MockView | null {
  let mock;
  try {
    mock = loadMock(db, sessionId);
  } catch (err) {
    if (err instanceof MockError) return null;
    throw err;
  }
  const role = mock.roleId
    ? (db
        .select({ id: roles.id, title: roles.title, company: companies.name })
        .from(roles)
        .leftJoin(companies, eq(roles.companyId, companies.id))
        .where(eq(roles.id, mock.roleId))
        .get() ?? null)
    : null;
  return {
    id: mock.id,
    methodology: mock.methodology,
    role,
    plannedQuestions: mock.plan.questionIds.length,
    maxFollowUps: mock.plan.maxFollowUps,
    plan: mock.plan,
    startedAt: mock.startedAt,
    endedAt: mock.endedAt,
    debrief: mock.debrief ?? null,
    turns: conversation(db, sessionId),
  };
}

export interface MockSummary {
  id: string;
  methodology: Methodology;
  role: string | null;
  /** The job it was run for, for linking to the job page. */
  roleId: string | null;
  /** The round it rehearsed, for a round mock. */
  round: string | null;
  startedAt: Date;
  endedAt: Date | null;
  answered: number;
  overall: number | null;
}

export function listMocks(db: AppDatabase, limit = 20): MockSummary[] {
  const rows = db
    .select({ session: practiceSessions, role: roles.title, company: companies.name })
    .from(practiceSessions)
    .leftJoin(roles, eq(practiceSessions.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(practiceSessions.mode, "mock"))
    .orderBy(desc(practiceSessions.startedAt))
    .limit(limit)
    .all();
  if (rows.length === 0) return [];
  const answered = new Map<string, number>();
  for (const a of db
    .select({ sessionId: attempts.sessionId })
    .from(attempts)
    .where(and(inArray(attempts.sessionId, rows.map((r) => r.session.id)), inArray(attempts.status, ["answered", "scored"])))
    .all()) {
    if (a.sessionId) answered.set(a.sessionId, (answered.get(a.sessionId) ?? 0) + 1);
  }
  return rows.map(({ session: s, role, company }) => ({
    id: s.id,
    methodology: s.methodology ?? DEFAULT_METHODOLOGY,
    role: role ? (company ? `${role} at ${company}` : role) : null,
    roleId: role ? s.roleId : null,
    round: s.plan?.round?.name ?? null,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    answered: answered.get(s.id) ?? 0,
    overall: s.debrief?.overall ?? null,
  }));
}

/** The round's context for the follow-up and debrief calls, for a round mock; null otherwise. */
export function roundContextLine(plan: MockPlan): string | null {
  const r = plan.round;
  if (!r) return null;
  const bits = [`This is a mock of one round: "${r.name}"${r.kind ? ` (${r.kind})` : ""}.`];
  if (r.who) bits.push(`It is with: ${r.who}.`);
  if (r.tests) bits.push(`It tests: ${r.tests}`);
  if (r.parts.length > 1) bits.push(`Its parts: ${r.parts.map((p) => (p.minutes ? `${p.name} (${p.minutes} min)` : p.name)).join(", ")}.`);
  return bits.join(" ");
}
