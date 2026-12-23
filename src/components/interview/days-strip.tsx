"use client";

import { useState, type ReactNode } from "react";

export interface DayTab {
  key: string;
  label: string;
  sub: string;
  /** "call" is the interview itself; "late" has steps past their date. */
  tone: "plain" | "call" | "late" | "done";
  body: ReactNode;
}

/** The days around an interview as a row of tabs; the chosen day's steps show under it. */
export function DaysStrip({ days, initial }: { days: DayTab[]; initial: string }) {
  const [picked, setPicked] = useState(initial);
  const day = days.find((d) => d.key === picked) ?? days.find((d) => d.key === initial) ?? days[0];
  if (!day) return null;
  return (
    <div>
      <div role="group" aria-label="Days around the interview" className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2">
        {days.map((d) => {
          const on = d.key === day.key;
          return (
            <button
              key={d.key}
              type="button"
              title={`Show ${d.label}`}
              aria-pressed={on}
              onClick={() => setPicked(d.key)}
              className={`rounded-lg border-2 px-3 py-2 text-left transition-colors ${
                d.tone === "call"
                  ? `bg-accent text-on-accent ${on ? "border-ink" : "border-accent hover:brightness-110"}`
                  : on
                    ? "border-accent bg-surface"
                    : "border-transparent bg-surface-2 hover:border-line-2"
              }`}
            >
              <span className={`block text-sm font-bold ${d.tone === "call" ? "" : "text-ink"}`}>{d.label}</span>
              <span className={`block text-xs ${d.tone === "call" ? "" : d.tone === "late" ? "font-bold text-product" : d.tone === "done" ? "font-bold text-people" : "text-muted"}`}>{d.sub}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-4">{day.body}</div>
    </div>
  );
}
