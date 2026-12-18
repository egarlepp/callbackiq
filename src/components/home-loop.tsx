import { Check, ClipboardList, Mic, Repeat, Trophy, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { startPracticeAction } from "@/app/practice/actions";
import type {
  HomeLoop as Loop,
  LoopColumn,
  LoopKey,
  LoopStage,
  LoopStep,
} from "@/lib/services/home-loop";

/*
 * The loop: Prepare. Practice. Prove. One column per kind of work, each with a
 * ring of what's done, its one next step and a "Then" line. The column to
 * focus on now is outlined and tagged. The job page shows one job's loop with
 * its Before the round / Day of / After the round stage; Home shows the loop
 * across every job (home-cross-loop.tsx) from the same pieces.
 */

export const STAGES: { key: LoopStage; label: string }[] = [
  { key: "before", label: "Before the round" },
  { key: "day-of", label: "Day of" },
  { key: "after", label: "After the round" },
];

export const LOOK: Record<
  LoopKey,
  {
    name: string;
    /** Drawn large and faint in the card's corner. */
    icon: LucideIcon;
    soft: string;
    ink: string;
    ring: string;
    stroke: string;
    button: string;
  }
> = {
  prepare: {
    name: "Prepare",
    icon: ClipboardList,
    soft: "bg-people-soft dark:border-t-people",
    ink: "text-people",
    ring: "ring-people",
    stroke: "var(--people)",
    button: "bg-people",
  },
  practice: {
    name: "Practice",
    icon: Mic,
    soft: "bg-process-soft dark:border-t-process",
    ink: "text-process",
    ring: "ring-process",
    stroke: "var(--process)",
    button: "bg-process",
  },
  prove: {
    name: "Prove",
    icon: Trophy,
    soft: "bg-product-soft dark:border-t-product",
    ink: "text-product",
    ring: "ring-product",
    stroke: "var(--product)",
    button: "bg-product",
  },
};

export function Ring({
  done,
  total,
  stroke,
  label,
}: {
  done: number;
  total: number;
  stroke: string;
  label: string;
}) {
  const r = 16;
  const c = 2 * Math.PI * r;
  const filled = total ? Math.max(0.02, done / total) * c : 0;
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 40 40"
      role="img"
      aria-label={label}
      className="shrink-0"
    >
      <circle
        cx="20"
        cy="20"
        r={r}
        fill="none"
        stroke="var(--surface)"
        strokeWidth="5"
      />
      <circle
        cx="20"
        cy="20"
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${c}`}
        transform="rotate(-90 20 20)"
      />
    </svg>
  );
}

export function StepButton({
  step,
  className,
}: {
  step: LoopStep;
  className: string;
}) {
  const cls = `mt-1 inline-flex min-h-11 items-center self-start rounded-md px-3.5 text-sm font-bold text-white hover:brightness-110 dark:text-navy ${className}`;
  if (step.action.kind === "link") {
    return (
      <Link href={step.action.href} className={cls} title={step.title}>
        {step.cta}
      </Link>
    );
  }
  return (
    <form action={startPracticeAction} className="flex">
      {step.action.fields.map(([name, value]) => (
        <input
          key={`${name}-${value}`}
          type="hidden"
          name={name}
          value={value}
        />
      ))}
      <button type="submit" className={cls} title={step.title}>
        {step.cta}
      </button>
    </form>
  );
}

export function Column({ col, focus }: { col: LoopColumn; focus: boolean }) {
  const look = LOOK[col.key];
  const count = col.total
    ? `${col.done} of ${col.total} done`
    : "Nothing to count yet";
  return (
    <div
      className={`flex flex-col gap-3 rounded-xl p-4.5 dark:border dark:border-t-4 dark:border-line ${look.soft} ${focus ? `ring-2 ${look.ring}` : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3
            className={`text-sm font-extrabold tracking-widest uppercase ${look.ink}`}
          >
            {look.name}
          </h3>
          <div className="text-xs">{count}</div>
        </div>
        <Ring
          done={col.done}
          total={col.total}
          stroke={look.stroke}
          label={`${look.name}: ${count}`}
        />
      </div>
      {focus ? (
        <span
          className={`self-start rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white dark:text-navy ${look.button}`}
        >
          FOCUS NOW
        </span>
      ) : null}
      {col.next ? (
        <div className="flex flex-col gap-1.5 rounded-lg bg-surface p-3.5">
          <span className="text-xs font-bold tracking-[0.08em] text-muted uppercase">
            Next step
          </span>
          <span className="font-bold text-ink">{col.next.title}</span>
          <span className="text-[13px] leading-snug">{col.next.why}</span>
          <StepButton step={col.next} className={look.button} />
        </div>
      ) : (
        <div className="rounded-lg bg-surface p-3.5 text-sm font-semibold text-ink">
          All done here for now.
        </div>
      )}
      {col.then ? (
        <div className="rounded-lg bg-surface/60 px-3.5 py-2.5 text-[13px] text-ink">
          Then: {col.then.charAt(0).toLowerCase() + col.then.slice(1)}
        </div>
      ) : null}
      <div className="flex items-start gap-1.5 text-[13px]">
        <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {col.finished.length ? col.finished.join(", ") : "Nothing finished yet"}
      </div>
    </div>
  );
}

/** The job page's loop: one card, this job's work only, with the round stage. */
export function JobLoopCard({ loop }: { loop: Loop }) {
  return (
    <section id="loop" aria-labelledby="loop-title" className="card mb-6 scroll-mt-4 overflow-hidden rounded-xl border border-line bg-surface">
      <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="loop-title" className="flex items-center gap-2 text-lg font-extrabold">
            <Repeat className="size-5 shrink-0 self-center text-accent-text" aria-hidden />
            Prepare<span className="text-accent">.</span> Practice<span className="text-accent">.</span> Prove<span className="text-accent">.</span>
          </h2>
          {loop.following ? <span className="text-sm text-muted">{loop.following}</span> : null}
        </div>
        {loop.stage ? (
          <ul aria-label="Interview stage" className="flex gap-1 rounded-full border border-line bg-surface p-1 text-[13px] font-bold">
            {STAGES.map((s) => (
              <li
                key={s.key}
                aria-current={s.key === loop.stage ? "step" : undefined}
                className={`rounded-full px-3 py-1.5 ${s.key === loop.stage ? "bg-navy-2 text-white dark:bg-accent dark:text-on-accent" : "text-muted"}`}
              >
                {s.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-3">
        {loop.columns.map((col) => (
          <Column key={col.key} col={col} focus={col.key === loop.focus} />
        ))}
      </div>
      <p className="border-t border-line px-5 py-2.5 text-xs text-muted">
        Prove keeps every past round until its debrief is written, while Prepare and Practice look ahead to the next one.
      </p>
    </section>
  );
}
