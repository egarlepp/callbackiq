import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PAGE_SIZES, pageWindow } from "@/lib/questions/bank-view";

const CELL = "inline-flex size-8 items-center justify-center rounded-md border text-[13px] font-bold [&_svg]:size-4";

/**
 * Rows-per-page choice (10, 25, 50, 100) and page numbers, shared by every paged
 * table. Plain links: the page and size live in the URL with the filters and
 * sort, so Back and a reload land on the same page.
 */
export function TablePager({
  page,
  pages,
  total,
  from,
  to,
  size,
  hrefFor,
  sizeHref,
  compact = false,
  noun = "rows",
}: {
  page: number;
  pages: number;
  total: number;
  from: number;
  to: number;
  size: number;
  hrefFor: (page: number) => string;
  sizeHref: (size: number) => string;
  /** The short version above the table: counts and arrows only. */
  compact?: boolean;
  /** What a row is, for hover text: "Show 25 questions per page". */
  noun?: string;
}) {
  if (!total) return null;
  const arrow = (to: number, label: string, icon: ReactNode) =>
    to < 1 || to > pages ? (
      <span aria-hidden className={`${CELL} border-line text-muted opacity-40`}>
        {icon}
      </span>
    ) : (
      <Link href={hrefFor(to)} title={label} className={`${CELL} border-line-2 text-ink hover:bg-surface-2`}>
        {icon}
        <span className="sr-only">{label}</span>
      </Link>
    );
  return (
    <nav aria-label={compact ? "Pages (top)" : "Pages"} className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted">
      <div className="flex flex-wrap items-center gap-3">
        <span>
          Showing <b className="text-ink">{from === to ? from : `${from}–${to}`}</b> of {total}
        </span>
        {compact ? null : (
          <span className="flex items-center gap-1">
            Rows per page
            {PAGE_SIZES.map((s) =>
              s === size ? (
                <span key={s} aria-current="true" className="rounded-md bg-surface-2 px-2 py-0.5 font-bold text-accent-text">
                  {s}
                </span>
              ) : (
                <Link
                  key={s}
                  href={sizeHref(s)}
                  title={`Show ${s} ${noun} per page`}
                  className="rounded-md px-2 py-0.5 font-semibold text-ink hover:bg-surface-2"
                >
                  {s}
                </Link>
              ),
            )}
          </span>
        )}
      </div>
      {pages > 1 ? (
        <div className="flex items-center gap-1">
          {arrow(page - 1, "Previous page", <ChevronLeft aria-hidden />)}
          {compact ? (
            <span className="px-2">
              Page <b className="text-ink">{page}</b> of {pages}
            </span>
          ) : (
            pageWindow(page, pages).map((n, i) =>
              n === "gap" ? (
                <span key={`gap-${i}`} aria-hidden className="px-1">
                  …
                </span>
              ) : n === page ? (
                <span key={n} aria-current="page" className={`${CELL} border-accent bg-accent text-on-accent`}>
                  {n}
                </span>
              ) : (
                <Link key={n} href={hrefFor(n)} title={`Go to page ${n}`} className={`${CELL} border-line-2 text-ink hover:bg-surface-2`}>
                  {n}
                </Link>
              ),
            )
          )}
          {arrow(page + 1, "Next page", <ChevronRight aria-hidden />)}
        </div>
      ) : null}
    </nav>
  );
}
