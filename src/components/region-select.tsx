"use client";

import { useState } from "react";
import { selectClass } from "@/components/ui";
import { regionDepth, shownRegions } from "@/lib/questions/regions";

/**
 * A one-region dropdown (for filters) built from the same list as
 * RegionCheckboxes: the NAM breakdown is only offered once NAM, or a region
 * under it, is the one picked.
 */
export function RegionSelect({
  name,
  choices,
  defaultValue,
  anyLabel = "Region: any",
  className = selectClass,
}: {
  name: string;
  choices: readonly string[];
  defaultValue?: string;
  anyLabel?: string;
  className?: string;
}) {
  const [value, setValue] = useState(defaultValue ?? "");
  const options = shownRegions(choices, value ? [value] : []);
  return (
    <select name={name} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Region" className={className}>
      <option value="">{anyLabel}</option>
      {options.map((r) => (
        <option key={r} value={r}>
          {"  ".repeat(regionDepth(r))}
          {r}
        </option>
      ))}
    </select>
  );
}
