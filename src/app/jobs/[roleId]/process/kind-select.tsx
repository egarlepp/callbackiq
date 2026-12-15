"use client";

import { useId, useState } from "react";
import { inputClass, selectClass } from "@/components/ui";
import { ROUND_GROUP_LABELS, ROUND_GROUPS, ROUND_KINDS, roundKind } from "@/lib/jobs/round-catalog";

/**
 * Kind and name of a round on one line, for Edit this round. Posts `kind` (a
 * catalog key, or empty for your own kind) and `name`. The name follows the
 * kind until you type your own.
 */
export function KindSelect({ initialKind, initialName }: { initialKind?: string | null; initialName?: string }) {
  const id = useId();
  const [kind, setKind] = useState(roundKind(initialKind)?.key ?? "");
  const [name, setName] = useState(initialName ?? "");
  const picked = roundKind(kind);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm" htmlFor={`${id}-kind`}>
        <span className="font-bold text-ink">Kind</span>
        <select
          id={`${id}-kind`}
          name="kind"
          value={kind}
          onChange={(e) => {
            const prev = roundKind(kind)?.label ?? "";
            const next = roundKind(e.target.value);
            setKind(e.target.value);
            if (next && (!name.trim() || name === prev)) setName(next.label);
          }}
          className={`${selectClass} mt-1.5 w-full`}
        >
          <option value="">Your own kind</option>
          {ROUND_GROUPS.map((g) => (
            <optgroup key={g} label={ROUND_GROUP_LABELS[g]}>
              {ROUND_KINDS.filter((k) => k.group === g).map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {picked ? <span className="mt-1 block text-xs text-muted">Usually tests: {picked.tests}</span> : null}
      </label>
      <label className="block text-sm" htmlFor={`${id}-name`}>
        <span className="font-bold text-ink">Name on the job page</span>
        <input id={`${id}-name`} name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required className={`${inputClass} mt-1.5`} />
      </label>
    </div>
  );
}
