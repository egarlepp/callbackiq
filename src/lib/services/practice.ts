import { and, asc, count, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { scoreAnswer, type DeliveryMetrics } from "../ai/score-answer";
import { suggestAnswer } from "../ai/suggest-answer";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  attempts,
  calibrationRuns,
  DEFAULT_METHODOLOGY,
  encryptedFiles,
  facts,
  interviewers,
  METHODOLOGIES,
  practiceSessions,
  QUESTION_CATEGORIES,
  questions,
  questionSources,
  questionStats,
  roles,
  type AnswerUpgrade,
  type Methodology,
  type SessionMode,
} from "../db/schema";
import { getRubric, type Rubric } from "../rubrics";
import type { SpeechTranscriber } from "../speech/adapter";
import { withPlaintextFile, withTempDir } from "../vault/temp";
import { listQuestions, type BankFilters } from "./bank";
import { jobBriefText } from "./job-prep";
import { listFacts } from "./profile";
import { roleRelevance } from "./targeting";

/*
 * The spoken practice loop: start a session, get a question picked from the
 * bank, record an answer, transcribe it locally, score it against the rubric
 * for the session's methodology, and get a suggested answer that cites only
 * verified facts. Nothing here logs transcript, answer or fact text.
 */

// ── Errors ──────────────────────────────────────────────────────────────────

export type PracticeErrorCode =
  | "SESSION_NOT_FOUND"
  | "SESSION_ENDED"
  | "ATTEMPT_NOT_FOUND"
  | "NOT_PENDING"
  | "NOT_SCORED"
  | "AUDIO_TOO_LARGE"
  | "AUDIO_TYPE"
  | "AUDIO_EMPTY"
  | "TRANSCRIPTION_FAILED"
  | "EMPTY_TRANSCRIPT";

const MESSAGES: Record<PracticeErrorCode, string> = {
  SESSION_NOT_FOUND: "That practice session no longer exists.",
  SESSION_ENDED: "That practice session has ended. Start a new one.",
  ATTEMPT_NOT_FOUND: "That answer no longer exists.",
  NOT_PENDING: "That answer was already scored or skipped.",
  NOT_SCORED: "Score this answer before trying it again.",
  AUDIO_TOO_LARGE: "That recording is over 50 MB. Trim it to one answer.",
  AUDIO_TYPE: "Upload an audio file (.webm, .m4a, .mp3, .wav, .ogg or .flac).",
  AUDIO_EMPTY: "The recording is empty. Check the microphone and try again.",
  TRANSCRIPTION_FAILED: "Transcription failed. Check that ffmpeg and whisper.cpp are installed and WHISPER_MODEL points at a model.",
  EMPTY_TRANSCRIPT: "There is no answer to score. Record one, or type it.",
};

/** Errors safe to show the user: messages never include answer text. */
export class PracticeError extends Error {
  readonly code: PracticeErrorCode;
  constructor(code: PracticeErrorCode, options?: { cause?: unknown }) {
    super(MESSAGES[code], options);
    this.name = "PracticeError";
    this.code = code;
  }
}

// ── Sessions ────────────────────────────────────────────────────────────────

export const sessionFiltersSchema = z.object({
  category: z.enum(QUESTION_CATEGORIES).optional(),
  companyId: z.string().uuid().optional(),
  roleId: z.string().uuid().optional(),
  interviewerId: z.string().uuid().optional(),
  /** Practice for one job description: only questions rated relevant to this role, weighted by relevance. */
  targetRoleId: z.string().uuid().optional(),
  /** Practice one question only, e.g. from the question bank's Practice button. */
  questionId: z.string().uuid().optional(),
  /** A playbook theme, such as "Motivation and fit". */
  theme: z.string().trim().min(1).max(200).optional(),
  /** A kind of round, such as "Technical round". */
  askedIn: z.string().trim().min(1).max(200).optional(),
  /** Practice these questions only, e.g. Home's 3-question drill. */
  questionIds: z.array(z.string().uuid()).min(1).max(10).optional(),
  /** A lesson learned to keep in mind while answering, e.g. from a job's Lessons tab. Shown only; it never changes the score. */
  lessonId: z.string().uuid().optional(),
});
export type SessionFilters = z.infer<typeof sessionFiltersSchema>;

