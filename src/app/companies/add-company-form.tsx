"use client";

import { ArrowRight, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { addCompanyAction } from "./actions";
import { CompanyBadge } from "@/components/company-badge";
import { CompanyLookPicker } from "@/components/company-look-picker";
import type { CompanyChoice } from "@/components/company-picker";
import { SubmitButton } from "@/components/submit-button";
import { Field, inputClass } from "@/components/ui";
import { similarCompanies } from "@/lib/companies/match";

/** Adds a company, pointing out one you already have under a similar name as you type. */
export function AddCompanyForm({ companies }: { companies: readonly CompanyChoice[] }) {
  const [name, setName] = useState("");
  const lookAlikes = name.trim() ? similarCompanies(name, companies) : [];
  const same = lookAlikes.find((m) => m.level === "same");
  return (
    <form action={addCompanyAction} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Company name">
          <input name="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Northwind Ledger" autoComplete="off" />
        </Field>
        <Field label="Website" hint="optional">
          <input name="website" type="text" inputMode="url" maxLength={500} className={inputClass} placeholder="https://northwind.example" autoComplete="off" />
        </Field>
        <Field label="HQ" hint="optional; research fills it if empty">
          <input name="hq" type="text" maxLength={120} className={inputClass} placeholder="Austin, Texas, USA" autoComplete="off" />
        </Field>
      </div>
      {lookAlikes.length ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-bold">{same ? "You already have this company." : "You have a company with a similar name."}</p>
          <ul className="mt-2 space-y-1">
            {lookAlikes.map(({ item }) => (
              <li key={item.id} className="flex items-center gap-2">
                <CompanyBadge look={item.look} />
                <Link href={`/companies/${item.id}`} className="inline-flex items-center gap-1 font-semibold text-accent-text underline">
                  {item.name}
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs">{same ? "Adding it opens the one you have, so it is never added twice." : "Open it instead, or add this as a different company."}</p>
        </div>
      ) : null}
      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer text-sm font-bold text-ink">Icon and color (optional)</summary>
        <div className="mt-3">
          <CompanyLookPicker company={name} names={{ icon: "companyIcon", color: "companyColor", touched: "companyLookSet" }} />
        </div>
      </details>
      <SubmitButton title={same ? `Open the company you already have` : "Add this company to your list"} icon={<Plus />} pending="Adding…">
        {same ? `Open ${same.item.name}` : "Add company"}
      </SubmitButton>
    </form>
  );
}
