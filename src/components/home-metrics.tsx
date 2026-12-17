"use client";

import { Flame, Target, Workflow } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { METRIC_VIEWS, type MetricView } from "@/lib/services/home-metrics";

/*
 * Home banner, bottom: Readiness, Pipeline and Momentum in one strip with
 * tabs. Views with nothing in them are not passed in, so they get no tab. The
 * server picks the default; a tab the user picks sticks for the rest of that
 * day, kept in this browser only.
 */


const META: Record<MetricView, { name: string; title: string; icon: typeof Target }> = {
  readiness: { name: "Readiness", title: "Ready for what's next", icon: Target },
  pipeline: { name: "Pipeline", title: "Your pipeline", icon: Workflow },
  momentum: { name: "Momentum", title: "Your momentum", icon: Flame },
};

const STORAGE_KEY = "callbackiq-home-metrics";

export interface MetricPanel {
  view: MetricView;
  aside: string;
  panel: ReactNode;
}

function readStored(today: string): MetricView | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { view, day } = parsed as { view?: unknown; day?: unknown };
    return day === today && typeof view === "string" && (METRIC_VIEWS as readonly string[]).includes(view) ? (view as MetricView) : null;
  } catch {
    return null;
  }
}

export function HomeMetrics({ panels, initial, today }: { panels: MetricPanel[]; initial: MetricView; today: string }) {
  const [view, setView] = useState<MetricView>(initial);
  const tabs = useRef<Partial<Record<MetricView, HTMLButtonElement | null>>>({});

  // Today's pick, if the user switched earlier today and that view is still here.
  useEffect(() => {
    const stored = readStored(today);
    if (stored && stored !== initial && panels.some((p) => p.view === stored)) setView(stored);
  }, [today, initial, panels]);

  if (!panels.length) return null;
  const active = panels.find((p) => p.view === view) ?? panels[0];
  if (!active) return null;

  const pick = (next: MetricView) => {
    setView(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ view: next, day: today }));
    } catch {
      // Private mode or storage full: the pick just won't stick.
    }
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = panels.findIndex((p) => p.view === active.view);
    const next = panels[(i + (e.key === "ArrowRight" ? 1 : panels.length - 1)) % panels.length];
    if (!next) return;
    pick(next.view);
    tabs.current[next.view]?.focus();
  };

  const ActiveIcon = META[active.view].icon;
  return (
    <section aria-label="Your numbers" className="mt-9">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        {panels.length > 1 ? (
          <div role="tablist" aria-label="Home numbers" onKeyDown={onKey} className="inline-flex rounded-lg border border-navy-line bg-navy-2/70 p-1">
            {panels.map((p) => {
              const Icon = META[p.view].icon;
              const on = p.view === active.view;
              return (
                <button title={`Show ${META[p.view].name}`}
                  key={p.view}
                  ref={(el) => {
                    tabs.current[p.view] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`metrics-tab-${p.view}`}
                  aria-selected={on}
                  aria-controls="metrics-panel"
                  tabIndex={on ? 0 : -1}
                  onClick={() => pick(p.view)}
                  className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-bold transition-colors ${
                    on ? "bg-teal text-navy" : "text-on-brand hover:bg-navy-line hover:text-white"
                  }`}
                >
                  <Icon className="size-4" aria-hidden />
                  {META[p.view].name}
                </button>
              );
            })}
          </div>
        ) : (
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-white">
            <ActiveIcon className="size-4.5 shrink-0 text-teal" aria-hidden />
            {META[active.view].title}
          </h2>
        )}
        <span className="text-xs text-on-brand-muted">{active.aside}</span>
      </div>
      <div id="metrics-panel" role={panels.length > 1 ? "tabpanel" : undefined} aria-labelledby={panels.length > 1 ? `metrics-tab-${active.view}` : undefined}>
        {active.panel}
      </div>
    </section>
  );
}
