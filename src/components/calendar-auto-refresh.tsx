"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Reads the calendars once in the background when Home opens with stale
 * invites, then refreshes the page so new possible interviews show. Renders
 * nothing; the kept invites are on screen meanwhile.
 */
export function CalendarAutoRefresh({ action }: { action: () => Promise<void> }) {
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    action()
      .then(() => router.refresh())
      .catch(() => undefined);
  }, [action, router]);
  return null;
}
