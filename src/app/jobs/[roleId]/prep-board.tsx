"use client";

import { CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

/*
 * The prep steps board: one column per day, drawn by the server and handed in
 * as ready cards. This part only holds what the browser decides: which kind of
 * step is picked in the filter, and which finished days are opened again.
 */

export interface BoardColumnView {
  key: string;
  label: string;
  /** "Wed, Mar 11", with "today" added when it is. */
  dateLabel: string | null;
  today: boolean;
  done: number;
  total: number;
  complete: boolean;
  icon: ReactNode;
  cards: { id: string; filter: string; node: ReactNode }[];
}

export interface BoardFilterView {
  key: string;
  label: string;
  count: number;
  /** Border and text color, matching the pill on the cards. */
  tone: string;
}

const pill = "rounded-full border px-2 text-[11px] leading-[18px] font-semibold";

export function PrepBoard({ columns, filters, total }: { columns: readonly BoardColumnView[]; filters: readonly BoardFilterView[]; total: number }) {
  const [filter, setFilter] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const anyFolded = columns.some((c) => c.complete);
  return (
    <>
      {filters.length > 1 || anyFolded ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-1.5 text-xs text-muted">
          {filters.length > 1 ? (
            <>
              <span>Show</span>
              <button type="button" onClick={() => setFilter(null)} aria-pressed={filter === null} title="Show every step at full strength" className={`${pill} ${filter === null ? "border-ink bg-ink text-bg" : "border-line text-ink hover:bg-surface-2"}`}>
                All&nbsp;<span className="opacity-70">{total}</span>
              </button>
              {filters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(filter === f.key ? null : f.key)}
                  aria-pressed={filter === f.key}
                  title={filter === f.key ? `Showing the ${f.label} steps. Click to show all` : `Pick out the ${f.label} steps; the others fade`}
                  className={`${pill} ${filter === f.key ? "border-ink bg-ink text-bg" : `${f.tone} hover:bg-surface-2`}`}
                >
                  {f.label}&nbsp;<span className="opacity-70">{f.count}</span>
                </button>
              ))}
            </>
          ) : null}
          {anyFolded ? <span className="ml-auto">A finished day folds away. Click it to open it again.</span> : null}
        </div>
      ) : null}
      <div className="flex flex-col lg:flex-row lg:items-stretch">
        {columns.map((c) => {
          const folded = c.complete && !opened.has(c.key);
          if (folded) {
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => toggle(c.key)}
                aria-expanded={false}
                title={`${c.label}: all ${c.total} done. Click to open`}
                className="flex shrink-0 items-center gap-2 border-b border-line bg-people-soft px-4 py-2 text-left hover:brightness-95 lg:w-11 lg:flex-col lg:border-r lg:border-b-0 lg:px-0 lg:py-2.5"
              >
                <span className="text-people [&_svg]:size-4" aria-hidden>
                  {c.icon}
                </span>
                <CheckCircle2 className="size-4 text-people" aria-hidden />
                <span className="text-[11px] font-bold tracking-wider text-ink uppercase lg:[writing-mode:vertical-rl]">{c.label}</span>
                <span className="text-[11px] text-muted lg:[writing-mode:vertical-rl]">
                  {c.done} of {c.total} done
                </span>
                <ChevronRight className="ml-auto size-3.5 text-muted lg:mt-auto lg:ml-0" aria-hidden />
              </button>
            );
          }
          const head = (
            <>
              <span className={`[&_svg]:size-4 ${c.complete ? "text-people" : c.today ? "" : "text-accent-text"}`} aria-hidden>
                {c.icon}
              </span>
              <span className="text-[11px] font-bold tracking-wider uppercase">{c.label}</span>
              <span className={`ml-auto text-[11px] ${c.today ? "text-on-brand-muted" : "text-muted"}`}>
                {c.done} of {c.total}
                {c.complete ? " done" : ""}
              </span>
              {c.complete ? <ChevronLeft className="size-3.5" aria-hidden /> : null}
            </>
          );
          const headClass = `flex w-full items-center gap-1.5 border-b border-line px-3 py-2 text-left ${c.today ? "on-navy border-t-2 border-t-accent bg-navy text-on-brand" : c.complete ? "bg-people-soft text-ink" : "bg-surface-2 text-ink"}`;
          return (
            <section key={c.key} aria-label={c.label} className={`min-w-0 border-b border-line last:border-b-0 lg:flex-1 lg:basis-0 lg:border-r lg:border-b-0 lg:last:border-r-0 ${c.today ? "bg-surface-2" : ""}`}>
              {c.complete ? (
                <button type="button" onClick={() => toggle(c.key)} aria-expanded title={`${c.label}: all ${c.total} done. Click to fold it away`} className={headClass}>
                  {head}
                </button>
              ) : (
                <div className={headClass}>{head}</div>
              )}
              {c.dateLabel ? <p className="px-3 pt-1.5 text-[11px] text-muted">{c.dateLabel}</p> : null}
              <ol className="space-y-2 p-2">
                {c.cards.map((card) => (
                  <li key={card.id} className={`transition-opacity ${filter && card.filter !== filter ? "opacity-35" : ""}`}>
                    {card.node}
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>
    </>
  );
}