export const startSessionSchema = z.object({
  methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
  filters: sessionFiltersSchema.default({}),
});

export type PracticeSession = typeof practiceSessions.$inferSelect & { methodology: Methodology; filters: SessionFilters };

export function startSession(db: AppDatabase, input: z.input<typeof startSessionSchema>): string {
  const { methodology, filters } = startSessionSchema.parse(input);
  return db
    .insert(practiceSessions)
    .values({ mode: "practice", methodology, roleId: filters.targetRoleId ?? filters.roleId ?? null, filters })
    .returning({ id: practiceSessions.id })
    .get().id;
}

/**
 * A practice session by id. Mock interviews share the attempt lifecycle
 * (recording, transcription, scoring), so attempt-level calls accept both modes;
 * pages ask for the mode they show.
 */
export function getSession(db: DbExecutor, sessionId: string, modes: readonly SessionMode[] = ["practice"]): PracticeSession | null {
  const row = db
    .select()
    .from(practiceSessions)
    .where(and(eq(practiceSessions.id, sessionId), inArray(practiceSessions.mode, [...modes])))
    .get();
  if (!row) return null;
  const filters = sessionFiltersSchema.safeParse(row.filters);
  return { ...row, methodology: row.methodology ?? DEFAULT_METHODOLOGY, filters: filters.success ? filters.data : {} };
}

const ATTEMPT_MODES: readonly SessionMode[] = ["practice", "mock"];

function requireOpenSession(db: DbExecutor, sessionId: string): PracticeSession {
  const session = getSession(db, sessionId, ATTEMPT_MODES);
  if (!session) throw new PracticeError("SESSION_NOT_FOUND");
  if (session.endedAt) throw new PracticeError("SESSION_ENDED");
  return session;
}

export function endSession(db: AppDatabase, sessionId: string): void {
  const session = getSession(db, sessionId);
  if (!session) throw new PracticeError("SESSION_NOT_FOUND");
  db.transaction((tx) => {
    // Unanswered picks don't count as skips; they simply never happened.
    tx.delete(attempts)
      .where(and(eq(attempts.sessionId, sessionId), eq(attempts.status, "pending"), isNull(attempts.transcript), isNull(attempts.audioFileId)))
      .run();
    tx.update(practiceSessions).set({ endedAt: new Date() }).where(eq(practiceSessions.id, sessionId)).run();
  });
}

export interface SessionSummary {
  id: string;
  methodology: Methodology;
  startedAt: Date;
  endedAt: Date | null;
  scored: number;
  averageScore: number | null;
}

export function listPracticeSessions(db: AppDatabase, limit = 20): SessionSummary[] {
  const sessions = db
    .select()
    .from(practiceSessions)
    .where(eq(practiceSessions.mode, "practice"))
    .orderBy(desc(practiceSessions.startedAt))
    .limit(limit)
    .all();
  if (sessions.length === 0) return [];
  const scored = db
    .select({ sessionId: attempts.sessionId, score: attempts.overallScore })
    .from(attempts)
    .where(and(inArray(attempts.sessionId, sessions.map((s) => s.id)), eq(attempts.status, "scored")))
    .all();
  return sessions.map((s) => {
    const scores = scored.filter((a) => a.sessionId === s.id && a.score !== null).map((a) => a.score as number);
    return {
      id: s.id,
      methodology: s.methodology ?? DEFAULT_METHODOLOGY,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      scored: scores.length,
      averageScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    };
  });
}

// ── Question picker ─────────────────────────────────────────────────────────

export interface PickCandidate {
  questionId: string;
  seenCount: number;
  /** Exponential moving average of overall scores, 0-100. */
  rollingScore: number | null;
  dueAt: Date | null;
  /** Job-description relevance, 1-3, when practicing for a targeted role. */
  relevance?: number;
}

/**
 * Relative chance of a question coming up. Questions that are due, scored low,
 * or rarely seen come up more. A never-practiced question outweighs any seen
 * one except a due question that scored badly.
 */
export function pickWeight(c: PickCandidate, now: Date): number {
  // A question that tests a core competency of the targeted role comes up about twice as often as a loosely related one.
  const target = c.relevance === undefined ? 1 : 0.5 + c.relevance / 2;
  if (c.seenCount === 0) return 12 * target;
  const due = c.dueAt === null || c.dueAt.getTime() <= now.getTime() ? 3 : 0.5;
  const weak = c.rollingScore === null ? 2 : 1 + (100 - Math.min(100, Math.max(0, c.rollingScore))) / 50;
  const rare = 1 + 2 / (1 + c.seenCount);
  return due * weak * rare * target;
}

