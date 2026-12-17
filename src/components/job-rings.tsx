import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { LOOK } from "@/components/home-loop";
import type { HomeLoop } from "@/lib/services/home-loop";
import { loopNextStep, stepHref } from "@/lib/services/job-loops";

function MiniRing({ done, total, stroke, label }: { done: number; total: number; stroke: string; label: string }) {
  const size = 22;
  const r = size / 2 - 3;
  const c = 2 * Math.PI * r;
  const filled = total ? Math.max(0.04, done / total) * c : 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="shrink-0">
      <title>{label}</title>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth="3.5" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={stroke} strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${filled} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  );
}

/** Your jobs: a ring per P for one job, and its one next step. */
export function JobRings({ roleId, loop }: { roleId: string; loop: HomeLoop | undefined }) {
  if (!loop) return <span className="text-muted">–</span>;
  const next = loopNextStep(loop);
  return (
    <div className="min-w-44">
      <div className="flex items-center gap-2.5">
        {loop.columns.map((col) => {
          const look = LOOK[col.key];
          return <MiniRing key={col.key} done={col.done} total={col.total} stroke={look.stroke} label={`${look.name}: ${col.total ? `${col.done} of ${col.total} done` : "nothing to count yet"}`} />;
        })}
      </div>
      {next ? (
        <Link href={stepHref(next.step, roleId)} title={next.step.title} className={`mt-1 inline-flex items-start gap-1 text-[13px] font-bold ${LOOK[next.key].ink} hover:underline`}>
          <ArrowRight className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {next.step.title}
        </Link>
      ) : (
        <div className="mt-1 text-[13px] text-muted">All caught up</div>
      )}
    </div>
  );
}
