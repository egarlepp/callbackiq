"use client";

import { Layers } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { selectClass } from "@/components/ui";
import { DEFAULT_GROUP_BY, GROUP_BY, type GroupBy } from "@/lib/questions/bank-view";

/**
 * The Group toggle on the Question bank: on puts the list in groups (by
 * category unless something else was picked), off goes back to a flat list.
 * Either way the list starts again on its first page.
 */
export function GroupByToggle({ current }: { current: GroupBy | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const go = (group: GroupBy | null) => {
    const next = new URLSearchParams(params.toString());
    next.delete("page");
    if (group) next.set("group", group);
    else next.delete("group");
    const qs = next.toString();
    router.push(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  const on = current !== null;
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => go(on ? null : DEFAULT_GROUP_BY)}
        title={on ? "Group off: show one flat list" : "Group on: put the questions in groups, by category to start"}
        className={`inline-flex min-h-9 items-center gap-2 rounded-md border px-3 text-[13px] font-bold transition-colors [&_svg]:size-4 ${
          on ? "border-accent bg-surface-2 text-accent-text" : "border-line-2 bg-surface text-ink hover:bg-surface-2"
        }`}
      >
        <Layers aria-hidden />
        Group
        <span aria-hidden className={`relative h-4 w-7 rounded-full transition-colors ${on ? "bg-accent" : "bg-line-2"}`}>
          <span className={`absolute top-0.5 size-3 rounded-full bg-white transition-all ${on ? "left-3.5" : "left-0.5"}`} />
        </span>
      </button>
      {on ? (
        <select aria-label="Group by" value={current ?? DEFAULT_GROUP_BY} onChange={(e) => go(e.target.value as GroupBy)} className={`${selectClass} min-h-9 py-1.5 text-[13px]`}>
          {(Object.keys(GROUP_BY) as GroupBy[]).map((g) => (
            <option key={g} value={g}>
              by {GROUP_BY[g]}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