/** Weighted random choice. `rng` returns a number in [0, 1); injectable for tests. */
export function pickWeighted(candidates: readonly PickCandidate[], now: Date, rng: () => number = Math.random): PickCandidate | null {
  if (candidates.length === 0) return null;
  const weights = candidates.map((c) => pickWeight(c, now));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < candidates.length; i += 1) {
    r -= weights[i] ?? 0;
    if (r < 0) return candidates[i] ?? null;
  }
  return candidates.at(-1) ?? null;
}

export function candidatesFor(db: DbExecutor & AppDatabase, filters: SessionFilters, exclude: ReadonlySet<string>): PickCandidate[] {
  const { targetRoleId, questionIds, ...bankFilters } = filters;
  const relevance = targetRoleId ? roleRelevance(db, targetRoleId) : null;
  const only = questionIds ? new Set(questionIds) : null;
  const pool = listQuestions(db, bankFilters satisfies BankFilters).filter(
    (q) => !exclude.has(q.id) && (!relevance || relevance.has(q.id)) && (!only || only.has(q.id)),
  );
  if (pool.length === 0) return [];
  const stats = new Map(
    db
      .select()
      .from(questionStats)
      .where(inArray(questionStats.questionId, pool.map((q) => q.id)))
      .all()
      .map((s) => [s.questionId, s]),
  );
  return pool.map((q) => {
    const s = stats.get(q.id);
    const base: PickCandidate = { questionId: q.id, seenCount: s?.seenCount ?? 0, rollingScore: s?.rollingScore ?? null, dueAt: s?.dueAt ?? null };
    const r = relevance?.get(q.id);
    return r === undefined ? base : { ...base, relevance: r };
  });
}

export function nextAttemptNo(db: DbExecutor, questionId: string): number {
  const prior = db.select({ n: count() }).from(attempts).where(eq(attempts.questionId, questionId)).get();
  return (prior?.n ?? 0) + 1;
}

export type CurrentAttempt =
  | { kind: "attempt"; attemptId: string }
  /** Every question matching the session's filters has been answered or skipped in this session. */
  | { kind: "exhausted" };

/**
 * The session's open attempt, picking and creating a new one when there is
 * none. Questions already answered or skipped in this session are not picked again.
 */
export function ensureCurrentAttempt(db: AppDatabase, sessionId: string, opts: { now?: Date; rng?: () => number } = {}): CurrentAttempt {
  const session = requireOpenSession(db, sessionId);
  const open = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.sessionId, sessionId), eq(attempts.status, "pending")))
    .orderBy(desc(attempts.createdAt))
    .limit(1)
    .get();
  if (open) return { kind: "attempt", attemptId: open.id };

  const done = new Set(
    db
      .select({ questionId: attempts.questionId })
      .from(attempts)
      .where(and(eq(attempts.sessionId, sessionId), inArray(attempts.status, ["scored", "skipped"])))
      .all()
      .map((a) => a.questionId),
  );
  const picked = pickWeighted(candidatesFor(db, session.filters, done), opts.now ?? new Date(), opts.rng);
  if (!picked) return { kind: "exhausted" };
  const attemptId = db
    .insert(attempts)
    .values({
      questionId: picked.questionId,
      sessionId,
      attemptNo: nextAttemptNo(db, picked.questionId),
      methodology: session.methodology,
      status: "pending",
    })
    .returning({ id: attempts.id })
    .get().id;
  return { kind: "attempt", attemptId };
}

// ── Attempt lifecycle ───────────────────────────────────────────────────────

type AttemptRow = typeof attempts.$inferSelect;

function loadAttempt(db: DbExecutor, attemptId: string): AttemptRow & { session: PracticeSession } {
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt?.sessionId) throw new PracticeError("ATTEMPT_NOT_FOUND");
  const session = getSession(db, attempt.sessionId, ATTEMPT_MODES);
  if (!session) throw new PracticeError("ATTEMPT_NOT_FOUND");
  return { ...attempt, session };
}

