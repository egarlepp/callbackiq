"use client";

import { type ReactNode, useState } from "react";
import { METRICS_OPEN_COOKIE } from "@/lib/services/home-metrics";

/**
 * Home's numbers, folded to one line under the banner. Show opens them and
 * they stay open on every visit until Hide; the choice is a cookie, so the
 * page renders open or closed from the start with no flicker.
 */
export function MetricsDisclosure({ open: initial, summary, pinned, action, children }: { open: boolean; summary: ReactNode; pinned?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(initial);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    document.cookie = `${METRICS_OPEN_COOKIE}=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  };
  return (
    <div className="mt-4 rounded-xl border border-navy-line bg-navy-2/60">
      {pinned}
      <div className="flex items-center">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls="home-numbers"
        title={open ? "Hide your numbers" : "Show Readiness, Pipeline and Momentum"}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-left text-sm"
      >
        {summary}
        <span className="ml-auto text-xs font-bold text-teal">{open ? "Hide" : "Show"}</span>
      </button>
      {!open && action ? <div className="shrink-0 pr-3">{action}</div> : null}
      </div>
      {open ? (
        <div id="home-numbers" className="px-4 pb-4 [&>section]:!mt-0">
          {children}
        </div>
      ) : null}
    </div>
  );
}
