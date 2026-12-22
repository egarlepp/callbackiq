import { Check, Pause } from "lucide-react";
import { roundHistory } from "@/lib/jobs/round-history";
import type { ReactNode } from "react";
import { LOOK, Ring, StepButton } from "@/components/home-loop";
import { RoundKindIcon } from "@/components/round-kind-icon";
import { CornerIcon } from "@/components/ui";
import type { HomeLoop, LoopKey } from "@/lib/services/home-loop";
import type { StepView } from "@/lib/services/hiring-process";

/*
 * The top of the job page: the rounds as a thin line of chips, then
 * Prepare, Practice and Prove as three cards that each carry their own
 * numbers, so there is no separate row of metric cards.
 */

export interface LoopMetric {
  label: string;
  value: ReactNode;
  /** Hover text with the detail behind the number. */
  title?: string;
  href?: string;
}

/**
 * Done rounds step back: smaller, faded and without a fill, with a green check on the line. They come back
 * to full strength on hover and keyboard focus.
 */
const DONE_CHIP = "text-muted opacity-65 hover:opacity-100 focus-visible:opacity-100";
const PHASE_CHIP: Record<LoopKey, string> = {
  prepare: "bg-people-soft text-people",
  practice: "bg-process-soft text-process",
  prove: "bg-product-soft text-product",
};
const OPEN_CHIP: Record<"to-schedule" | "paused" | "skipped", string> = {
  "to-schedule": "border border-dashed border-line-2 text-muted",
  paused: "bg-product-soft text-product",
  skipped: "border border-line-2 text-muted line-through",
};

function chipClass(s: StepView, phase: LoopKey | null | undefined, current: boolean): string {
  if (s.state === "done") return DONE_CHIP;
  if (s.state === "paused") return OPEN_CHIP.paused;
  if (current) return PHASE_CHIP[phase ?? "prepare"];
  if (s.state === "scheduled") return PHASE_CHIP[phase ?? "prepare"];
  return OPEN_CHIP[s.state];
}

/** Every round as a chip with its kind's icon; the current one is outlined. Each opens its round under Prep by round. */
export function RoundChips({ steps, currentId, phases, today }: { steps: readonly StepView[]; currentId: string | null; phases: ReadonlyMap<string, LoopKey | null>; today: string }) {
  if (!steps.length) return null;
  const done = steps.filter((s) => s.state === "done").length;
  const total = steps.filter((s) => s.state !== "skipped").length;
  return (
    <nav aria-label="Rounds" className="-mt-3 mb-4 flex flex-wrap items-center gap-y-2 text-xs">
      {steps.map((s, i) => {
        const current = s.id === currentId;
        const history = roundHistory(steps, i, today);
        return (
          <span key={s.id} className="group/chip relative inline-flex items-center">
            {history ? (
              <span
                role="tooltip"
                id={`chip-history-${s.id}`}
                className="pointer-events-none absolute top-full left-0 z-30 mt-1.5 hidden rounded-md border border-navy-line bg-navy px-3 py-2 whitespace-nowrap text-on-brand shadow-lg group-hover/chip:block group-has-[:focus-visible]/chip:block"
              >
                <span className="block font-bold">{s.name}</span>
                {history}
              </span>
            ) : null}
            {i ? <span className={`h-1 w-7 ${steps[i - 1]?.state === "done" ? "bg-people" : "bg-line-2"}`} aria-hidden /> : null}
            <a
              href={`#step-${s.id}`}
              title={history ? undefined : `Open round ${s.number}, ${s.name}, under Prep by round`}
              aria-describedby={history ? `chip-history-${s.id}` : undefined}
              aria-current={current ? "step" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full py-1 font-bold ${s.state === "done" ? "px-1.5" : "px-2.5"} hover:brightness-95 [&_svg]:size-3.5 ${chipClass(s, phases.get(s.id), current)} ${
                current ? "ring-2 ring-accent ring-offset-1 ring-offset-bg" : ""
              }`}
            >
              {s.state === "done" ? <span className="grid size-4 place-items-center rounded-full bg-people text-white dark:text-navy [&_svg]:!size-2.5"><Check strokeWidth={4} aria-hidden /></span> : null}
              {s.state === "done" ? null : s.state === "paused" ? <Pause aria-hidden /> : <RoundKindIcon icon={s.kind?.icon} />}
              <span className={s.state === "done" ? "max-w-32 truncate" : ""}>{s.number} {s.name}</span>
              {s.state === "done" ? <span className="sr-only">, completed</span> : null}
              {s.state === "paused" ? <span className="font-semibold">· paused</span> : current ? <span className="font-semibold">· now</span> : null}
            </a>
          </span>
        );
      })}
      <span className="ml-1.5 text-muted">
        {done} of {total} done
      </span>
    </nav>
  );
}

function LoopCard({ k, loop, metrics }: { k: LoopKey; loop: HomeLoop | null; metrics: readonly LoopMetric[] }) {
  const look = LOOK[k];
  const col = loop?.columns.find((c) => c.key === k) ?? null;
  const focus = loop?.focus === k;
  const count = col?.total ? `${col.done} of ${col.total} done` : "Nothing to count yet";
  const next = col?.next ?? null;
  return (
    <section
      aria-label={look.name}
      className={`relative flex flex-col gap-3 rounded-xl p-4 dark:border dark:border-t-4 dark:border-line [&>*:not([aria-hidden])]:relative ${look.soft} ${focus ? `ring-2 ${look.ring}` : ""}`}
    >
      <CornerIcon icon={<look.icon />} color={look.ink} big />
      <div className="flex items-start gap-3">
        <Ring done={col?.done ?? 0} total={col?.total ?? 0} stroke={look.stroke} label={`${look.name}: ${count}`} />
        <div className="min-w-0 flex-1">
          <div className={`text-xs font-extrabold tracking-widest uppercase ${look.ink}`}>
            {look.name} · {count}
            {focus ? <span className={`ml-2 inline-block rounded-full px-2 whitespace-nowrap py-0.5 text-[10px] tracking-normal text-white dark:text-navy ${look.button}`}>FOCUS NOW</span> : null}
          </div>
          <div className="mt-0.5 font-bold text-ink">{next ? next.title : "All done here for now"}</div>
          {next ? <div className="text-xs text-muted">{next.why}</div> : col?.finished.length ? <div className="text-xs text-muted">{col.finished.join(", ")}</div> : null}
        </div>
        {next ? <StepButton step={next} className={`mt-0 shrink-0 ${look.button}`} /> : null}
      </div>
      <dl className="grid grid-cols-2 gap-3">
        {metrics.map((m) => (
          <div key={m.label} className="min-w-0 border-l-2 pl-2.5" style={{ borderColor: look.stroke }} title={m.title}>
            <dt className="text-[10.5px] font-bold tracking-wider text-muted uppercase">{m.label}</dt>
            <dd className="truncate font-bold text-ink">
              {m.href ? (
                <a href={m.href} className="hover:underline">
                  {m.value}
                </a>
              ) : (
                m.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Prepare, Practice and Prove for this job, each with the numbers that belong to it. */
export function LoopCards({ loop, metrics }: { loop: HomeLoop | null; metrics: Record<LoopKey, readonly LoopMetric[]> }) {
  return (
    <div id="loop" className="mb-6 grid scroll-mt-4 gap-3 md:grid-cols-3">
      {(["prepare", "practice", "prove"] as const).map((k) => (
        <LoopCard key={k} k={k} loop={loop} metrics={metrics[k]} />
      ))}
    </div>
  );
}
