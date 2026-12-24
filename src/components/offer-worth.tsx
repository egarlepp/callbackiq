import { formatMoney, SEGMENTS, type Worth } from "@/lib/jobs/offer";

/** What a year-one total is made of, drawn against `max` so bars beside each other compare. */
export function OfferBar({ worth, max, currency }: { worth: Worth; max: number; currency: string }) {
  const parts = SEGMENTS.filter((s) => worth[s.key] > 0);
  return (
    <div role="img" aria-label={parts.map((s) => `${s.label}: ${formatMoney(worth[s.key], currency)}`).join(", ") || "Nothing to draw yet"} className="flex h-5 gap-0.5">
      {parts.map((s) => (
        <span key={s.key} title={`${s.label}: ${formatMoney(worth[s.key], currency)}`} className={`h-full last:rounded-r ${s.className}`} style={{ width: `${(worth[s.key] / max) * 100}%` }} />
      ))}
    </div>
  );
}

export function OfferLegend({ stacked = false }: { stacked?: boolean }) {
  return (
    <ul className={`flex text-xs text-muted ${stacked ? "flex-col gap-1.5" : "flex-wrap gap-x-5 gap-y-1"}`}>
      {SEGMENTS.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className={`size-2.5 shrink-0 rounded-sm ${s.className}`} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}
