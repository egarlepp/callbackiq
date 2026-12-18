"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

export interface FitSection {
  id: string;
  label: string;
  icon: ReactNode;
  /** Small muted text after the title. */
  aside?: ReactNode;
  /** Links at the right end of the title bar. */
  actions?: ReactNode;
  open?: boolean;
  content: ReactNode;
}

/**
 * The About this card's Job Fit tab: the job's facts on the left of the top
 * row, links to each section on its right (like the research brief's), then
 * each section as a titled box that folds by its title. Following a link
 * opens its section.
 */
export function JobFitSections({ lead, sections }: { lead: ReactNode; sections: readonly FitSection[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(sections.filter((s) => s.open).map((s) => s.id)));

  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (sections.some((s) => s.id === id)) setOpen((prev) => new Set(prev).add(id));
    // Only on first load: later jumps come from the links below.
  }, []);

  const toggle = (id: string, isOpen: boolean) =>
    setOpen((prev) => {
      if (prev.has(id) === isOpen) return prev;
      const next = new Set(prev);
      if (isOpen) next.add(id);
      else next.delete(id);
      return next;
    });

  const jump = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    toggle(id, true);
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {lead}
        <nav aria-label="Sections of Job Fit" className="ml-auto flex flex-wrap items-center gap-2">
          {sections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              title={`Open and go to ${s.label}`}
              onClick={(e) => jump(e, s.id)}
              className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                open.has(s.id) ? "border-accent bg-accent/10 text-accent-text" : "border-line text-text hover:border-accent hover:text-accent-text"
              }`}
            >
              {s.label}
            </a>
          ))}
        </nav>
      </div>
      {sections.map((s) => (
        <details
          key={s.id}
          id={s.id}
          open={open.has(s.id)}
          onToggle={(e) => toggle(s.id, e.currentTarget.open)}
          className="group/fit scroll-mt-32 overflow-hidden rounded-lg border border-line"
        >
          <summary
            title={open.has(s.id) ? `Fold ${s.label}` : `Open ${s.label}`}
            className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-2 bg-surface-2 px-4 py-2.5 group-open/fit:border-b group-open/fit:border-line hover:bg-surface-2/70 [&::-webkit-details-marker]:hidden"
          >
            <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted transition-transform group-open/fit:rotate-0" aria-hidden />
            <span className="text-accent-text [&_svg]:size-4" aria-hidden>
              {s.icon}
            </span>
            <span className="font-bold text-ink">{s.label}</span>
            {s.aside ? <span className="text-xs text-muted">{s.aside}</span> : null}
            {s.actions ? <span className="ml-auto">{s.actions}</span> : null}
          </summary>
          <div className="px-4 py-3">{s.content}</div>
        </details>
      ))}
    </div>
  );
}
