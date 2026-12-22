"use client";

import { CalendarDays, Check, Paperclip, Pause, Play, SkipForward } from "lucide-react";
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
  /** When a finished round started and was completed, shown on hover. */
  history?: string;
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

/** Done rounds fade and shrink (back to full on hover and focus); rounds still to schedule have a dashed border, like their chip at the top of the page. */
const DOT: Record<StepState, string> = {
  done: "border-people bg-people text-white dark:text-navy",
  scheduled: "border-accent bg-accent text-on-accent",
  "to-schedule": "border-dashed border-muted bg-surface text-muted",
  paused: "border-product bg-product-soft text-product",
  skipped: "border-line-2 bg-bg text-muted",
};

const CHIP: Record<StepState, string> = {
  done: "bg-surface text-muted",
  scheduled: "bg-process-soft text-process",
  "to-schedule": "border border-dashed border-muted text-muted",
  paused: "bg-product-soft text-product",
  skipped: "border border-line-2 text-muted",
};

/** A round's symbol on the timeline. */
type Mark = "done" | "active" | "paused" | "booked" | "next" | "skipped";
const MARK: Record<Mark, string> = {
  done: "bg-people text-white dark:text-navy",
  active: "bg-accent text-on-accent shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_28%,transparent)]",
  paused: "bg-product text-white dark:text-navy",
  booked: "border-2 border-accent bg-surface text-accent-text",
  next: "border-2 border-dashed border-muted bg-surface",
  skipped: "border-2 border-line-2 bg-surface text-muted",
};
const MARK_ICON: Record<Mark, ReactNode> = {
  done: <Check className="size-3" strokeWidth={4} />,
  active: <Play className="size-2.5 translate-x-px fill-current" />,
  paused: <Pause className="size-3 fill-current" strokeWidth={1} />,
  booked: <CalendarDays className="size-2.5" />,
  next: null,
  skipped: <SkipForward className="size-2.5 fill-current" />,
};

function markOf(s: StripStep, currentId: string | null, jobPaused: boolean): Mark {
  if (s.state === "done" || s.state === "skipped" || s.state === "paused") return s.state;
  if (s.id === currentId) return jobPaused ? "paused" : "active";
  return s.state === "scheduled" ? "booked" : "next";
}

/** The piece of the timeline under one round: its two halves, its symbol, and the start and end of the line. */
function Timeline({ mark, reached, passed, first, last }: { mark: Mark; reached: boolean; passed: boolean; first: boolean; last: boolean }) {
  return (
    <span aria-hidden>
      <span className={`absolute bottom-2 left-0 h-1 w-[calc(50%-8px)] ${reached ? "bg-people" : "bg-line-2"}`} />
      <span className={`absolute right-0 bottom-2 h-1 w-[calc(50%+8px)] ${passed ? "bg-people" : "bg-line-2"}`} />
      {first ? <span className={`absolute bottom-1 left-0 size-3 rounded-full border-[3px] bg-bg ${reached ? "border-people" : "border-line-2"}`} /> : null}
      {last ? <Arrowhead passed={passed} /> : null}
      <span className={`absolute bottom-0 left-[calc(50%-18px)] grid size-5 place-items-center rounded-full outline-4 outline-bg ${MARK[mark]}`}>{MARK_ICON[mark]}</span>
    </span>
  );
}

function Arrowhead({ passed = false }: { passed?: boolean }) {
  return <span className={`absolute right-0 bottom-[3px] h-3.5 w-3 [clip-path:polygon(0_0,100%_50%,0_100%)] ${passed ? "bg-people" : "bg-line-2"}`} />;
}

/**
 * The hiring process as a compact row of steps, each as wide as its name; it wraps to
 * a new row when the window runs out of room, and a name wider than the window is cut. Clicking a step
 * shows its card underneath. Every card stays in the page while hidden, so a
 * half-filled form survives switching steps. A link to #step-<id> opens that
 * step. In the stretched layout a timeline runs under the rounds: solid up to
 * where the job is now, with a symbol for each round.
 */
