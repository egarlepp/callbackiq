import Link from "next/link";
import type { ReactNode } from "react";

/**
 * An icon-only link for the navy banner, with its label as hover text: the
 * browser's own tooltip (title) and a styled one that shows at once.
 */
export function IconLink({ href, label, icon, primary = false }: { href: string; label: string; icon: ReactNode; primary?: boolean }) {
  return (
    <Link
      href={href}
      title={label}
      aria-label={label}
      className={`group/tip relative grid size-9 place-items-center rounded-md [&_svg]:size-4.5 ${primary ? "bg-teal text-navy hover:brightness-110" : "border border-navy-trace text-white hover:bg-navy-line"}`}
    >
      {icon}
      <span aria-hidden className="pointer-events-none absolute top-full right-0 z-50 mt-1.5 hidden rounded-md bg-white px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-navy shadow-lg group-hover/tip:block group-focus-visible/tip:block">
        {label}
      </span>
    </Link>
  );
}
