"use client";

import { History } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { TimelineKind } from "@/lib/services/jobs";

/** How many entries the list under the calendar shows for the picked kind. */
export const FEED_LIMIT = 3;

const AUDIT_KIND: Record<TimelineKind, string> = { interview: "interview", deadline: "all", meeting: "meeting", stage: "status", outcome: "status", activity: "activity" };

/**
 * The legend under the job calendar doubles as a filter: pick a kind and the
 * list shows its last three entries, and Full audit opens filtered the same way.
 */
export function CalendarFeed({
  kinds,
  items,
  auditHref,
}: {
  kinds: readonly { kind: TimelineKind; label: string; icon: ReactNode }[];
  /** Newest first. */
  items: readonly { kind: TimelineKind; key: string; node: ReactNode }[];
  auditHref: string;
}) {
  const [picked, setPicked] = useState<TimelineKind | null>(null);
  const matching = picked ? items.filter((i) => i.kind === picked) : items;
  const shown = matching.slice(0, FEED_LIMIT);
  const more = matching.length - shown.length;
  const pickedLabel = kinds.find((k) => k.kind === picked)?.label;
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Show entries of one kind">
        {kinds.map((k) => {
          const on = picked === k.kind;
          const count = items.filter((i) => i.kind === k.kind).length;
          return (
            <button
              key={k.kind}
              type="button"
              aria-pressed={on}
              title={on ? `Show every kind again` : `Show the last ${FEED_LIMIT} ${k.label.toLowerCase()} entries (${count} this month)`}
              onClick={() => setPicked(on ? null : k.kind)}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold transition-colors ${
                on ? "bg-ink text-bg [&_svg]:text-bg" : count ? "text-muted hover:bg-surface-2 hover:text-ink" : "text-muted/50"
              }`}
            >
              {k.icon}
              {k.label}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs font-bold tracking-wider text-muted uppercase">
        <span>{pickedLabel ? `Last ${FEED_LIMIT}: ${pickedLabel}` : `Last ${FEED_LIMIT}`}</span>
        {picked ? (
          <button type="button" title="Show every kind again" onClick={() => setPicked(null)} className="font-bold tracking-normal normal-case text-accent-text hover:underline">
            Show all kinds
          </button>
        ) : null}
      </div>
      <ol className="mt-2 space-y-2 text-sm">
        {shown.length ? shown.map((i) => <li key={i.key} className="flex items-start gap-2">{i.node}</li>) : <li className="text-muted">Nothing this month.</li>}
      </ol>
      <div className="mt-3 flex items-center justify-between gap-2">
        <Link
          href={picked ? `${auditHref}?kind=${AUDIT_KIND[picked]}` : auditHref}
          title={pickedLabel ? `Every ${pickedLabel.toLowerCase()} entry for this job` : "Everything that happened on this job"}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm font-bold text-ink hover:bg-surface-2"
        >
          <History className="size-4" aria-hidden />
          {pickedLabel ? `Full audit: ${pickedLabel}` : "Full audit"}
        </Link>
        {more > 0 ? <span className="text-xs text-muted">{more} more this month</span> : null}
      </div>
    </>
  );
}
