"use client";

import { useSearchParams } from "next/navigation";
import { sortParamNames } from "@/lib/table/sort";

/**
 * Hidden inputs that carry a sortable table's current sort through a GET
 * filter form, so pressing Filter doesn't reset the order the user picked.
 */
export function KeepSortFields({ tableIds }: { tableIds: readonly string[] }) {
  const params = useSearchParams();
  return (
    <>
      {tableIds.flatMap((id) => {
        const names = sortParamNames(id);
        return [names.sort, names.dir].map((n) => {
          const v = params.get(n);
          return v ? <input key={n} type="hidden" name={n} value={v} /> : null;
        });
      })}
    </>
  );
}
