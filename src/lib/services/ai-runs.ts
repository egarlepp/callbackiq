import { and, desc, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import type { AiFeature } from "../ai/features";
import type { LocalRunFeature } from "../app/local-runs";
import type { AppDatabase } from "../db/client";
import { aiLastRuns, aiRuns, type AiRunStatus } from "../db/schema";

/*
 * The log of background Claude runs: what is running, what finished and has
 * not been seen yet. Rows hold labels and one-line outcomes only, never
 * prompt or response text. The runner (src/lib/app/background-runs.ts)
 * writes them; the header reads them through /api/runs.
 */

/** Finished runs older than this no longer show a notice, seen or not. */
export const NOTICE_WINDOW_MS = 24 * 60 * 60_000;
/** Finished runs older than this are deleted when the vault unlocks. */
export const KEEP_RUNS_MS = 30 * 24 * 60 * 60_000;
/** The message a run gets when a lock or a restart cut it short. */
export const INTERRUPTED_MESSAGE = "Stopped before it finished: the app locked or restarted. Start it again.";

export interface RunSpec {
  feature: AiFeature | LocalRunFeature;
  /** One running run per key, such as "research-company:<companyId>". */
  key: string;
  label: string;
  /** The page the run belongs to. */
  href: string;
}

export interface RunView {
  id: string;
  feature: string;
  label: string;
  href: string;
  status: AiRunStatus;
  message: string | null;
  resultHref: string | null;
  startedAt: string;
  finishedAt: string | null;
}

const LABEL_MAX = 160;
const MESSAGE_MAX = 400;

/** Only paths inside the app: a run can never send the user to another site. */
export function safeHref(href: string): string {
  return href.startsWith("/") && !href.startsWith("//") && !href.includes("\\") ? href : "/";
}

/** The run with this key that is still going, if any. */
export function runningRun(db: AppDatabase, key: string): { id: string } | undefined {
  return db
    .select({ id: aiRuns.id })
    .from(aiRuns)
    .where(and(eq(aiRuns.runKey, key), eq(aiRuns.status, "running")))
    .get();
}

export function insertRun(db: AppDatabase, spec: RunSpec): string {
  return db
    .insert(aiRuns)
    .values({ feature: spec.feature, runKey: spec.key, label: spec.label.slice(0, LABEL_MAX), href: safeHref(spec.href) })
    .returning({ id: aiRuns.id })
    .get().id;
}

export function finishRun(db: AppDatabase, id: string, outcome: { status: "done" | "failed"; message: string; resultHref: string | null }, now = new Date()): void {
  db.update(aiRuns)
    .set({
      status: outcome.status,
      message: outcome.message.slice(0, MESSAGE_MAX),
      resultHref: outcome.resultHref ? safeHref(outcome.resultHref) : null,
      finishedAt: now,
    })
    .where(and(eq(aiRuns.id, id), eq(aiRuns.status, "running")))
    .run();
  const run = db.select({ key: aiRuns.runKey, feature: aiRuns.feature }).from(aiRuns).where(eq(aiRuns.id, id)).get();
  if (run) recordLastRun(db, run.key, run.feature, outcome.status, now);
}

/** Notes when an AI action keyed `key` last finished, for its button's hover. Also for AI calls that are not background runs. */
export function recordLastRun(db: AppDatabase, key: string, feature: string, status: "done" | "failed" = "done", at = new Date()): void {
  db.insert(aiLastRuns)
    .values({ runKey: key, feature, status, finishedAt: at })
    .onConflictDoUpdate({ target: aiLastRuns.runKey, set: { feature, status, finishedAt: at } })
    .run();
}

export interface LastRun {
  at: Date;
  status: "done" | "failed";
}

/** When the AI action keyed `key` last finished, or null if it never has. */
export function lastRun(db: AppDatabase, key: string): LastRun | null {
  const row = db.select().from(aiLastRuns).where(eq(aiLastRuns.runKey, key)).get();
  return row ? { at: row.finishedAt, status: row.status } : null;
}

const lastRunFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The hover line for an AI button: when it last ran, or that it has not yet. */
export function lastRunNote(run: LastRun | null): string {
  if (!run) return "Not run with AI yet.";
  return `Last run with AI: ${lastRunFmt.format(run.at)}${run.status === "failed" ? " (it failed)" : ""}.`;
}

/** lastRunNote for a key, in one call. */
export function lastRunTitle(db: AppDatabase, key: string): string {
  return lastRunNote(lastRun(db, key));
}

/**
 * Runs left "running" belong to a lock or a restart that cut them short: no
 * code is still working on them in this unlocked session. Marks them failed,
 * and drops finished runs past KEEP_RUNS_MS. Call once per unlock.
 */
export function closeInterruptedRuns(db: AppDatabase, now = new Date()): number {
  const n = db
    .update(aiRuns)
    .set({ status: "failed", message: INTERRUPTED_MESSAGE, finishedAt: now })
    .where(eq(aiRuns.status, "running"))
    .run().changes;
  db.delete(aiRuns)
    .where(lt(aiRuns.createdAt, new Date(now.getTime() - KEEP_RUNS_MS)))
    .run();
  return n;
}

/** What the header shows: every running run, and finished ones not yet seen from the last day. Newest first. */
export function listActiveRuns(db: AppDatabase, now = new Date(), limit = 20): RunView[] {
  const rows = db
    .select()
    .from(aiRuns)
    .where(or(eq(aiRuns.status, "running"), and(isNull(aiRuns.seenAt), gte(aiRuns.finishedAt, new Date(now.getTime() - NOTICE_WINDOW_MS)))))
    .orderBy(desc(aiRuns.createdAt))
    .limit(limit)
    .all();
  return rows.map((r) => ({
    id: r.id,
    feature: r.feature,
    label: r.label,
    href: r.href,
    status: r.status,
    message: r.message,
    resultHref: r.resultHref,
    startedAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  }));
}

/** Dismisses finished notices. Running runs are left alone. */
export function markRunsSeen(db: AppDatabase, ids: readonly string[], now = new Date()): number {
  if (ids.length === 0) return 0;
  return db
    .update(aiRuns)
    .set({ seenAt: now })
    .where(and(inArray(aiRuns.id, [...ids].slice(0, 100)), or(eq(aiRuns.status, "done"), eq(aiRuns.status, "failed"))))
    .run().changes;
}
