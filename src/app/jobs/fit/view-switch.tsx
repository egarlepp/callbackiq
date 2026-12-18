"use client";

import { Columns2, Grid3x3, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { FIT_VIEW_COOKIE, type FitView } from "@/lib/jobs/fit";

const VIEWS: readonly { view: FitView; label: string; title: string; icon: typeof Columns2 }[] = [
  { view: "readiness", label: "Readiness", title: "Readiness: your numbers, the gaps, then a card per competency", icon: LayoutDashboard },
  { view: "side", label: "Side by side", title: "Side by side: the posting with Claude's evidence marked, the competencies beside it", icon: Columns2 },
  { view: "matrix", label: "Matrix", title: "Matrix: every question against every competency; an empty column is a gap", icon: Grid3x3 },
];

/** Switches how Job Fit shows a job. The choice is in the URL (?view=) and remembered in a cookie. */
export function FitViewSwitch({ current, hrefs }: { current: FitView; hrefs: Record<FitView, string> }) {
  useEffect(() => {
    document.cookie = `${FIT_VIEW_COOKIE}=${current}; path=/; max-age=31536000; samesite=lax`;
  }, [current]);
  return (
    <nav aria-label="How Job Fit shows this job" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {VIEWS.map((v) => {
        const on = v.view === current;
        return (
          <Link
            key={v.view}
            href={hrefs[v.view]}
            title={v.title}
            aria-current={on ? "page" : undefined}
            className={`inline-flex size-9 items-center justify-center rounded-md transition-colors [&_svg]:size-[18px] ${on ? "bg-thead text-white" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
          >
            <v.icon aria-hidden />
            <span className="sr-only">{v.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
