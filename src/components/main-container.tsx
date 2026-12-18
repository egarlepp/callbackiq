"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PAGE_GUTTER } from "./page-gutter";

/** Pages that draw their own full-width sections (the home banner) manage their own width. */
const FULL_BLEED = new Set(["/"]);

export function MainContainer({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (FULL_BLEED.has(pathname)) return <main>{children}</main>;
  return <main className={`pt-6 pb-10 ${PAGE_GUTTER}`}>{children}</main>;
}