async function removeAudio(ctx: UnlockedContext, fileId: string | null): Promise<void> {
  if (!fileId) return;
  ctx.database.db.delete(encryptedFiles).where(eq(encryptedFiles.id, fileId)).run();
  await ctx.files.remove(fileId);
}

/** Skips the open question. Its recording, if any, is deleted. */
export async function skipAttempt(ctx: UnlockedContext, attemptId: string): Promise<void> {
  const { db } = ctx.database;
  const attempt = loadAttempt(db, attemptId);
  if (attempt.status !== "pending") throw new PracticeError("NOT_PENDING");
  requireOpenSession(db, attempt.session.id);
  db.update(attempts).set({ status: "skipped", audioFileId: null }).where(eq(attempts.id, attemptId)).run();
  await removeAudio(ctx, attempt.audioFileId);
}

/**
 * Discards a take that was recorded but not scored, and opens a fresh attempt
 * at the same question. The discarded take keeps its status for the history,
 * but its audio is deleted.
 */
export async function rerecordAttempt(ctx: UnlockedContext, attemptId: string): Promise<string> {
  const { db } = ctx.database;
  const attempt = loadAttempt(db, attemptId);
  if (attempt.status !== "pending") throw new PracticeError("NOT_PENDING");
  requireOpenSession(db, attempt.session.id);
  if (!attempt.audioFileId && !attempt.transcript) return attemptId;
  const nextId = db.transaction((tx) => {
    tx.update(attempts).set({ status: "restarted", audioFileId: null }).where(eq(attempts.id, attemptId)).run();
    return tx
      .insert(attempts)
      .values({
        questionId: attempt.questionId,
        sessionId: attempt.session.id,
        attemptNo: nextAttemptNo(tx, attempt.questionId),
        methodology: attempt.session.methodology,
        status: "pending",
        // A mock follow-up stays a follow-up when re-recorded.
        followUpOfAttemptId: attempt.followUpOfAttemptId,
      })
      .returning({ id: attempts.id })
      .get().id;
  });
  await removeAudio(ctx, attempt.audioFileId);
  return nextId;
}

/** After a scored answer, opens another attempt at the same question. */
export function retryQuestion(db: AppDatabase, attemptId: string): string {
  const attempt = loadAttempt(db, attemptId);
  if (attempt.status !== "scored") throw new PracticeError("NOT_SCORED");
  requireOpenSession(db, attempt.session.id);
  return db.transaction((tx) => {
    // Only one open attempt per session: an unanswered pick is dropped.
    tx.delete(attempts)
      .where(
        and(eq(attempts.sessionId, attempt.session.id), eq(attempts.status, "pending"), isNull(attempts.transcript), isNull(attempts.audioFileId)),
      )
      .run();
    return tx
      .insert(attempts)
      .values({
        questionId: attempt.questionId,
        sessionId: attempt.session.id,
        attemptNo: nextAttemptNo(tx, attempt.questionId),
        methodology: attempt.session.methodology,
        status: "pending",
      })
      .returning({ id: attempts.id })
      .get().id;
  });
}

// ── Recording and transcription ─────────────────────────────────────────────

export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const AUDIO_EXTENSIONS: Record<string, string> = {
  webm: ".webm",
  ogg: ".ogg",
  opus: ".ogg",
  mp4: ".m4a",
  m4a: ".m4a",
  "x-m4a": ".m4a",
  aac: ".aac",
  mpeg: ".mp3",
  mp3: ".mp3",
  wav: ".wav",
  "x-wav": ".wav",
  wave: ".wav",
  flac: ".flac",
};

/** Picks a safe file extension for ffmpeg from the MIME type, then the file name. Null if neither is audio. */
export function audioExtension(mimeType: string, fileName: string): string | null {
  const mime = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  const [kind, sub] = mime.split("/");
  if ((kind === "audio" || kind === "video") && sub && AUDIO_EXTENSIONS[sub]) return AUDIO_EXTENSIONS[sub];
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  return AUDIO_EXTENSIONS[ext] ?? null;
}

export interface RecordingInput {
  audio: Buffer;
  mimeType: string;
  fileName: string;
  /** Recording length measured by the browser. Used only when no transcriber measured it. */
  clientDurationSeconds: number | null;
  /** The browser's live captions. Used as the transcript only when no transcriber is set up. */
  captions: string | null;
}

