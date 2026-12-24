"use client";

import { CheckCircle2, ChevronDown, ExternalLink, LoaderCircle, X, XCircle } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LOCAL_RUN_FEATURES } from "@/lib/app/local-runs";
import { agoLabel, belongsTo, newlyFinished, openHref, pathOf, pillState, shouldRefresh, splitRuns, type RunNotice } from "@/lib/app/run-notices";

/*
 * Every Claude run in the header. Polls /api/runs (every 2 s while something
 * runs, every 5 s otherwise; the endpoint never counts as activity, so
 * auto-lock still works). Shows:
 * - on the run's own page, a card at the bottom right saying Claude is working,
 *   and when it ends, a done or failed notice there;
 * - on every page, a pill in the header while it runs, which turns into a done
 *   (or failed) pill when it ends. Clicking that opens the result and the pill
 *   goes away. With several runs the pill counts them and opens a list;
 * - a refresh of the page a run belongs to when it ends, if that page is open.
 */

const FAST_MS = 2_000;
const SLOW_MS = 5_000;
/** At most this many finished notices are stacked; the rest wait their turn. */
const MAX_NOTICES = 3;

async function fetchRuns(): Promise<RunNotice[] | null> {
  try {
    const res = await fetch("/api/runs", { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { locked: boolean; runs: RunNotice[] };
    return body.locked ? [] : body.runs;
  } catch {
    return null;
  }
}

function markSeen(ids: string[]): void {
  if (ids.length === 0) return;
  void fetch("/api/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seen: ids }) }).catch(() => undefined);
}

function useBackgroundRuns() {
  const [runs, setRuns] = useState<RunNotice[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const pathname = usePathname();
  const router = useRouter();
  const prev = useRef<RunNotice[] | null>(null);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const poll = useCallback(async () => {
    const next = await fetchRuns();
    if (!next) return;
    if (shouldRefresh(pathRef.current, newlyFinished(prev.current, next))) router.refresh();
    prev.current = next;
    setRuns(next);
    setNow(Date.now());
  }, [router]);

  const anyRunning = runs.some((r) => r.status === "running");
  useEffect(() => {
    void poll();
    const t = setInterval(() => void poll(), anyRunning ? FAST_MS : SLOW_MS);
    return () => clearInterval(t);
  }, [poll, anyRunning, pathname]);
  // A form submit may have just started a run (often redirecting back to the same page), so look again soon.
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const onSubmit = () => {
      for (const ms of [400, 1_500]) timers.push(setTimeout(() => void poll(), ms));
    };
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      timers.forEach(clearTimeout);
    };
  }, [poll]);

  const dismiss = useCallback((ids: string[]) => {
    markSeen(ids);
    setRuns((rs) => rs.filter((r) => r.status === "running" || !ids.includes(r.id)));
    prev.current = (prev.current ?? []).filter((r) => r.status === "running" || !ids.includes(r.id));
  }, []);

  return { runs, now, pathname, dismiss };
}

/** Fixed colors, not theme tokens: the header is navy in both themes. */
const PILL = "flex h-9 max-w-[13rem] items-center gap-1.5 rounded-full border px-3 text-sm font-semibold";
const DONE_PILL = "border-emerald-400/60 bg-emerald-400/15 text-white hover:bg-emerald-400/25";
const FAILED_PILL = "border-red-400/60 bg-red-400/15 text-white hover:bg-red-400/25";

/** The header pill plus the bottom-right cards. Render once, inside the unlocked header. */
export function BackgroundRuns() {
  const { runs, now, pathname, dismiss } = useBackgroundRuns();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const { running, finished } = splitRuns(runs);
  const here = running.filter((r) => pathOf(r.href) === pathname);
  const pageNotices = finished.filter((r) => belongsTo(r, pathname));
  const notices = pageNotices.slice(0, MAX_NOTICES);
  const pill = pillState(runs);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (pill.kind === "none") setOpen(false);
  }, [pill.kind]);

  let pillNode: React.ReactNode = null;
  if (pill.kind === "finished" && pill.run) {
    const r = pill.run;
    const ok = r.status === "done";
    pillNode = (
      <Link
        href={openHref(r)}
        onClick={() => dismiss([r.id])}
        title={ok ? `${r.label} is done. Click to open it.` : `${r.label} failed. Click to open its page and try again.`}
        className={`${PILL} ${ok ? DONE_PILL : FAILED_PILL}`}
      >
        {ok ? <CheckCircle2 className="size-4 shrink-0 text-emerald-300" aria-hidden /> : <XCircle className="size-4 shrink-0 text-red-300" aria-hidden />}
        <span className="truncate">{r.label}</span>
        <span className="shrink-0 text-xs font-bold tracking-wide uppercase opacity-80">{ok ? "Done" : "Failed"}</span>
      </Link>
    );
  } else if (pill.kind !== "none") {
    const isRunning = pill.kind === "running";
    const text = isRunning ? (pill.label ?? `${pill.count} running`) : `${pill.count} finished${pill.failed ? `, ${pill.failed} failed` : ""}`;
    const title = isRunning
      ? `${pill.count === 1 ? "This is" : `${pill.count} things are`} running in the background and keep going if you leave the page. Click to see what.`
      : "Finished in the background. Click to open the results.";
    pillNode = (
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={title}
        className={`${PILL} ${isRunning ? "border-teal/50 bg-navy-line text-teal hover:text-white" : DONE_PILL}`}
      >
        {isRunning ? (
          <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
        ) : (
          <CheckCircle2 className="size-4 shrink-0 text-emerald-300" aria-hidden />
        )}
        <span className="truncate">{text}</span>
        {isRunning && pill.finished ? <span className="shrink-0 rounded-full bg-emerald-400/25 px-1.5 text-xs text-white">{pill.finished} done</span> : null}
        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      </button>
    );
  }

  return (
    <>
      {pillNode ? (
        <div ref={box} className="relative">
          {pillNode}
          {open ? (
            <div className="absolute right-0 z-50 mt-2 w-80 rounded-lg border border-line bg-surface p-2 text-text shadow-lg">
              {running.length ? (
                <>
                  <p className="px-2 pt-1 pb-2 text-xs text-muted">Work keeps going if you leave the page. This pill shows when each one is done.</p>
                  <ul className="space-y-1">
                    {running.map((r) => (
                      <li key={r.id}>
                        <Link href={r.href} title={`Go to the page for ${r.label}`} className="flex items-start gap-2 rounded-md px-2 py-2 hover:bg-surface-2">
                          <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-accent-text" aria-hidden />
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-ink">{r.label}</span>
                            <span className="block text-xs text-muted">Started {agoLabel(r.startedAt, now)}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {finished.length ? (
                <>
                  <div className={`flex items-center justify-between px-2 pb-1 ${running.length ? "mt-2 border-t border-line pt-2" : "pt-1"}`}>
                    <p className="text-xs font-semibold text-muted">Finished</p>
                    <button
                      type="button"
                      onClick={() => dismiss(finished.map((r) => r.id))}
                      title="Clear every finished run from the header"
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-ink"
                    >
                      <X className="size-3.5" aria-hidden />
                      Clear all
                    </button>
                  </div>
                  <ul className="space-y-1">
                    {finished.map((r) => {
                      const ok = r.status === "done";
                      return (
                        <li key={r.id}>
                          <Link
                            href={openHref(r)}
                            onClick={() => dismiss([r.id])}
                            title={ok ? `Open ${r.label}` : `Open the page for ${r.label} to try again`}
                            className="flex items-start gap-2 rounded-md px-2 py-2 hover:bg-surface-2"
                          >
                            {ok ? (
                              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-people" aria-hidden />
                            ) : (
                              <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                            )}
                            <span className="min-w-0">
                              <span className="block text-sm font-semibold text-ink">
                                {r.label} {ok ? "is done" : "failed"}
                              </span>
                              {r.message ? <span className="block text-xs text-muted">{r.message}</span> : null}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {here.length || notices.length ? (
        <div className="fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 text-text" aria-live="polite">
          {here.map((r) => (
            <div key={r.id} role="status" className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3 shadow-lg">
              <LoaderCircle className="mt-0.5 size-5 shrink-0 animate-spin text-accent-text" aria-hidden />
              <div className="min-w-0 text-sm">
                <p className="font-bold text-ink">{r.label}</p>
                <p className="text-muted">
                  {r.feature && r.feature in LOCAL_RUN_FEATURES ? "Working on this computer" : "The AI is working"}, started {agoLabel(r.startedAt, now)}. You can leave this page: the pill in the header shows when it is done and
                  takes you to the result.
                </p>
              </div>
            </div>
          ))}
          {notices.map((r) => {
            const ok = r.status === "done";
            return (
              <div key={r.id} role={ok ? "status" : "alert"} className={`flex items-start gap-3 rounded-lg border p-3 shadow-lg ${ok ? "border-people/40 bg-surface" : "border-danger/40 bg-surface"}`}>
                {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-people" aria-hidden /> : <XCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-bold text-ink">
                    {r.label} {ok ? "is done" : "failed"}
                  </p>
                  {r.message ? <p className="text-muted">{r.message}</p> : null}
                  <div className="mt-2 flex items-center gap-3">
                    <Link
                      href={openHref(r)}
                      onClick={() => dismiss([r.id])}
                      title={ok ? "Open the result and dismiss this notice" : "Open the page to try again, and dismiss this notice"}
                      className="inline-flex items-center gap-1 font-bold text-accent-text underline"
                    >
                      <ExternalLink className="size-4" aria-hidden />
                      Open
                    </Link>
                    <span className="text-xs text-muted">{r.finishedAt ? agoLabel(r.finishedAt, now) : ""}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismiss([r.id])}
                  title="Dismiss this notice"
                  aria-label="Dismiss"
                  className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            );
          })}
          {pageNotices.length > MAX_NOTICES ? (
            <button
              type="button"
              onClick={() => dismiss(pageNotices.map((r) => r.id))}
              title="Dismiss every finished notice on this page"
              className="flex items-center justify-center gap-1.5 self-end rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted shadow hover:text-ink"
            >
              <X className="size-3.5" aria-hidden />
              {pageNotices.length - MAX_NOTICES} more finished. Dismiss all
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
