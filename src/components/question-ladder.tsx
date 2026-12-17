import { Check } from "lucide-react";
import { LOOK } from "@/components/home-loop";
import type { LoopKey } from "@/lib/services/home-loop";
import type { Ladder } from "@/lib/services/question-ladder";

/** Prepared, Practiced, Proven: one pill per rung, filled once reached. */
export function QuestionLadder({ ladder, due = false }: { ladder: Ladder; due?: boolean }) {
  const steps: [LoopKey, string, boolean, string][] = [
    ["prepare", "Prepared", ladder.prepared, "has a verified best answer"],
    ["practice", "Practiced", ladder.practiced, due ? "practiced, and due for review" : "said out loud or reviewed"],
    ["prove", "Proven", ladder.proven, "scored 80 or better"],
  ];
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      {steps.map(([k, label, on, why], i) => (
        <span key={k} className="flex items-center gap-1">
          {i ? <span className={`h-0.5 w-2 ${on ? LOOK[k].button : "bg-line"}`} aria-hidden /> : null}
          <span
            title={`${label}: ${why}${on ? "" : " (not yet)"}`}
            className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${on ? `${LOOK[k].button} text-white dark:text-navy` : "border border-dashed border-line-2 text-muted"}`}
          >
            {on ? <Check className="size-3" aria-hidden /> : null}
            {label}
            {k === "practice" && on && due ? <span className="ml-0.5 font-extrabold">· due</span> : null}
          </span>
        </span>
      ))}
    </div>
  );
}