export interface RecordingResult {
  transcript: string;
  source: "whisper" | "captions" | "typed";
  durationSeconds: number | null;
  wordsPerMinute: number | null;
  fillerCount: number | null;
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * Stores the recording encrypted, then transcribes it. Plaintext audio exists
 * only inside the vault's temp folder for the length of the transcription.
 */
export async function attachRecording(
  ctx: UnlockedContext,
  dataDir: string,
  transcriber: SpeechTranscriber | null,
  attemptId: string,
  input: RecordingInput,
): Promise<RecordingResult> {
  const { db } = ctx.database;
  const attempt = loadAttempt(db, attemptId);
  if (attempt.status !== "pending") throw new PracticeError("NOT_PENDING");
  requireOpenSession(db, attempt.session.id);
  if (input.audio.length === 0) throw new PracticeError("AUDIO_EMPTY");
  if (input.audio.length > MAX_AUDIO_BYTES) throw new PracticeError("AUDIO_TOO_LARGE");
  const ext = audioExtension(input.mimeType, input.fileName);
  if (!ext) throw new PracticeError("AUDIO_TYPE");

  const stored = await ctx.files.put(input.audio);
  const previousAudio = attempt.audioFileId;
  try {
    db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: `answer-${attempt.attemptNo}${ext}`,
          mimeType: input.mimeType.split(";")[0]?.trim() || "application/octet-stream",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      tx.update(attempts).set({ audioFileId: stored.id }).where(eq(attempts.id, attemptId)).run();
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
  await removeAudio(ctx, previousAudio);

  const clientSeconds =
    input.clientDurationSeconds !== null && Number.isFinite(input.clientDurationSeconds) && input.clientDurationSeconds > 0
      ? Math.min(input.clientDurationSeconds, 60 * 60)
      : null;

  let result: RecordingResult;
  let extra: Partial<AttemptRow>;
  if (transcriber) {
    let t;
    try {
      t = await withTempDir(dataDir, (workDir) =>
        withPlaintextFile(ctx.files, dataDir, stored.id, ext, (plain) => transcriber.transcribe(plain, workDir)),
      );
    } catch (cause) {
      throw new PracticeError("TRANSCRIPTION_FAILED", { cause });
    }
    const d = t.delivery;
    result = {
      transcript: t.text,
      source: "whisper",
      durationSeconds: t.audioSeconds || clientSeconds,
      wordsPerMinute: d?.wordsPerMinute ?? null,
      fillerCount: d ? d.hesitationCount + d.phraseFillerCount : null,
    };
    extra = { wordTimings: t.words, longPauses: d?.longPauses ?? null, transcriber: transcriber.name };
  } else {
    const captions = input.captions?.trim() ?? "";
    const words = wordCount(captions);
    result = {
      transcript: captions,
      source: captions ? "captions" : "typed",
      durationSeconds: clientSeconds,
      wordsPerMinute: clientSeconds && words ? words / (clientSeconds / 60) : null,
      // Browser captions drop "um" and "uh", so a filler count from them would mislead.
      fillerCount: null,
    };
    extra = { wordTimings: null, longPauses: null, transcriber: captions ? "browser captions" : null };
  }
  db.update(attempts)
    .set({
      transcript: result.transcript || null,
      transcriptSource: result.transcript ? result.source : null,
      durationSeconds: result.durationSeconds,
      wordsPerMinute: result.wordsPerMinute,
      fillerCount: result.fillerCount,
      ...extra,
    })
    .where(eq(attempts.id, attemptId))
    .run();
  return result;
}

// ── Scoring ─────────────────────────────────────────────────────────────────

export const MAX_TRANSCRIPT_CHARS = 20_000;
const EMA_ALPHA = 0.5;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Spaced-repetition update after a scored answer, a light SM-2: a strong
 * answer pushes the question out by a growing interval, a weak one makes it
 * due again straight away.
 */
export function nextQuestionStats(
  prev: { ease: number; dueAt: Date | null; lastSeenAt: Date | null; seenCount: number; rollingScore: number | null } | null,
  overall: number,
  now: Date,
): { ease: number; dueAt: Date; rollingScore: number; seenCount: number; lastSeenAt: Date } {
  const quality = Math.max(0, Math.min(5, overall / 20));
  const prevEase = prev?.ease ?? 2.5;
  const ease = Math.min(3, Math.max(1.3, prevEase + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  const seenCount = (prev?.seenCount ?? 0) + 1;
  const rollingScore = prev?.rollingScore == null ? overall : EMA_ALPHA * overall + (1 - EMA_ALPHA) * prev.rollingScore;
  let dueAt: Date;
  if (overall < 60) {
    dueAt = now;
  } else {
    const prevInterval = prev?.dueAt && prev.lastSeenAt ? Math.max(DAY_MS, prev.dueAt.getTime() - prev.lastSeenAt.getTime()) : 0;
    const intervalMs = prevInterval === 0 ? DAY_MS : prevInterval * ease;
    dueAt = new Date(now.getTime() + Math.min(intervalMs, 120 * DAY_MS));
  }
  return { ease, dueAt, rollingScore, seenCount, lastSeenAt: now };
}

function recordStats(tx: DbExecutor, questionId: string, overall: number, now: Date): void {
  const prev = tx.select().from(questionStats).where(eq(questionStats.questionId, questionId)).get() ?? null;
  const next = nextQuestionStats(prev, overall, now);
  tx.insert(questionStats)
    .values({ questionId, ...next })
    .onConflictDoUpdate({ target: questionStats.questionId, set: next })
    .run();
}

export interface ScoreOutcome {
  /** Set when the score was saved but the suggested answer could not be written. */
  suggestionError: string | null;
}

/**
 * Checks an answer can be scored and keeps its text on the attempt before
 * scoring starts in the background, so a failed run never loses what was
 * typed or edited. The attempt stays pending until the score is saved.
 */
export function saveAnswerForScoring(db: AppDatabase, attemptId: string, transcriptInput: string): void {
  const attempt = loadAttempt(db, attemptId);
  if (attempt.status !== "pending") throw new PracticeError("NOT_PENDING");
  requireOpenSession(db, attempt.session.id);
  const transcript = transcriptInput.replace(/\r\n/g, "\n").trim().slice(0, MAX_TRANSCRIPT_CHARS);
  if (wordCount(transcript) < 3) throw new PracticeError("EMPTY_TRANSCRIPT");
  const source =
    attempt.transcript === null || attempt.transcriptSource === "typed"
      ? "typed"
      : transcript === attempt.transcript.trim()
        ? (attempt.transcriptSource ?? "typed")
        : "edited";
  db.update(attempts).set({ transcript, transcriptSource: source }).where(eq(attempts.id, attemptId)).run();
}

/**
 * Scores an attempt's answer (the edited transcript, if the user changed it)
 * with the newest rubric for the session's methodology, then writes a
 * suggested answer from verified facts only. The score is saved even if the
 * suggestion fails.
 */
export async function scorePracticeAttempt(
  ctx: UnlockedContext,
  client: ClaudeClient,
  rubrics: readonly Rubric[],
  attemptId: string,
  transcriptInput: string,
  opts: { now?: Date } = {},
): Promise<ScoreOutcome> {
  const { db } = ctx.database;
  const attempt = loadAttempt(db, attemptId);
  // A mock interview answer is saved as "answered" and scored when the interview ends.
  if (attempt.status !== "pending" && attempt.status !== "answered") throw new PracticeError("NOT_PENDING");
  requireOpenSession(db, attempt.session.id);
  const transcript = transcriptInput.replace(/\r\n/g, "\n").trim().slice(0, MAX_TRANSCRIPT_CHARS);
  if (wordCount(transcript) < 3) throw new PracticeError("EMPTY_TRANSCRIPT");

  const source =
    attempt.transcript === null ? "typed" : transcript === attempt.transcript.trim() ? (attempt.transcriptSource ?? "typed") : "edited";
  const question = db.select().from(questions).where(eq(questions.id, attempt.questionId)).get();
  if (!question) throw new PracticeError("ATTEMPT_NOT_FOUND");
  const methodology = attempt.session.methodology;
  const rubric = getRubric(rubrics, question.category, { methodology });
  const context = attempt.followUpOfAttemptId
    ? followUpContext(db, attempt.followUpOfAttemptId, attempt.id)
    : db
        .select({ context: questionSources.context })
        .from(questionSources)
        .where(eq(questionSources.questionId, question.id))
        .orderBy(asc(questionSources.createdAt))
        .all()
        .find((s) => s.context?.trim())?.context;
  const roleCompetencies = attempt.session.roleId
    ? (db.select({ c: roles.competencies }).from(roles).where(eq(roles.id, attempt.session.roleId)).get()?.c ?? [])
    : [];
  const delivery: DeliveryMetrics | undefined =
    attempt.durationSeconds && attempt.wordsPerMinute !== null && attempt.fillerCount !== null && source !== "typed"
      ? {
          durationSeconds: attempt.durationSeconds,
          wordsPerMinute: attempt.wordsPerMinute,
          fillersPerMinute: attempt.fillerCount / (attempt.durationSeconds / 60),
        }
      : undefined;

  const score = await scoreAnswer(client, {
    rubric,
    question: question.text,
    answer: transcript,
    ...(context ? { priorTurns: context } : {}),
    ...(roleCompetencies.length ? { roleCompetencies } : {}),
    ...(delivery ? { delivery } : {}),
  });

  let improvedAnswer = null;
  let suggestionError: string | null = null;
  try {
    const verified = listFacts(db, { verified: true }).map((f) => ({ id: f.id, type: f.type, text: f.text }));
    const suggestion = await suggestAnswer(client, {
      methodology,
      category: question.category,
      question: question.text,
      answer: transcript,
      fixes: score.dimensions.filter((d) => d.score < 5 && d.fix.trim()).map((d) => `${d.name}: ${d.fix}`),
      facts: verified,
      ...(roleCompetencies.length ? { roleCompetencies } : {}),
      jobBrief: jobBriefText(db, attempt.session.roleId),
    });
    improvedAnswer = suggestion.sentences;
  } catch (err) {
    suggestionError = err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : "API_ERROR";
  }

  const now = opts.now ?? new Date();
  db.transaction((tx) => {
    tx.update(attempts)
      .set({
        transcript,
        transcriptSource: source,
        rubricId: score.rubricId,
        rubricVersion: score.rubricVersion,
        methodology: score.methodology,
        scoredModel: score.model,
        overallScore: score.overall,
        dimensionScores: score.dimensions.map((d) => ({ key: d.key, score: d.score, rationale: d.rationale })),
        good: score.good,
        bad: score.bad,
        ugly: score.ugly,
        improvedAnswer,
        status: "scored",
      })
      .where(eq(attempts.id, attemptId))
      .run();
    recordStats(tx, question.id, score.overall, now);
  });
  return { suggestionError };
}

/** A mock follow-up is judged against what came before it on that topic: the question and answer, then any earlier follow-up. */
function followUpContext(db: DbExecutor, parentAttemptId: string, attemptId: string): string | undefined {
  const topic = db
    .select({ id: attempts.id, question: questions.text, answer: attempts.transcript })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .where(or(eq(attempts.id, parentAttemptId), eq(attempts.followUpOfAttemptId, parentAttemptId)))
    .orderBy(asc(attempts.createdAt))
    .all();
  const parent = topic.find((t) => t.id === parentAttemptId);
  if (!parent) return undefined;
  const end = topic.findIndex((t) => t.id === attemptId);
  const earlier = topic.slice(0, end < 0 ? 0 : end).filter((t) => t.id !== parentAttemptId);
  return [parent, ...earlier].map((t) => `Interviewer: ${t.question}\nCandidate: ${t.answer ?? "(no answer)"}`).join("\n");
}

// ── Calibration label ───────────────────────────────────────────────────────

export interface ScoreProvenance {
  methodology: Methodology;
  rubricId: string;
  rubricVersion: number;
  model: string | null;
}

/**
 * A score is calibrated only when an agreement check passed for the same
 * methodology, the same rubric version and the same model, and that rubric's
 * own answers passed in that run. Runs from before per-rubric results existed
 * fall back to the run's overall pass. Nothing blocks on this: it only decides
 * whether the score carries an "uncalibrated" label.
 */
export function isCalibrated(db: DbExecutor, p: ScoreProvenance): boolean {
  const match =
    p.methodology === DEFAULT_METHODOLOGY
      ? or(isNull(calibrationRuns.methodology), eq(calibrationRuns.methodology, p.methodology))
      : eq(calibrationRuns.methodology, p.methodology);
  const runs = db
    .select({ rubricVersions: calibrationRuns.rubricVersions, rubricResults: calibrationRuns.rubricResults, model: calibrationRuns.model, passed: calibrationRuns.passed })
    .from(calibrationRuns)
    .where(match)
    .all();
  return runs.some((r) => {
    if (p.model !== null && r.model !== p.model) return false;
    if (r.rubricResults) {
      const own = r.rubricResults[p.rubricId];
      return own?.version === p.rubricVersion && own.passed;
    }
    return r.passed && r.rubricVersions?.[p.rubricId] === p.rubricVersion;
  });
}

// ── Read models for the pages ───────────────────────────────────────────────

export interface AttemptView {
  attempt: AttemptRow;
  session: PracticeSession;
  question: { id: string; text: string; category: (typeof QUESTION_CATEGORIES)[number]; theme: string | null; tip: string | null; upgrade: AnswerUpgrade | null };
  context: string | null;
  askedBy: string[];
  /** Earlier scored attempts at this question, newest first. */
  history: { id: string; overallScore: number | null; createdAt: Date; methodology: Methodology }[];
  /** Facts cited by the suggested answer, by id. A fact deleted since is missing. */
  citedFacts: Map<string, { text: string; verified: boolean }>;
  calibrated: boolean | null;
}

export function getAttemptView(db: AppDatabase, attemptId: string): AttemptView | null {
  let attempt;
  try {
    attempt = loadAttempt(db, attemptId);
  } catch (err) {
    if (err instanceof PracticeError) return null;
    throw err;
  }
  const { session, ...row } = attempt;
  const question = db
    .select({ id: questions.id, text: questions.text, category: questions.category, theme: questions.theme, tip: questions.tip, upgrade: questions.upgrade })
    .from(questions)
    .where(eq(questions.id, row.questionId))
    .get();
  if (!question) return null;
  const sources = db
    .select({ context: questionSources.context, askedBy: interviewers.name })
    .from(questionSources)
    .leftJoin(interviewers, eq(questionSources.interviewerId, interviewers.id))
    .where(eq(questionSources.questionId, question.id))
    .orderBy(asc(questionSources.createdAt))
    .all();
  const history = db
    .select({ id: attempts.id, overallScore: attempts.overallScore, createdAt: attempts.createdAt, methodology: attempts.methodology })
    .from(attempts)
    .where(and(eq(attempts.questionId, question.id), eq(attempts.status, "scored")))
    .orderBy(desc(attempts.createdAt))
    .all()
    .filter((h) => h.id !== row.id)
    .map((h) => ({ ...h, methodology: h.methodology ?? DEFAULT_METHODOLOGY }));
  const citedIds = [...new Set((row.improvedAnswer ?? []).flatMap((s) => s.factIds))];
  const cited = citedIds.length
    ? db.select({ id: facts.id, text: facts.text, verified: facts.verified }).from(facts).where(inArray(facts.id, citedIds)).all()
    : [];
  return {
    attempt: row,
    session,
    question,
    context: sources.find((s) => s.context?.trim())?.context ?? null,
    askedBy: [...new Set(sources.map((s) => s.askedBy).filter((n): n is string => Boolean(n)))],
    history,
    citedFacts: new Map(cited.map((f) => [f.id, { text: f.text, verified: f.verified }])),
    calibrated:
      row.status === "scored" && row.rubricId && row.rubricVersion !== null
        ? isCalibrated(db, {
            methodology: row.methodology ?? DEFAULT_METHODOLOGY,
            rubricId: row.rubricId,
            rubricVersion: row.rubricVersion,
            model: row.scoredModel,
          })
        : null,
  };
}

/** Scored attempts in a session, oldest first, for the session summary. */
export function sessionAttempts(db: AppDatabase, sessionId: string) {
  return db
    .select({
      id: attempts.id,
      question: questions.text,
      status: attempts.status,
      overallScore: attempts.overallScore,
      attemptNo: attempts.attemptNo,
    })
    .from(attempts)
    .innerJoin(questions, eq(attempts.questionId, questions.id))
    .where(and(eq(attempts.sessionId, sessionId), inArray(attempts.status, ["scored", "skipped"])))
    .orderBy(asc(attempts.createdAt))
    .all();
}
