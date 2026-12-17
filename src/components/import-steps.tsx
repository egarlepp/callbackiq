import { ArrowRight, Check, ListChecks } from "lucide-react";
import Link from "next/link";
import { FoldCard } from "@/components/fold-card";
import { importProgress, type ImportStep } from "@/lib/ingest/import-steps";

const MARK: Record<ImportStep["state"], string> = {
  done: "border-people bg-people text-white",
  next: "border-accent bg-accent text-on-accent",
  todo: "border-line-2 bg-surface text-ink",
  waiting: "border-line-2 bg-surface-2 text-muted",
};

/** The steps for one import, in order: which are done, which is next, and what each one feeds. */
export function ImportSteps({ steps }: { steps: ImportStep[] }) {
  const progress = importProgress(steps);
  const next = steps.find((s) => s.state === "next");
  const summary = next ? `Next: ${next.title}` : "Every step is done.";
  return (
    <FoldCard
      storageKey="import-steps"
      id="steps"
      className="mb-8 scroll-mt-24"
      title="Steps for this import"
      icon={<ListChecks />}
      summary={summary}
      actions={
        <span className="text-sm font-semibold text-muted">
          {progress.done} of {progress.total} required done
        </span>
      }
    >
      <ol className="grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.id} className={`flex gap-3 ${s.state === "waiting" ? "opacity-70" : ""}`}>
            <span
              className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-extrabold ${MARK[s.state]}`}
              aria-label={s.state === "done" ? "Done" : s.state === "next" ? "Next" : s.state === "waiting" ? "Waiting" : "Not done"}
            >
              {s.state === "done" ? <Check className="size-4" aria-hidden /> : i + 1}
            </span>
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-x-2 font-bold text-ink">
                {s.href && s.state !== "waiting" ? (
                  <Link href={s.href} title={`Go to: ${s.title}`} className="hover:underline">
                    {s.title}
                  </Link>
                ) : (
                  s.title
                )}
                {s.state === "next" ? (
                  <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-on-accent">Next</span>
                ) : null}
                {s.optional ? <span className="text-xs font-semibold text-muted">optional</span> : null}
              </p>
              <p className="mt-0.5 text-muted">
                {s.state === "waiting" && s.needs ? `Needs ${s.needs}. ` : null}
                {s.why}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1 font-semibold text-muted">
                  <ArrowRight className="size-3" aria-hidden />
                  Feeds
                </span>
                {s.feeds.map((feed, j) =>
                  feed.href ? (
                    <Link key={j} href={feed.href} title={`Open ${feed.label}`} className="font-semibold text-accent-text hover:underline">
                      {feed.label}
                    </Link>
                  ) : (
                    <span key={j} className="text-ink">
                      {feed.label}
                    </span>
                  ),
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </FoldCard>
  );
}
