/** A coverage bar: green from 70%, amber from 40%, red under. */
export function CoverageBar({ coverage, label }: { coverage: number | null; label: string }) {
  const tone = coverage === null ? "bg-line" : coverage >= 70 ? "bg-people" : coverage >= 40 ? "bg-product" : "bg-danger";
  return (
    <div className="min-w-24" title={label}>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${coverage ?? 0}%` }} />
      </div>
      <p className="mt-1 text-xs text-muted">{label}</p>
    </div>
  );
}
