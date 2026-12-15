import { inputClass } from "@/components/ui";

/**
 * Checkboxes for the offered values plus an "other" box for new ones,
 * comma separated. Posts `name` for each tick and `${name}Other` for the box.
 */
export function TagPicker({
  name,
  legend,
  hint,
  choices,
  selected = [],
  idPrefix,
}: {
  name: string;
  legend: string;
  hint?: string;
  choices: readonly string[];
  selected?: readonly string[];
  idPrefix: string;
}) {
  const picked = new Set(selected.map((s) => s.toLowerCase()));
  const all = [...choices, ...selected.filter((s) => !choices.some((c) => c.toLowerCase() === s.toLowerCase()))];
  return (
    <fieldset className="text-sm">
      <legend className="font-bold text-ink">
        {legend}
        {hint ? <span className="ml-2 font-normal text-muted">{hint}</span> : null}
      </legend>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1.5">
        {all.map((c, i) => (
          <label key={c} htmlFor={`${idPrefix}-${name}-${i}`} className="flex items-center gap-1.5">
            <input id={`${idPrefix}-${name}-${i}`} type="checkbox" name={name} value={c} defaultChecked={picked.has(c.toLowerCase())} className="size-4 accent-[var(--accent)]" />
            {c}
          </label>
        ))}
      </div>
      <input name={`${name}Other`} maxLength={400} placeholder="Others, comma separated" aria-label={`Other ${legend.toLowerCase()}`} className={`${inputClass} mt-2 min-h-9 py-1 text-[13px]`} />
    </fieldset>
  );
}
