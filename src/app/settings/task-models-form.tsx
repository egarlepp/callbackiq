"use client";

import { Check, Globe } from "lucide-react";
import { useActionState } from "react";
import { Banner, selectClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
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
  /** Searches the web, so only Claude models can run it. */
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
  claudeGroups,
  sections,
}: {
  action: (prev: AiFormState, form: FormData) => Promise<AiFormState>;
  /** What "Default" means right now, e.g. "Claude Opus 5.5". */
  defaultLabel: string;
  currentDefault: string;
  allGroups: readonly ModelChoiceGroup[];
  claudeGroups: readonly ModelChoiceGroup[];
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
      <div className={tableWrapClass}>
        <table className={tableClass}>
          <thead>
            <tr>
              <th scope="col" className={thClass}>
                Task
              </th>
              <th scope="col" className={thClass}>
                Model
              </th>
            </tr>
          </thead>
          <tbody>
            {sections.flatMap((section) => [
              <tr key={`h-${section.title}`} className="!bg-surface">
                <th scope="rowgroup" colSpan={2} className="px-4 pt-4 pb-1.5 text-left text-[13px] font-bold tracking-wide text-muted uppercase">
                  {section.title}
                </th>
              </tr>,
              ...section.rows.map((row) => (
                <tr key={row.feature}>
                  <td className={`${tdClass} font-semibold text-ink`}>
                    <label htmlFor={`task-${row.feature}`}>{row.label}</label>
                    {row.webSearch ? (
                      <div className="mt-0.5 flex items-center gap-1 text-[12px] font-normal text-muted">
                        <Globe className="size-3.5" aria-hidden /> Searches the web: Claude only
                      </div>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    <select id={`task-${row.feature}`} name={`task:${row.feature}`} defaultValue={row.current} className={`${selectClass} w-full min-w-64`}>
                      <option value="">Default ({row.webSearch && !defaultLabel.startsWith("Claude") ? "the Claude model above" : defaultLabel})</option>
                      <ChoiceOptions groups={row.webSearch ? claudeGroups : allGroups} />
                    </select>
                  </td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
      <div>
        <SubmitButton title="Save the model each task uses" icon={<Check />} pending="Saving…">
          Save task models
        </SubmitButton>
      </div>
    </form>
  );
}
