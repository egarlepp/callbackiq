"use client";

import { CheckSquare, Square } from "lucide-react";
import { useRef } from "react";

/**
 * Tick all / Untick all for the import list: sets every "pick" box in the
 * form, or only one cheat sheet's when `group` is given.
 */
export function TickAll({ group, label }: { group?: string; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const set = (checked: boolean) => {
    const form = ref.current?.closest("form");
    if (!form) return;
    for (const box of form.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"][name="pick"]',
    )) {
      if (!group || box.dataset.group === group) box.checked = checked;
    }
  };
  const btn =
    "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-accent-text hover:bg-surface-2 [&_svg]:size-3.5";
  const what = label
    ? `every question from ${label}`
    : "every question in the list";
  return (
    <span ref={ref} className="inline-flex shrink-0 items-center gap-1">
      <button
        type="button"
        onClick={() => set(true)}
        title={`Tick ${what}`}
        className={btn}
      >
        <CheckSquare aria-hidden />
        {group ? "Tick these" : "Tick all"}
      </button>
      <button
        type="button"
        onClick={() => set(false)}
        title={`Untick ${what}`}
        className={btn}
      >
        <Square aria-hidden />
        {group ? "Untick these" : "Untick all"}
      </button>
    </span>
  );
}
