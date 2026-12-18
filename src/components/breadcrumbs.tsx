"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { navTrail, type NavCrumb } from "./nav";
import { PAGE_GUTTER } from "./page-gutter";

/** One step of a breadcrumb trail. A crumb without href is shown as plain text. */
export type Crumb = { label: string; href?: string };

/** The element a page's own breadcrumbs portal into, after the menu trail. */
export const CRUMB_TAIL_ID = "crumb-tail";

const ROW = "flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-bold uppercase tracking-[0.14em]";

function Step({ crumb, first, current }: { crumb: NavCrumb; first: boolean; current: boolean }) {
  return (
    <li className="inline-flex min-w-0 items-center gap-1.5">
      {first ? null : <ChevronRight className="size-3.5 shrink-0 text-[#6F86A0]" aria-hidden />}
      {crumb.menu ? (
        <span title={`In the ${crumb.label} menu`} className="text-on-brand-muted">
          {crumb.label}
        </span>
      ) : crumb.href ? (
        <Link
          href={crumb.href}
          title={`Go to ${crumb.label}`}
          aria-current={current ? "page" : undefined}
          className={`rounded-sm underline-offset-4 hover:underline focus-visible:underline ${current ? "text-white" : "text-teal"}`}
        >
          {crumb.label}
        </Link>
      ) : (
        <span className={current ? "text-white" : "text-on-brand-muted"}>{crumb.label}</span>
      )}
    </li>
  );
}

/**
 * The strip pinned under the header bar. It always starts with where the page sits in the menus
 * (Interviews › Imports), worked out from the address, so no page has to say it again; a nested
 * page adds its own steps after it with <Breadcrumbs>. Home and pages outside the menus have none.
 */
export function CrumbBar() {
  const pathname = usePathname();
  const trail = navTrail(pathname);
  const [hasTail, setHasTail] = useState(false);
  useLayoutEffect(() => {
    const tail = document.getElementById(CRUMB_TAIL_ID);
    if (!tail) return;
    const sync = () => setHasTail(tail.childElementCount > 0);
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(tail, { childList: true });
    return () => observer.disconnect();
  }, [pathname]);
  if (!trail.length) return <div id={CRUMB_TAIL_ID} hidden />;
  return (
    <div className="border-b border-navy-line bg-navy-2">
      <nav aria-label="Breadcrumb" className={`${ROW} py-2 ${PAGE_GUTTER}`}>
        <ol className="contents">
          {trail.map((c, i) => (
            <Step key={`${i}-${c.label}`} crumb={c} first={i === 0} current={!hasTail && c.href === pathname} />
          ))}
        </ol>
        <ol id={CRUMB_TAIL_ID} className="contents" />
      </nav>
    </div>
  );
}

/**
 * A nested page's own steps (Fernbrook › Senior SE), drawn after the menu trail in the pinned
 * strip. Steps the menu trail already shows (Jobs, Imports) are left out, so pages can keep
 * passing their full trail.
 */
export function Breadcrumbs({ items }: { items: Crumb[]; className?: string }) {
  const pathname = usePathname();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  // Layout effect: on in-app navigation the trail lands in the strip before the first paint.
  useLayoutEffect(() => setTarget(document.getElementById(CRUMB_TAIL_ID)), []);
  const base = navTrail(pathname);
  const seen = new Set(base.flatMap((c) => [c.label.toLowerCase(), ...(c.href ? [c.href] : [])]));
  const shown = items.filter((c) => c.label.trim() && !seen.has(c.label.toLowerCase()) && !(c.href && seen.has(c.href)));
  if (!shown.length || !target) return null;
  return createPortal(
    <>
      {shown.map((c, i) => (
        <Step key={`${i}-${c.label}`} crumb={c} first={false} current={c.href ? c.href === pathname : i === shown.length - 1} />
      ))}
    </>,
    target,
  );
}
