"use client";

import { Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { APP_VERSION, formatReleaseDate, recentReleases } from "@/lib/app/release-notes";

const RECENT = recentReleases();

/**
 * The version, in small text at the wordmark's bottom right. Clicking it opens "What's new": the
 * features the last 10 versions added, newest first. It sits outside the home link so
 * a click opens the list instead of navigating.
 */
export function VersionBadge() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const titleId = useId();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Version ${APP_VERSION}. Show what's new`}
        title="What's new"
        onClick={() => setOpen((v) => !v)}
        className="-mb-0.5 rounded px-0.5 text-[11px] leading-none font-semibold text-on-brand-muted hover:text-teal hover:underline focus-visible:text-teal"
      >
        v{APP_VERSION}
      </button>
      {open ? (
        <section
          id={panelId}
          aria-labelledby={titleId}
          className="absolute left-0 z-30 mt-2 flex max-h-[min(70vh,560px)] w-[min(26rem,calc(100vw-2rem))] flex-col rounded-lg border border-navy-trace bg-navy-2 text-white shadow-xl"
        >
          <div className="flex items-center justify-between gap-3 border-b border-navy-line px-4 py-3">
            <div>
              <h2 id={titleId} className="flex items-center gap-2 text-sm font-extrabold text-white">
                <Sparkles className="size-4 text-teal" aria-hidden />
                What&apos;s new in CallbackIQ
              </h2>
              <p className="mt-0.5 pl-6 text-xs text-on-brand-muted">Showing the last {RECENT.length} versions</p>
            </div>
            <button title="Close what's new"
              type="button"
              onClick={close}
              aria-label="Close what's new"
              className="grid size-8 place-items-center rounded-md text-on-brand-muted hover:bg-navy-line hover:text-white"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <div className="overflow-y-auto px-4 py-3">
            {RECENT.map((release, i) => (
              <article key={release.version} className={i > 0 ? "mt-5 border-t border-navy-line pt-4" : undefined}>
                <header className="flex items-baseline justify-between gap-3">
                  <h3 className="text-base font-extrabold text-white">
                    v{release.version}
                    {i === 0 ? (
                      <span className="ml-2 rounded-full bg-teal px-2 py-0.5 align-middle text-[11px] font-bold text-navy">
                        Current
                      </span>
                    ) : null}
                  </h3>
                  <time dateTime={release.date} className="shrink-0 text-xs text-on-brand-muted">
                    {formatReleaseDate(release.date)}
                  </time>
                </header>
                <p className="mt-1 text-sm text-on-brand">{release.summary}</p>
                {release.groups.map((group) => (
                  <div key={group.area} className="mt-3">
                    <h4 className="text-xs font-bold tracking-wider text-teal uppercase">{group.area}</h4>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-[#E4ECF4] marker:text-[#5D7A96]">
                      {group.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
