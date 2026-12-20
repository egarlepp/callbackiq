import { jobBriefText } from "./job-prep";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { AiError, type ClaudeClient } from "../ai/client";
import { decideFollowUp, writeDebrief, type DebriefTurn } from "../ai/mock-interview";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  attempts,
  companies,
  DEFAULT_METHODOLOGY,
  METHODOLOGIES,
  practiceSessions,
  questions,
  roles,
  type Methodology,
  type MockDebrief,
  type MockPlan,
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
 * would ask one follow-up. Nothing is scored until the end, so the interview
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
export const followUpBudget = (length: number) => Math.min(3, Math.ceil(length / 2));

export const startMockSchema = z.object({
  methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
  length: z.coerce.number().int().min(MOCK_MIN_LENGTH).max(MOCK_MAX_LENGTH).default(6),
  /** Interview for one targeted role: only questions rated relevant to it. */
  targetRoleId: z.string().uuid().optional(),
  followUps: z.boolean().default(true),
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
  const plan: MockPlan = { questionIds, maxFollowUps: data.followUps ? followUpBudget(questionIds.length) : 0 };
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

/**
 * Saves an answer as given (the transcript, edited if the user changed it) and
 * asks Claude whether to follow up. A failed or missing Claude call simply means
 * no follow-up: the interview never stalls on it.
 */
export async function submitMockAnswer(
  ctx: UnlockedContext,
  client: ClaudeClient | null,
  attemptId: string,
  transcriptInput: string,
): Promise<SubmitOutcome> {
  const { db } = ctx.database;
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt?.sessionId) throw new PracticeError("ATTEMPT_NOT_FOUND");
  const mock = requireOpenMock(db, attempt.sessionId);
  if (attempt.status !== "pending") throw new PracticeError("NOT_PENDING");
  const transcript = transcriptInput.replace(/\r\n/g, "\n").trim().slice(0, 20_000);
  if (wordCount(transcript) < 3) throw new PracticeError("EMPTY_TRANSCRIPT");
  const source = attempt.transcript === null ? "typed" : transcript === attempt.transcript.trim() ? (attempt.transcriptSource ?? "typed") : "edited";
  db.update(attempts).set({ transcript, transcriptSource: source, status: "answered" }).where(eq(attempts.id, attemptId)).run();

  const question = db.select().from(questions).where(eq(questions.id, attempt.questionId)).get();
  if (!client || !question || attempt.followUpOfAttemptId || question.category === "closing") return { followUp: false };
  const followUpsSoFar = db
    .select({ parent: attempts.followUpOfAttemptId })
    .from(attempts)
    .where(eq(attempts.sessionId, mock.id))
    .all()
    .filter((a) => a.parent !== null).length;
  if (followUpsSoFar >= mock.plan.maxFollowUps) return { followUp: false };

  const round = mock.plan.round;
  const competencies = round
    ? round.judged
    : mock.roleId
      ? (db.select({ c: roles.competencies }).from(roles).where(eq(roles.id, mock.roleId)).get()?.c ?? [])
      : [];
  let followUp: string | null = null;
  try {
    ({ followUp } = await decideFollowUp(client, {
      question: question.text,
      answer: transcript,
      roleCompetencies: competencies,
      jobBrief: jobBriefText(db, mock.roleId),
      round: roundContextLine(mock.plan),
    }));
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    return { followUp: false };
  }
  if (!followUp) return { followUp: false };
  db.transaction((tx) => {
    const questionId = tx
      .insert(questions)
      .values({
        text: followUp,
        category: question.category,
        competencies: question.competencies,
        isSynthetic: true,
        mockFollowUp: true,
      })
      .returning({ id: questions.id })
      .get().id;
    tx.insert(attempts)
      .values({ questionId, sessionId: mock.id, attemptNo: 1, methodology: mock.methodology, status: "pending", followUpOfAttemptId: attemptId })
      .run();
  });
  return { followUp: true };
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
  const toScore = rows.filter((r) => r.status === "answered" && !prompts.has(r.questionId));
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
  }));
  const result = await writeDebrief(client, {
    methodology: mock.methodology,
    roleTitle: role?.title ?? null,
    company: role?.company ?? null,
    competencies: mock.plan.round ? mock.plan.round.judged : (role?.competencies ?? []),
    turns: debriefTurns,
    jobBrief: jobBriefText(db, mock.roleId),
    round: roundContextLine(mock.plan),
  });
  const scores = turns.map((t) => t.overallScore).filter((s): s is number => s !== null);
  const debrief: MockDebrief = {
    overall: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    impression: result.impression,
    strengths: result.strengths,
    fixes: result.fixes,
    competencies: result.competencies,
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
