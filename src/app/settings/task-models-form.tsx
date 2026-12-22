"use client";

import { Check, Globe } from "lucide-react";
import { useActionState } from "react";
import { Banner, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import type { AiFormState } from "./ai-actions";

export interface ModelChoice {
  /** A target reference such as "claude:claude-fable-5-2" or "conn:<id>:qwen3:14b". */
  value: string;
  label: string;
}

export interface ModelChoiceGroup {
  label: string;
  choices: readonly ModelChoice[];
}

export interface TaskRow {
  feature: string;
  label: string;
  /** Searches the web, so a model on this computer can't run it. */
  webSearch: boolean;
  current: string;
}

function ChoiceOptions({ groups }: { groups: readonly ModelChoiceGroup[] }) {
  return groups.map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.choices.map((c) => (
        <option key={c.value} value={c.value}>
          {c.label}
        </option>
      ))}
    </optgroup>
  ));
}

/** Picks the model for every task at once, plus the default the rest use. */
export function TaskModelsForm({
  action,
  defaultLabel,
  currentDefault,
  allGroups,
  webGroups,
  webDefaultLabel,
  sections,
}: {
  action: (prev: AiFormState, form: FormData) => Promise<AiFormState>;
  /** What "Default" means right now, e.g. "Claude Opus 5.5". */
  defaultLabel: string;
  currentDefault: string;
  allGroups: readonly ModelChoiceGroup[];
  /** The models that can search the web. */
  webGroups: readonly ModelChoiceGroup[];
  /** What "Default" means for a task that searches the web: differs when the default can't search. */
  webDefaultLabel: string;
  sections: readonly { title: string; rows: readonly TaskRow[] }[];
}) {
  const [state, submit] = useActionState(action, {});
  return (
    <form action={submit} className="flex flex-col gap-4">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {state.ok ? <Banner tone="ok">{state.ok}</Banner> : null}
      <div className="max-w-xl">
        <label htmlFor="task-default" className="text-sm font-bold text-ink">
          Default for every task
        </label>
        <select id="task-default" name="default" defaultValue={currentDefault} className={`${selectClass} mt-1.5 w-full`}>
          <option value="">The Claude model above</option>
          <ChoiceOptions groups={allGroups} />
        </select>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {sections.map((section) => (
          <fieldset key={section.title} className="overflow-hidden rounded-lg border border-line">
            <legend className="sr-only">{section.title}</legend>
            <div className="flex items-center justify-between border-b border-line bg-[var(--bar-light)] px-4 py-2.5 text-[13px] font-bold tracking-wide text-accent-text uppercase">
              <span>{section.title}</span>
              <span className="text-[12px] font-semibold tracking-normal normal-case opacity-80">
                {section.rows.filter((r) => r.current).length ? `${section.rows.filter((r) => r.current).length} changed` : `${section.rows.length} tasks`}
              </span>
            </div>
            <div className="divide-y divide-line">
              {section.rows.map((row) => (
                <div key={row.feature} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 text-sm font-semibold text-ink">
                    <label htmlFor={`task-${row.feature}`}>{row.label}</label>
                    {row.webSearch ? (
                      <div className="mt-0.5 flex items-center gap-1 text-[12px] font-normal text-muted">
                        <Globe className="size-3.5" aria-hidden /> Searches the web: online models only
                      </div>
                    ) : null}
                  </div>
                  <select id={`task-${row.feature}`} name={`task:${row.feature}`} defaultValue={row.current} className={`${selectClass} w-full ${row.current ? "border-accent font-semibold" : ""}`}>
                    <option value="">Default ({row.webSearch ? webDefaultLabel : defaultLabel})</option>
                    <ChoiceOptions groups={row.webSearch ? webGroups : allGroups} />
                  </select>
                </div>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <div>
        <SubmitButton title="Save the model each task uses" icon={<Check />} pending="Saving…">
          Save task models
        </SubmitButton>
      </div>
    </form>
  );
}
