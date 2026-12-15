"use client";

import { Briefcase, Building2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

type Tab = "job" | "company";

const TABS: { key: Tab; label: string; icon: typeof Briefcase }[] = [
  { key: "job", label: "This job", icon: Briefcase },
  { key: "company", label: "This company", icon: Building2 },
];

/**
 * The two panels of the job page's "About this" card. Both panels are
 * rendered on the server; this only switches which one shows.
 */
export function AboutTabs({ job, company, companyName, initial = "job" }: { job: ReactNode; company: ReactNode; companyName: string | null; initial?: Tab }) {
  const [active, setActive] = useState<Tab>(initial);
  const refs = useRef<Record<Tab, HTMLButtonElement | null>>({ job: null, company: null });

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next: Tab = active === "job" ? "company" : "job";
    setActive(next);
    refs.current[next]?.focus();
  }

  return (
    <div>
      <div role="tablist" aria-label="About this" onKeyDown={onKey} className="mb-5 flex gap-1 border-b border-line">
        {TABS.map((t) => {
          const on = t.key === active;
          const Icon = t.icon;
          const label = t.key === "company" && companyName ? `${t.label}: ${companyName}` : t.label;
          return (
            <button
              key={t.key}
              ref={(el) => {
                refs.current[t.key] = el;
              }}
              type="button"
              role="tab"
              id={`about-tab-${t.key}`}
              aria-selected={on}
              aria-controls={`about-panel-${t.key}`}
              tabIndex={on ? 0 : -1}
              title={`Show ${t.label.toLowerCase()}`}
              onClick={() => setActive(t.key)}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2 text-sm font-bold transition-colors ${
                on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              <Icon className={`size-4 ${on ? "text-accent-text" : ""}`} aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
      <div id="about-panel-job" role="tabpanel" aria-labelledby="about-tab-job" hidden={active !== "job"}>
        {job}
      </div>
      <div id="about-panel-company" role="tabpanel" aria-labelledby="about-tab-company" hidden={active !== "company"}>
        {company}
      </div>
    </div>
  );
}
