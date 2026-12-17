"use client";

import { LayoutList, PanelsLeftBottom, Route } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { ASK_VIEW_COOKIE, type AskView } from "@/lib/questions/ask-views";

const VIEWS: readonly { view: AskView; label: string; title: string; icon: typeof LayoutList }[] = [
  { view: "table", label: "Table", title: "Table: every question with its tags, for tagging and editing in bulk", icon: LayoutList },
  { view: "stages", label: "By stage", title: "By stage: one stage of the process at a time, built around your next interview", icon: Route },
  { view: "lists", label: "Lists", title: "Lists: ready-made lists on the left, one question in a side panel", icon: PanelsLeftBottom },
];

/**
 * Switches how Questions to ask looks. The choice is in the URL (?view=) and
 * remembered in a cookie, so the page opens on the last look picked.
 */
export function AskViewSwitch({ current, hrefs }: { current: AskView; hrefs: Record<AskView, string> }) {
  useEffect(() => {
    document.cookie = `${ASK_VIEW_COOKIE}=${current}; path=/; max-age=31536000; samesite=lax`;
  }, [current]);
  return (
    <nav aria-label="How the page looks" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {VIEWS.map((v) => {
        const on = v.view === current;
        return (
          <Link
            key={v.view}
            href={hrefs[v.view]}
            title={v.title}
            aria-current={on ? "page" : undefined}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-[13px] font-bold transition-colors [&_svg]:size-4 ${on ? "bg-thead text-white" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
          >
            <v.icon aria-hidden />
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}