export function ProcessStrip({
  steps,
  panels,
  initialId,
  currentId,
  stretch = false,
  jobPaused = false,
  trailing,
}: {
  steps: readonly StripStep[];
  panels: readonly ReactNode[];
  /** The round whose panel is open first. */
  initialId: string | null;
  /** The round the job is at now, which the timeline runs up to. */
  currentId: string | null;
  /** Rounds share the full width, and the picked round and its panel take its 3P color. */
  stretch?: boolean;
  /** The whole job is on hold, so the round it is at shows as paused. */
  jobPaused?: boolean;
  /** Sits at the end of the row of rounds, such as the add-a-round button. */
  trailing?: ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(initialId ?? steps[0]?.id ?? null);

  const currentIndex = steps.findIndex((s) => s.id === currentId);
  const finished = steps[currentIndex]?.state === "done";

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
            const booked = Boolean(s.when);
            const compact = stretch && s.state === "done";
            return (
              <li key={s.id} id={`step-${s.id}`} className={`group/step relative max-w-full min-w-0 scroll-mt-32 ${stretch ? `pb-8 ${s.state === "done" ? "lg:w-44 lg:flex-none" : "lg:flex-1"}` : ""}`}>
                {s.history ? (
                  <span
                    role="tooltip"
                    id={`step-history-${s.id}`}
                    className="pointer-events-none absolute top-full left-0 z-30 mt-1.5 hidden rounded-md border border-navy-line bg-navy px-3 py-2 text-xs whitespace-nowrap text-on-brand shadow-lg group-hover/step:block group-has-[:focus-visible]/step:block"
                  >
                    <span className="block font-bold">{s.name}</span>
                    {s.history}
                  </span>
                ) : null}
                {stretch ? (
                  <Timeline
                    mark={markOf(s, currentId, jobPaused)}
                    reached={i <= currentIndex}
                    passed={i < currentIndex || (i === currentIndex && finished)}
                    first={i === 0}
                    last={!trailing && i === steps.length - 1}
                  />
                ) : null}
                <button
                  title={s.history ? undefined : "Show this round's details"}
                  aria-describedby={s.history ? `step-history-${s.id}` : undefined}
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
                  className={`relative flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] motion-safe:hover:-translate-y-0.5 hover:shadow-md ${
                    stretch ? "mr-4 h-full max-w-[calc(100%-16px)] lg:w-[calc(100%-16px)]" : "mr-1.5 max-w-full"
                  } ${
                    on
                      ? stretch && s.phase
                        ? `border-2 ${PHASE_PICKED[s.phase]}`
                        : "border-accent bg-surface-2 shadow-sm"
                      : s.state === "done"
                        ? "border-transparent opacity-65 hover:opacity-100 focus-visible:opacity-100"
                        : s.state === "to-schedule"
                          ? "border-dashed border-line-2 bg-surface hover:border-accent/60 hover:bg-accent/10"
                          : s.state === "paused"
                            ? "border-product/60 bg-surface hover:bg-product-soft"
                            : "border-line bg-surface hover:border-accent/60 hover:bg-accent/10"
                  }`}
                >
                  <span className={`grid shrink-0 place-items-center ${compact ? "text-muted" : `size-9 rounded-full border-2 ${DOT[s.state]}`}`}>
                    <RoundKindIcon icon={s.icon} className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className={`block truncate text-sm leading-tight font-bold ${s.state === "skipped" ? "text-muted line-through" : s.state === "done" && !on ? "text-muted" : "text-ink"}`} title={s.history ? undefined : s.name}>
                      <span className="text-muted">{s.number} -</span> {s.name}
                    </span>
                    <span className={`mt-0.5 flex-wrap items-center gap-x-1.5 text-xs text-muted ${compact ? "sr-only" : "flex"}`}>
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
            <li role="presentation" className={`relative flex shrink-0 items-center pl-1 ${stretch ? "pb-8" : ""}`}>
              {stretch ? (
                <span aria-hidden>
                  <span className="absolute right-2 bottom-2 left-0 h-1 bg-line-2" />
                  <Arrowhead />
                </span>
              ) : null}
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
