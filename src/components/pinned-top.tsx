"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** The element breadcrumbs portal into, directly under the header bar. */
export const CRUMB_BAR_ID = "crumb-bar";

/** CSS variable on <html> holding the pinned block's height, for sticky bars and anchor jumps below it. */
export const PINNED_TOP_VAR = "--pinned-top";

/**
 * Keeps the header bar, and the breadcrumb strip under it, pinned to the top of the
 * window while the page scrolls beneath. Publishes its height as --pinned-top so other
 * sticky elements sit just below it and #anchor links don't land under it.
 */
export function PinnedTop({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty(PINNED_TOP_VAR, `${Math.ceil(el.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty(PINNED_TOP_VAR);
    };
  }, []);
  return (
    // z-40 keeps the nav menus, which drop below the bar, above page content.
    <div ref={ref} className="pinned-top sticky top-0 z-40">
      {children}
      {/* Empty (and hidden) on pages without breadcrumbs. */}
      <div id={CRUMB_BAR_ID} className="border-b border-navy-line bg-navy-2 empty:hidden" />
    </div>
  );
}
