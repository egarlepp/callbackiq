"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

/**
 * Calls `onTarget` with the address the page was opened at, and again each
 * time a link leads back into the same page. A plain "#…" link fires
 * hashchange, but one through the router does not, so clicks and changes to
 * the query are watched too.
 */
export function usePageLink(onTarget: (url: URL, from: "load" | "link" | "query") => void): void {
  const search = useSearchParams();
  const call = useEffectEvent(onTarget);

  useEffect(() => {
    call(new URL(window.location.href), "load");
    const onHash = () => call(new URL(window.location.href), "link");
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href*='#']") : null;
      if (link && link.origin === window.location.origin && link.pathname === window.location.pathname) call(new URL(link.href), "link");
    };
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);

  useEffect(() => {
    call(new URL(window.location.href), "query");
  }, [search]);
}

/** The element a URL's "#…" names, if it is on the page. */
export function hashTarget(url: URL): HTMLElement | null {
  if (url.hash.length < 2) return null;
  try {
    return document.getElementById(decodeURIComponent(url.hash.slice(1)));
  } catch {
    return null;
  }
}
