"use client";

import { Check, ChevronRight, Paperclip } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { FOLD_OPEN_EVENT, FOLD_OPEN_ONLY } from "@/components/fold";
import { RoundKindIcon } from "@/components/round-kind-icon";
import type { RoundIcon } from "@/lib/jobs/round-catalog";
import type { StepState } from "@/lib/services/hiring-process";

export interface StripStep {
  id: string;
  number: number;
  name: string;
  state: StepState;
  stateLabel: string;
  icon: RoundIcon | null;
  /** "Thu, Dec 17" when booked, else empty. */
  when: string;
  isFinal: boolean;
  /** Cheat sheets and transcripts that belong to the round. */
  artifacts?: number;
  /** Prepare, Practice or Prove: colors the round when it is picked, in the stretched layout. */
  phase?: "prepare" | "practice" | "prove" | null;
}

/** The picked round's outline and its panel's border, in the color of the 3P it sits in. */
const PHASE_PICKED: Record<"prepare" | "practice" | "prove", string> = {
  prepare: "border-people bg-people-soft shadow-sm",
  practice: "border-process bg-process-soft shadow-sm",
  prove: "border-product bg-product-soft shadow-sm",
};
const PHASE_PANEL: Record<"prepare" | "practice" | "prove", string> = {
  prepare: "border-people shadow-[inset_5px_0_0_var(--people)]",
  practice: "border-process shadow-[inset_5px_0_0_var(--process)]",
  prove: "border-product shadow-[inset_5px_0_0_var(--product)]",
};

/** Done rounds step back with gray and muted text (not opacity, which would fail text contrast); rounds still to schedule have a dashed border, like their chip at the top of the page. */
const DOT: Record<StepState, string> = {
  done: "border-line-2 bg-surface-2 text-people/80",
  scheduled: "border-accent bg-accent text-on-accent",
  "to-schedule": "border-dashed border-muted bg-surface text-muted",
  skipped: "border-line-2 bg-bg text-muted",
};

const CHIP: Record<StepState, string> = {
  done: "bg-surface text-muted",
  scheduled: "bg-process-soft text-process",
  "to-schedule": "border border-dashed border-muted text-muted",
  skipped: "border border-line-2 text-muted",
};

/**
 * The hiring process as a compact row of steps, each as wide as its name; it wraps to
 * a new row when the window runs out of room, and a name wider than the window is cut. Clicking a step
 * shows its card underneath. Every card stays in the page while hidden, so a
 * half-filled form survives switching steps. A link to #step-<id> opens that
 * step.
 */
export function ProcessStrip({
  steps,
  panels,
  initialId,
  stretch = false,
  trailing,
}: {
  steps: readonly StripStep[];
  panels: readonly ReactNode[];
  initialId: string | null;
  /** Rounds share the full width, and the picked round and its panel take its 3P color. */
  stretch?: boolean;
  /** Sits at the end of the row of rounds, such as the add-a-round button. */
  trailing?: ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(initialId ?? steps[0]?.id ?? null);

  useEffect(() => {
    const sync = () => {
      const m = /^#step-(.+)$/.exec(window.location.hash);
      const id = m?.[1];
      if (id && steps.some((s) => s.id === id)) setSelected(id);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [steps]);

  return (
    <div>
      <div>
        <ol role="tablist" aria-label="Rounds in this hiring process" className={`flex gap-y-1.5 ${stretch ? "flex-wrap lg:flex-nowrap" : "flex-wrap"}`}>
          {steps.map((s, i) => {
            const on = s.id === selected;
            const last = i === steps.length - 1;
            const booked = Boolean(s.when);
            return (
              <li key={s.id} id={`step-${s.id}`} className={`relative max-w-full min-w-0 scroll-mt-32 ${stretch ? "lg:flex-1" : ""}`}>
                {!last ? <ChevronRight aria-hidden className={`absolute top-1/2 right-0 z-10 size-4 -translate-y-1/2 ${s.state === "done" ? "text-people" : "text-muted"}`} /> : null}
                <button title="Show this round's details"
                  type="button"
                  role="tab"
                  id={`step-tab-${s.id}`}
                  aria-selected={on}
                  aria-controls={`step-panel-${s.id}`}
                  onClick={(e) => {
                    setSelected(s.id);
                    e.currentTarget.dispatchEvent(new CustomEvent(FOLD_OPEN_EVENT, { bubbles: true }));
                    history.replaceState(null, "", `#step-${s.id}`);
                  }}
                  className={`relative mr-4 flex max-w-[calc(100%-16px)] items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] motion-safe:hover:-translate-y-0.5 hover:shadow-md ${
                    stretch ? "lg:w-[calc(100%-16px)]" : ""
                  } ${
                    on
                      ? stretch && s.phase
                        ? `border-2 ${PHASE_PICKED[s.phase]}`
                        : "border-accent bg-surface-2 shadow-sm"
                      : s.state === "done"
                        ? "border-line bg-surface-2 hover:border-accent/60 hover:bg-accent/10"
                        : s.state === "to-schedule"
                          ? "border-dashed border-line-2 bg-surface hover:border-accent/60 hover:bg-accent/10"
                          : "border-line bg-surface hover:border-accent/60 hover:bg-accent/10"
                  }`}
                >
                  <span className={`grid size-9 shrink-0 place-items-center rounded-full border-2 ${DOT[s.state]}`}>
                    {s.state === "done" ? <Check className="size-4" aria-hidden /> : <RoundKindIcon icon={s.icon} className="size-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className={`block truncate text-sm leading-tight font-bold ${s.state === "skipped" ? "text-muted line-through" : s.state === "done" && !on ? "text-muted" : "text-ink"}`} title={s.name}>
                      <span className="text-muted">{s.number} -</span> {s.name}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                      <span className={`rounded-full px-1.5 text-[11px] font-bold whitespace-nowrap ${CHIP[s.state]}`}>{s.isFinal ? `${s.stateLabel} · final` : s.stateLabel}</span>
                      {booked ? <span className="whitespace-nowrap">{s.when}</span> : null}
                      {s.artifacts ? (
                        <span className="inline-flex items-center gap-0.5 whitespace-nowrap" title={`${s.artifacts} attached`}>
                          <Paperclip className="size-3" aria-hidden />
                          {s.artifacts}
                          <span className="sr-only"> attached</span>
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {trailing ? (
            <li role="presentation" className="flex shrink-0 items-center pl-1">
              {trailing}
            </li>
          ) : null}
        </ol>
      </div>
      {steps.map((s, i) => (
        <div
          key={s.id}
          id={`step-panel-${s.id}`}
          role="tabpanel"
          aria-labelledby={`step-tab-${s.id}`}
          hidden={s.id !== selected}
          className={
            stretch
              ? `mt-4 rounded-xl border-2 bg-surface py-4 pr-4 pl-6 ${s.phase ? PHASE_PANEL[s.phase] : "border-line"}`
              : `mt-3 border-t border-line pt-4 ${FOLD_OPEN_ONLY}`
          }
        >
          {panels[i]}
        </div>
      ))}
    </div>
  );
}
