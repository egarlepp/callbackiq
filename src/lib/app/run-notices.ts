/*
 * Pure helpers for the header's background-run chip and notices. No database
 * or server imports: the client component uses them.
 */

export interface RunNotice {
  id: string;
  /** Which kind of work: a Claude feature id, or a local run such as "transcript-times". */
  feature?: string;
  label: string;
  href: string;
  status: "running" | "done" | "failed";
  message: string | null;
  resultHref: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** "just now", "40 s", "3 min", "1 h 5 min": how long ago an ISO time was. */
export function elapsedLabel(iso: string, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** "just now", "40 s ago", "3 min ago". */
export function agoLabel(iso: string, nowMs: number): string {
  const e = elapsedLabel(iso, nowMs);
  return e === "just now" ? e : `${e} ago`;
}

/** The path of an in-app href, without query or hash. */
export function pathOf(href: string): string {
  return href.split(/[?#]/)[0] || "/";
}

/**
 * Runs that finished between two looks, including a quick one that started and
 * ended in between. `before` is null on the first look, when nothing is news.
 */
export function newlyFinished(before: readonly RunNotice[] | null, after: readonly RunNotice[]): RunNotice[] {
  if (!before) return [];
  const alreadyFinished = new Set(before.filter((r) => r.status !== "running").map((r) => r.id));
  return after.filter((r) => r.status !== "running" && !alreadyFinished.has(r.id));
}

const watchedByPage = new Set<string>();

/**
 * For a page that waits for its own run and opens the result itself: the header
 * then leaves that run's end to the page, because a refresh would replace the
 * waiting page before it could open anything. Returns how to give the run back.
 */
export function watchRun(runId: string): () => void {
  watchedByPage.add(runId);
  return () => {
    watchedByPage.delete(runId);
  };
}

/** Whether a page should reload its data now: a run that belongs to it has just finished. */
export function shouldRefresh(pathname: string, finished: readonly RunNotice[]): boolean {
  return finished.some((r) => !watchedByPage.has(r.id) && belongsTo(r, pathname));
}

/** Running runs, then finished notices, each newest first. */
export function splitRuns(runs: readonly RunNotice[]): { running: RunNotice[]; finished: RunNotice[] } {
  return { running: runs.filter((r) => r.status === "running"), finished: runs.filter((r) => r.status !== "running") };
}

/** Whether a run belongs to the page at `pathname`: the page it started on, or the page its result opens. */
export function belongsTo(run: RunNotice, pathname: string): boolean {
  return pathOf(run.href) === pathname || (run.resultHref !== null && pathOf(run.resultHref) === pathname);
}

/** Where a finished run's Open goes. */
export function openHref(run: RunNotice): string {
  return run.resultHref ?? run.href;
}

export type PillState =
  | { kind: "none" }
  | { kind: "running"; count: number; label: string | null; finished: number }
  | { kind: "finished"; count: number; run: RunNotice | null; failed: number };

/**
 * What the header pill shows. It stays while anything runs, then turns into a
 * done (or failed) pill that opens the result, until each one is opened or
 * dismissed. With one run it names it; with several it counts them.
 */
export function pillState(runs: readonly RunNotice[]): PillState {
  const { running, finished } = splitRuns(runs);
  if (running.length)
    return { kind: "running", count: running.length, label: running.length === 1 ? (running[0]?.label ?? null) : null, finished: finished.length };
  if (finished.length)
    return {
      kind: "finished",
      count: finished.length,
      run: finished.length === 1 ? (finished[0] ?? null) : null,
      failed: finished.filter((r) => r.status === "failed").length,
    };
  return { kind: "none" };
}
