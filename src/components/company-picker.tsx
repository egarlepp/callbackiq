"use client";

import { Building2, Plus, Undo2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { inputClass, selectClass } from "@/components/ui";
import { similarCompanies } from "@/lib/companies/match";
import type { CompanyLook } from "@/lib/jobs/company-look";

export interface CompanyChoice {
  id: string;
  name: string;
  look: CompanyLook;
  website: string | null;
}

/** What is picked: an existing company (id) or a new one typed by name. */
export interface CompanyPick {
  companyId: string | null;
  name: string;
  website: string | null;
}

const NEW = "__new__";

/**
 * Chooses the company for a job from the companies you already have, with
 * "Add a new company" at the end of the list. Typing a new name points out a
 * company you already have under a similar name, with a button to use it.
 *
 * With `names`, the pick is sent with the surrounding form as `companyId`
 * (an existing company) or `company` (a new name). Without it nothing is
 * submitted and `onChange` reports the pick (for the Add job dialog).
 */
export function CompanyPicker({
  companies,
  defaultCompanyId = "",
  defaultName = "",
  names,
  onChange,
  inputRef,
}: {
  companies: readonly CompanyChoice[];
  defaultCompanyId?: string;
  /** A name to start with; picks the matching company when there is one, else starts a new one. */
  defaultName?: string;
  names?: { id: string; name: string };
  onChange?: (pick: CompanyPick) => void;
  inputRef?: React.Ref<HTMLSelectElement>;
}) {
  // Only the first render's defaults matter.
  const [initial] = useState(() => {
    if (defaultCompanyId && companies.some((c) => c.id === defaultCompanyId)) return { select: defaultCompanyId, name: "" };
    if (defaultName) {
      const same = similarCompanies(defaultName, companies).find((m) => m.level === "same");
      return same ? { select: same.item.id, name: "" } : { select: NEW, name: defaultName };
    }
    return { select: companies.length ? "" : NEW, name: "" };
  });
  const [select, setSelect] = useState(initial.select);
  const [name, setName] = useState(initial.name);

  const report = (nextSelect: string, nextName: string) => {
    const c = companies.find((x) => x.id === nextSelect);
    onChange?.(c ? { companyId: c.id, name: c.name, website: c.website } : { companyId: null, name: nextName.trim(), website: null });
  };
  const choose = (v: string) => {
    setSelect(v);
    report(v, name);
  };
  const type = (v: string) => {
    setName(v);
    report(select, v);
  };

  const isNew = select === NEW;
  const picked = companies.find((c) => c.id === select) ?? null;
  const lookAlikes = isNew && name.trim() ? similarCompanies(name, companies) : [];

  return (
    <div className="space-y-2">
      {names ? (
        <>
          <input type="hidden" name={names.id} value={isNew ? "" : select} />
          <input type="hidden" name={names.name} value={isNew ? name : ""} />
        </>
      ) : null}
      <div className="flex items-center gap-2">
        {picked ? <CompanyBadge look={picked.look} /> : null}
        <select
          ref={inputRef}
          value={select}
          onChange={(e) => choose(e.target.value)}
          required
          aria-label="Company"
          className={`${selectClass} min-w-0 flex-1`}
        >
          <option value="" disabled>
            Choose a company…
          </option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value={NEW}>+ Add a new company…</option>
        </select>
      </div>
      {isNew ? (
        <div className="space-y-2">
          <input
            value={name}
            onChange={(e) => type(e.target.value)}
            required
            maxLength={120}
            autoComplete="off"
            aria-label="New company name"
            placeholder="New company's name"
            className={inputClass}
          />
          {lookAlikes.length ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
              <p className="font-bold">
                {lookAlikes[0]?.level === "same" ? "You already have this company:" : "You have a company with a similar name:"}
              </p>
              <ul className="mt-1.5 space-y-1">
                {lookAlikes.map(({ item }) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-2">
                    <CompanyBadge look={item.look} />
                    <span className="font-semibold">{item.name}</span>
                    <button title="Use the company you already have" type="button" onClick={() => choose(item.id)} className="inline-flex items-center gap-1 font-bold text-accent-text underline">
                      <Undo2 className="size-3.5" aria-hidden />
                      Use it
                    </button>
                  </li>
                ))}
              </ul>
              {lookAlikes[0]?.level === "same" ? <p className="mt-1.5">Saving uses the existing company, so it is never added twice.</p> : null}
            </div>
          ) : null}
          {companies.length ? (
            <button title="Pick a different company" type="button" onClick={() => choose("")} className="text-xs font-semibold text-muted underline">
              Back to the list
            </button>
          ) : null}
        </div>
      ) : picked ? (
        <p className="text-xs text-muted">
          <Link href={`/companies/${picked.id}`} target="_blank" className="inline-flex items-center gap-1 font-semibold text-accent-text underline">
            <Building2 className="size-3.5" aria-hidden />
            Open {picked.name}
          </Link>{" "}
          to edit it or add its people.
        </p>
      ) : (
        <p className="flex items-center gap-1 text-xs text-muted">
          <Plus className="size-3.5" aria-hidden />
          Not in the list? Pick &ldquo;Add a new company&rdquo; at the bottom.
        </p>
      )}
    </div>
  );
}
