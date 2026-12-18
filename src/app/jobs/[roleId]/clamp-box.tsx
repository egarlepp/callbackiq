"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useState, type ReactNode } from "react";

/**
 * Overview's middle column. On wide screens it takes no height of its own: it
 * fills the row, which the left and right columns size, so the three columns
 * end level. "Show more" lets it grow to its full length.
 */
export function ClampBox({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`relative min-w-0 ${open ? "" : "xl:min-h-[28rem]"}`}>
      <div className={open ? "" : "xl:absolute xl:inset-0 xl:overflow-hidden xl:rounded-xl"}>{children}</div>
      {open ? null : <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-24 rounded-b-xl bg-gradient-to-t from-surface via-surface/90 to-transparent xl:block" aria-hidden />}
      <button
        type="button"
        title={open ? `Fit ${label} back to the columns beside it` : `Show all of ${label}`}
        onClick={() => setOpen(!open)}
        className={`hidden items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm font-bold text-accent-text shadow-sm hover:bg-surface-2 xl:inline-flex ${
          open ? "mt-3" : "absolute bottom-3 left-1/2 -translate-x-1/2"
        }`}
      >
        {open ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
        {open ? "Show less" : "Show more"}
      </button>
    </div>
  );
}
