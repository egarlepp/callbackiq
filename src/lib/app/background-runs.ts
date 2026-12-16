import { finishRun, insertRun, markRunsSeen, runningRun, type RunSpec } from "../services/ai-runs";
import type { UnlockedContext } from "./runtime";
import { friendlyError } from "./server";

/*
 * Runs a Claude action in the background. The server action records the run,
 * starts the work without waiting for it, and redirects at once, so the user
 * can move around the app while Claude works. The header polls /api/runs and
 * shows a running chip, a banner on the run's page, and a notice when it ends.
 *
 * The work runs in this server process. A lock closes the database under it
 * (its save then fails), and a restart drops it; either way the next unlock
 * marks the run as stopped, so it never shows as running forever.
 */

export interface RunResult {
  /** One line for the notice, such as "Brief written." or why it failed. */
  message: string;
  /** Where Open goes, with the page's own result notice. Defaults to the run's page. */
  href?: string;
  /** True when the work ended without the result it was for (a handled failure). */
  failed?: boolean;
}

export interface StartedRun {
  id: string;
  /** False when a run with the same key was already going; nothing new was started. */
  started: boolean;
}

/**
 * Records the run and starts `work` without awaiting it. A second click while
 * the same key is running starts nothing, so a reload can't double the bill.
 * `work` must not call redirect(); it returns its outcome instead.
 */
export function startBackgroundRun(ctx: UnlockedContext, spec: RunSpec, work: () => Promise<RunResult>): StartedRun {
  const db = ctx.database.db;
  const existing = runningRun(db, spec.key);
  if (existing) return { id: existing.id, started: false };
  const id = insertRun(db, spec);
  void (async () => {
    let outcome: { status: "done" | "failed"; message: string; resultHref: string | null };
    try {
      const r = await work();
      outcome = { status: r.failed ? "failed" : "done", message: r.message, resultHref: r.href ?? null };
    } catch (err) {
      outcome = { status: "failed", message: friendlyError(err), resultHref: null };
    }
    try {
      finishRun(db, id, outcome);
    } catch (err) {
      // The vault locked mid-run and closed this database; the next unlock marks the run as stopped.
      console.warn(`[runs] could not record the end of a ${spec.feature} run: ${err instanceof Error ? err.name : "error"}`);
    }
  })();
  return { id, started: true };
}

/**
 * Runs a short Claude call the page waits for (a mock interview's follow-up),
 * recorded like a background run so the header pill shows it while it runs,
 * also after a reload. The result lands on the page the user is waiting on,
 * so the finished run is marked seen at once and leaves no notice behind.
 * Errors are rethrown for the caller to show.
 */
export async function trackRun<T>(ctx: UnlockedContext, spec: RunSpec, work: () => Promise<T>, message: (result: T) => string): Promise<T> {
  const db = ctx.database.db;
  const id = insertRun(db, spec);
  const close = (outcome: { status: "done" | "failed"; message: string }) => {
    try {
      finishRun(db, id, { ...outcome, resultHref: null });
      markRunsSeen(db, [id]);
    } catch (err) {
      console.warn(`[runs] could not record the end of a ${spec.feature} run: ${err instanceof Error ? err.name : "error"}`);
    }
  };
  try {
    const result = await work();
    close({ status: "done", message: message(result) });
    return result;
  } catch (err) {
    close({ status: "failed", message: friendlyError(err) });
    throw err;
  }
}
