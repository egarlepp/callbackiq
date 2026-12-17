"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PAGE_GUTTER } from "./page-gutter";
import { CRUMB_BAR_ID } from "./pinned-top";

/** One step of a breadcrumb trail. A crumb without href is shown as plain text. */
export type Crumb = { label: string; href?: string };

/**
 * Where a nested page sits (Jobs › Company › Job), each step a link back up.
 * Drawn in the strip pinned under the header bar (see PinnedTop), so the trail
 * stays in view while the page scrolls. Top-level pages have no trail: the nav
 * bar already shows where they are.
 */
export function Breadcrumbs({ items, className = "" }: { items: Crumb[]; className?: string }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  // Layout effect: on in-app navigation the trail lands in the strip before the first paint.
  useLayoutEffect(() => setTarget(document.getElementById(CRUMB_BAR_ID)), []);
  const shown = items.filter((c) => c.label.trim());
  if (!shown.length || !target) return null;
  const last = shown.length - 1;
  return createPortal(
    <nav aria-label="Breadcrumb" className={`py-2 ${PAGE_GUTTER} ${className}`}>
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-bold uppercase tracking-[0.14em]">
        {shown.map((c, i) => (
          <li key={`${i}-${c.label}`} className="inline-flex min-w-0 items-center gap-1.5">
            {i > 0 ? <ChevronRight className="size-3.5 shrink-0 text-[#6F86A0]" aria-hidden /> : null}
            {c.href ? (
              <Link
                href={c.href}
                title={`Go to ${c.label}`}
                aria-current={i === last ? "page" : undefined}
                className={`rounded-sm underline-offset-4 hover:underline focus-visible:underline ${i === last ? "text-white" : "text-teal"}`}
              >
                {c.label}
              </Link>
            ) : (
              <span className={i === last ? "text-white" : "text-on-brand-muted"}>{c.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>,
    target,
  );
}
