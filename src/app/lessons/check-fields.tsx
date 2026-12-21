"use client";

import { useState } from "react";
import { Field, inputClass, selectClass } from "@/components/ui";
import type { CountMetric, LessonCheckKind } from "@/lib/db/schema";

const KIND_LABELS: Record<LessonCheckKind, string> = {
  answer: "Each answer, judged by Claude",
  call: "Across the whole call, judged by Claude",
  count: "Counted by the app, no AI",
  reminder: "Reminder only, never scored",
};

export interface MetricOption {
  metric: CountMetric;
  label: string;
  target: number;
  min: number;
  max: number;
}

/** The fields of a lesson's check that fit how it is checked: words for Claude to judge by, or what to count and the limit. */
export function CheckFields({
  kind: initialKind,
  keptWhen,
  missedWhen,
  appliesTo,
  metric: initialMetric,
  target,
  on,
  metrics,
}: {
  kind: LessonCheckKind;
  keptWhen: string;
  missedWhen: string;
  appliesTo: string;
  metric: CountMetric | null;
  target: number | null;
  on: boolean;
  metrics: readonly MetricOption[];
}) {
  const [kind, setKind] = useState(initialKind);
  const [metric, setMetric] = useState<CountMetric>(initialMetric ?? "fillers");
  const def = metrics.find((m) => m.metric === metric);
  return (
    <>
      <Field label="Checked">
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as LessonCheckKind)} className={`${selectClass} w-full`}>
          {(Object.keys(KIND_LABELS) as LessonCheckKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </Field>
      {kind === "count" && def ? (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
          <Field label="What is counted">
            <select name="metric" value={metric} onChange={(e) => setMetric(e.target.value as CountMetric)} className={`${selectClass} w-full`}>
              {metrics.map((m) => (
                <option key={m.metric} value={m.metric}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Number">
            <input
              key={metric}
              type="number"
              name="target"
              required
              min={def.min}
              max={def.max}
              step="any"
              defaultValue={metric === initialMetric && target !== null ? target : def.target}
              className={inputClass}
            />
          </Field>
        </div>
      ) : null}
      {kind === "answer" || kind === "call" ? (
        <>
          <Field label="Counts as kept when" hint="what is seen in the answer or call">
            <textarea name="keptWhen" defaultValue={initialKind === "count" ? "" : keptWhen} rows={2} maxLength={500} className={inputClass} />
          </Field>
          <Field label="Counts as missed when">
            <textarea name="missedWhen" defaultValue={missedWhen} rows={2} maxLength={500} className={inputClass} />
          </Field>
          <Field label="Applies to" hint="optional, such as Technical questions; empty means every answer">
            <input name="appliesTo" defaultValue={appliesTo} maxLength={200} className={inputClass} />
          </Field>
        </>
      ) : null}
      {kind === "reminder" ? null : (
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" name="on" defaultChecked={on} className="size-4 accent-[var(--accent)]" />
          Score calls against this lesson
        </label>
      )}
    </>
  );
}
