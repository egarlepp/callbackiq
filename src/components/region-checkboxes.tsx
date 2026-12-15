"use client";

import { useState } from "react";
import { regionRows, shownRegions, toggleRegion } from "@/lib/questions/regions";

/**
 * The one region picker used everywhere a region is set: questions, the Tag
 * selected panel, jobs and Profile. Laid out by the region tree, with each
 * breakdown hidden until its parent is ticked (NAM's East / Central / West
 * appear once NAM is). Unticking a region unticks everything under it, so a
 * hidden box is never sent ticked.
 *
 * Controlled (`checked` + `onToggle`, where onToggle gets the whole new set)
 * or uncontrolled (`defaultValue`). `expandAll` shows every choice, for
 * removing a sub-region without ticking its parent.
 */
export function RegionCheckboxes({
  name,
  choices,
  checked,
  onToggle,
  defaultValue,
  expandAll = false,
}: {
  name: string;
  choices: readonly string[];
  checked?: ReadonlySet<string>;
  onToggle?: (next: Set<string>) => void;
  defaultValue?: readonly string[];
  expandAll?: boolean;
}) {
  const [own, setOwn] = useState<ReadonlySet<string>>(() => new Set(defaultValue ?? []));
  const selected = checked ?? own;
  const set = (region: string, on: boolean) => {
    const next = expandAll ? new Set(selected) : toggleRegion(selected, region, on);
    if (expandAll) {
      if (on) next.add(region);
      else next.delete(region);
    }
    if (onToggle) onToggle(next);
    if (!checked) setOwn(next);
  };
  const visible = expandAll ? [...choices] : shownRegions(choices, selected);
  return (
    <div className="flex flex-col gap-1">
      {regionRows(visible).map((row, i) => (
        <div key={row[0] ?? i} className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${i > 0 ? "border-l-2 border-line pl-2" : ""}`}>
          {row.map((r) => (
            <label key={r} className="flex items-center gap-1.5 text-[13px]">
              <input type="checkbox" name={name} value={r} checked={selected.has(r)} onChange={(e) => set(r, e.target.checked)} />
              {r}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}
