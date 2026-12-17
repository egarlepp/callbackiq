import { Filter, Search, X } from "lucide-react";
import Link from "next/link";
import { KeepSortFields } from "@/components/keep-sort-fields";
import { buttonClass, inputClass, selectClass } from "@/components/ui";
import type { AskView } from "@/lib/questions/ask-views";

export interface FilterValues {
  q?: string;
  stage?: string;
  audience?: string;
  company?: string;
  role?: string;
  theme?: string;
  asked?: string;
}

export interface FilterChoices {
  stages: readonly string[];
  audiences: readonly string[];
  companies: readonly { id: string; name: string }[];
  roles: readonly string[];
  themes: readonly string[];
}

type FilterKey = Exclude<keyof FilterValues, "q">;

/**
 * The search box and filters. Each look shows the ones it needs; filters it
 * does not show are kept as hidden fields, so switching looks keeps them.
 */
export function AskFilters({
  view,
  values,
  choices,
  show,
  keep,
  clearHref,
  on,
}: {
  view: AskView;
  values: FilterValues;
  choices: FilterChoices;
  show: readonly FilterKey[];
  /** Other parameters to keep, such as the Lists rail's list. */
  keep?: Record<string, string | undefined>;
  clearHref: string;
  on: boolean;
}) {
  const shown = new Set(show);
  const select = (key: FilterKey, label: string, all: string, options: readonly { value: string; label: string }[]) =>
    shown.has(key) ? (
      <select key={key} name={key} defaultValue={values[key] ?? ""} aria-label={label} className={selectClass}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    ) : values[key] ? (
      <input key={key} type="hidden" name={key} value={values[key]} />
    ) : null;
  const plain = (list: readonly string[]) => list.map((v) => ({ value: v, label: v }));
  return (
    <form className="mb-4 flex flex-wrap items-center gap-2.5" role="search">
      <input type="hidden" name="view" value={view} />
      {Object.entries(keep ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <KeepSortFields tableIds={["ask"]} />
      <label className="relative min-w-60 flex-[1_1_300px]">
        <span className="sr-only">Search questions to ask</span>
        <Search className="pointer-events-none absolute top-3 left-3.5 size-4 text-muted" aria-hidden />
        <input name="q" defaultValue={values.q} placeholder="Search questions, notes and what they said…" className={`${inputClass} pl-10`} />
      </label>
      {select("stage", "When in the process", "When: any stage", plain(choices.stages))}
      {select("audience", "Who to ask", "Who: anyone", plain(choices.audiences))}
      {select("company", "Company", "All companies", [{ value: "any", label: "Any company (general)" }, ...choices.companies.map((c) => ({ value: c.id, label: c.name }))])}
      {choices.roles.length || values.role ? select("role", "Kind of job", "Job: any", plain(choices.roles)) : null}
      {choices.themes.length || values.theme ? select("theme", "Theme", "Theme: all", plain(choices.themes)) : null}
      {select("asked", "Asked", "Asked: any", [
        { value: "never", label: "Never asked" },
        { value: "asked", label: "Asked in an interview" },
        { value: "useful", label: "Has a useful answer" },
      ])}
      <button title="Apply the search and filters" type="submit" className={buttonClass("secondary")}>
        <Filter aria-hidden />
        Filter
      </button>
      {on ? (
        <Link title="Clear the search and every filter" href={clearHref} className={buttonClass("ghost")}>
          <X aria-hidden />
          Clear
        </Link>
      ) : null}
    </form>
  );
}
