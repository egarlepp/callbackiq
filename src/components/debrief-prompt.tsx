"use client";

import { MessageSquareText } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PAGE_GUTTER } from "@/components/page-gutter";
import { interviewHref } from "@/lib/links";

/*
 * "How did it go?" under the header on every page, once an interview is over
 * and has no debrief. It never moves you anywhere by itself: the button opens
 * the debrief, and "Not now" stops asking about that interview. Checks again
 * on every page change and once a minute, so it shows up when an interview ends.
 */

const POLL_MS = 60_000;

interface Ask {
  roundId: string;
  roleId: string;
  name: string;
  who: string;
}

async function fetchAsks(): Promise<Ask[] | null> {
  try {
    const res = await fetch("/api/debrief-prompt", { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { locked: boolean; finished: Ask[] };
    return body.locked ? [] : body.finished;
  } catch {
    return null;
  }
}

export function DebriefPrompt() {
  const pathname = usePathname();
  const [asks, setAsks] = useState<Ask[]>([]);
  const load = useCallback(async () => {
    const next = await fetchAsks();
    if (next) setAsks(next);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load, pathname]);

  const notNow = async (roundId: string) => {
    setAsks((prev) => prev.filter((a) => a.roundId !== roundId));
    await fetch("/api/debrief-prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notNow: roundId }) }).catch(() => undefined);
  };

  const latest = asks[0];
  if (!latest) return null;
  const page = interviewHref(latest.roleId, latest.roundId);
  // Already on that interview's page: its After tab is right there.
  if (pathname === page) return null;
  const more = asks.length - 1;
  return (
    <div role="status" className="border-b border-line bg-people-soft text-ink">
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 ${PAGE_GUTTER}`}>
        <MessageSquareText className="size-5 shrink-0 text-people" aria-hidden />
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-bold">How did it go?</span> Your {latest.name} with {latest.who} is over. Jot down your debrief while it&apos;s fresh.
          {more > 0 ? (
            <>
              {" "}
              <Link href="/#this-week-title" title="See every interview still waiting for a debrief in This week on Home" className="font-semibold text-accent-text underline">
                and {more} more
              </Link>
            </>
          ) : null}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={`${page}?tab=after#debrief`}
            title={`Open the debrief for your ${latest.name} with ${latest.who}`}
            className="inline-flex min-h-9 items-center rounded-md bg-accent px-3.5 text-sm font-bold text-on-accent hover:brightness-110"
          >
            Open the debrief
          </Link>
          <button
            type="button"
            onClick={() => void notNow(latest.roundId)}
            title="Stop asking about this interview. It stays in This week on Home."
            className="inline-flex min-h-9 items-center rounded-md px-3 text-sm font-semibold text-ink hover:bg-surface-2"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
