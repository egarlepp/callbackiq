import { fitTone } from "@/lib/jobs/fit";

const BAR = { good: "bg-people", fair: "bg-product", poor: "bg-danger", none: "bg-line" } as const;

/** A readiness bar: green from 70%, amber from 40%, red under; the percent beside it unless `bare`. */
export function FitMeter({ percent, label, bare = false, className = "" }: { percent: number; label: string; bare?: boolean; className?: string }) {
  const tone = fitTone(percent);
  return (
    <span className={`flex items-center gap-2 ${className}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={label}>
      <span className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-line">
        <span className={`block h-full rounded-full ${BAR[tone]}`} style={{ width: `${Math.max(percent, 3)}%` }} />
      </span>
      {bare ? null : <span className="text-sm font-extrabold text-ink tabular-nums">{percent}%</span>}
    </span>
  );
}
