"use client";

import { Layers, List } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { JOBS_TOGETHER_COOKIE } from "@/lib/jobs/open-closed";

/**
 * One icon button that flips Jobs between open and closed jobs apart (the default) and every job together.
 * The icon shows the current way; the choice is in the URL (?jobs=) and remembered in a cookie.
 */
export function JobsTogetherToggle({ together, href }: { together: boolean; href: string }) {
  useEffect(() => {
    document.cookie = `${JOBS_TOGETHER_COOKIE}=${together ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }, [together]);
  const Icon = together ? List : Layers;
  return (
    <Link
      href={href}
      title={
        together
          ? "Showing all jobs together. Click to show open and closed jobs apart, with Closed folded."
          : "Showing open and closed jobs apart. Click to show all jobs together in one list."
      }
      aria-pressed={together}
      className={`mb-1.5 ml-auto inline-flex size-9 items-center justify-center rounded-lg border transition-colors [&_svg]:size-[18px] ${
        together ? "border-transparent bg-thead text-white" : "border-line bg-surface text-muted hover:bg-surface-2 hover:text-ink"
      }`}
    >
      <Icon aria-hidden />
      <span className="sr-only">{together ? "All jobs together" : "Open and closed jobs apart"}</span>
    </Link>
  );
}
