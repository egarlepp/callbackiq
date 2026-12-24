import { Field, inputClass } from "@/components/ui";
import type { OfferTerms } from "@/lib/jobs/offer";

const text = (n: number | null | undefined) => (n === null || n === undefined ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 4 }));

function Amount({ name, label, hint, value }: { name: string; label: string; hint?: string; value: number | null | undefined }) {
  return (
    <Field label={label} hint={hint}>
      <input name={name} defaultValue={text(value)} maxLength={20} inputMode="decimal" autoComplete="off" className={inputClass} />
    </Field>
  );
}

/** The pay and terms an offer and the user's job today have in common. Only the numbers the user has are needed. */
export function TermsFields({ terms, home, today = false }: { terms: OfferTerms | null; home: string; today?: boolean }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Amount name="base" label="Base a year" hint="225,000 or 225k" value={terms?.base} />
        <Amount name="bonusPct" label="Bonus at target" hint="% of base" value={terms?.bonusPct} />
        {today ? null : <Amount name="signOn" label="Sign-on" hint="paid once" value={terms?.signOn} />}
        <Amount name="matchPct" label="Retirement match" hint="% of base" value={terms?.matchPct} />
        <Amount name="health" label="Health cost to you" hint="a year" value={terms?.health} />
        <Amount name="daysOff" label="Days off" hint="a year" value={terms?.daysOff} />
        <Field label="Where you work">
          <input name="location" defaultValue={terms?.location ?? ""} maxLength={120} placeholder="Hybrid, Denver" className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Amount name="equityYear" label="Equity a year" hint="their figure" value={terms?.equityYear} />
        <Amount name="equityCount" label="How much you count" hint="% of that" value={terms?.equityCount ?? 100} />
        <Field label="What kind" hint="optional" className="lg:col-span-2">
          <input name="equityNote" defaultValue={terms?.equityNote ?? ""} maxLength={200} placeholder="Private options, four years, nothing in the first" className={inputClass} />
        </Field>
      </div>
      <p className="text-xs text-muted">Shares you can sell today can count in full. Options in a private company may never pay, so count as much of them as you would bet on.</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Currency">
          <input name="currency" defaultValue={terms?.currency ?? home} required minLength={3} maxLength={3} autoCapitalize="characters" className={`${inputClass} uppercase`} />
        </Field>
        {today ? null : (
          <Amount name="rate" label={`1 of it in ${home}`} hint={`only if not ${home}`} value={terms && terms.currency !== home ? terms.rate : null} />
        )}
      </div>
    </>
  );
}
