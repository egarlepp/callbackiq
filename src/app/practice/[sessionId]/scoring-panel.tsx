"use client";

import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { RunNotice } from "@/lib/app/run-notices";

const POLL_MS = 1_500;

/*
 * Shown on the practice page while Claude scores the answer in the background.
 * When the score is saved it opens the feedback, as the old waiting button did;
 * the user can also leave, and the header pill takes them there later.
 */
export function ScoringPanel({ runId, question }: { runId: string; question: string }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch("/api/runs", { cache: "no-store" });
        if (!res.ok || stopped) return;
        const body = (await res.json()) as { locked: boolean; runs: RunNotice[] };
        const run = body.runs.find((r) => r.id === runId);
        if (!run) {
          router.refresh();
          return;
        }
        if (run.status === "running") return;
        stopped = true;
        if (run.status === "done" && run.resultHref) {
          void fetch("/api/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seen: [runId] }) }).catch(() => undefined);
          router.push(run.resultHref);
        } else router.refresh();
      } catch {
        // The next tick tries again.
      }
    };
    const t = setInterval(() => void check(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [runId, router]);

  return (
    <section role="status" className="flex items-start gap-3 rounded-xl border border-line bg-surface p-5">
      <LoaderCircle className="mt-0.5 size-5 shrink-0 animate-spin text-accent-text" aria-hidden />
      <div className="min-w-0 text-sm">
        <h2 className="text-base font-bold text-ink">Claude is scoring your answer</h2>
        <p className="mt-1 text-muted">
          Scoring &ldquo;{question}&rdquo; and writing a suggested answer. The feedback opens here when it is ready. You can also leave this page: the
          pill in the header shows when it is done and takes you to it.
        </p>
      </div>
    </section>
  );
}
