"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { hashTarget, usePageLink } from "@/components/use-page-link";

export interface JobTab {
  key: string;
  label: string;
  icon: ReactNode;
  /** A small count or note beside the label, such as "2" or "R3". */
  badge?: string | null;
  title: string;
  content: ReactNode;
}

/**
 * The job page's tabs. Every panel is rendered on the server and stays in the
 * page while hidden, so half-filled forms survive switching and every old
 * anchor (#interviews, #files, #step-…, #prep-…) still works: a link to an
 * element in a hidden panel opens that panel first, then scrolls to it.
 * The open tab is kept in ?tab= so a refresh or a saved link comes back to it.
 */
export function JobTabs({ tabs, initial }: { tabs: readonly JobTab[]; initial: string }) {
  const [active, setActive] = useState(tabs.some((t) => t.key === initial) ? initial : (tabs[0]?.key ?? ""));
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  usePageLink((url, from) => {
    const el = hashTarget(url);
    const key = el?.closest<HTMLElement>("[data-job-tab]")?.dataset.jobTab;
    if (!el || !key) return;
    // A change to the query alone (a filter, a sort) keeps the scroll unless it opens another tab.
    const scroll = from !== "query" || key !== active;
    setActive(key);
    if (scroll) requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
  });

  function open(key: string) {
    setActive(key);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", key);
    url.hash = "";
    history.replaceState(null, "", url);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.key === active);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    if (!next) return;
    open(next.key);
    refs.current[next.key]?.focus();
  }

  return (
    <div>
      <div role="tablist" aria-label="Job page sections" onKeyDown={onKey} className="mb-5 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <button
              key={t.key}
              ref={(el) => {
                refs.current[t.key] = el;
              }}
              type="button"
              role="tab"
              id={`job-tab-${t.key}`}
              aria-selected={on}
              aria-controls={`job-panel-${t.key}`}
              tabIndex={on ? 0 : -1}
              title={t.title}
              onClick={() => open(t.key)}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-bold transition-colors [&_svg]:size-4 ${
                on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              <span className={on ? "text-accent-text" : ""} aria-hidden>
                {t.icon}
              </span>
              {t.label}
              {t.badge ? <span className="rounded-full border border-line bg-surface-2 px-2 text-[11px] font-bold text-muted tabular-nums">{t.badge}</span> : null}
            </button>
          );
        })}
      </div>
      {tabs.map((t) => (
        <div key={t.key} id={`job-panel-${t.key}`} data-job-tab={t.key} role="tabpanel" aria-labelledby={`job-tab-${t.key}`} hidden={t.key !== active}>
          {t.content}
        </div>
      ))}
    </div>
  );
}
