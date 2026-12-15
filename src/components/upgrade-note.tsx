import { TrendingUp } from "lucide-react";
import type { AnswerUpgrade } from "@/lib/db/schema";

/** An answer that cost you once, and the stronger version to rehearse. */
export function UpgradeNote({ upgrade, className = "" }: { upgrade: AnswerUpgrade; className?: string }) {
  return (
    <div className={`rounded-lg border border-line bg-surface px-4 py-3 text-sm ${className}`}>
      <p className="mb-2 flex items-center gap-2 font-bold text-ink">
        <TrendingUp className="size-4" aria-hidden />
        Answer upgrade{upgrade.askedIn.length ? <span className="font-normal text-muted"> · {upgrade.askedIn.join(", ")}</span> : null}
      </p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-md bg-danger-soft px-3 py-2">
          <dt className="text-xs font-extrabold tracking-widest text-danger uppercase">What happened</dt>
          <dd className="mt-1 text-ink">{upgrade.whatHappened || "Not recorded"}</dd>
        </div>
        <div className="rounded-md bg-people-soft px-3 py-2">
          <dt className="text-xs font-extrabold tracking-widest text-people uppercase">Stronger answer</dt>
          <dd className="mt-1 text-ink">{upgrade.stronger}</dd>
        </div>
      </dl>
    </div>
  );
}
