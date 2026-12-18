import { BookCheck, Gauge, Repeat2, Star } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CornerIcon } from "@/components/ui";
import type { MomentumSummary } from "@/lib/services/momentum";

/*
 * Home banner, Momentum view: practice and progress tiles with small charts.
 * Colors checked on navy. Charts are decorative; each tile states its numbers.
 */

const TEAL = "var(--brand-accent)";
const TRACE = "var(--brand-trace)";
const AMBER = "#F2C46B";
const STEEL = "#2F5B8A";

export const MOMENTUM_ASIDE = "Last 14 days · bright bars are this week";

function Bars({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  return (
    <svg viewBox={`0 0 ${values.length * 8} 30`} className="h-8 w-full" preserveAspectRatio="none" aria-hidden>
      {values.map((v, i) => (
        <rect key={i} x={i * 8 + 1} y={30 - Math.max(1.5, (v / max) * 28)} width="6" height={Math.max(1.5, (v / max) * 28)} rx="1.5" style={{ fill: i >= values.length - 7 ? TEAL : TRACE }} />
      ))}
    </svg>
  );
}

function Line({ values }: { values: (number | null)[] }) {
  const pts = values.flatMap((v, i) => (v === null ? [] : [{ i, v }]));
  if (pts.length < 2) return <div className="h-8" aria-hidden />;
  const min = Math.min(...pts.map((p) => p.v)) - 4;
  const max = Math.max(...pts.map((p) => p.v)) + 4;
  const w = 120;
  const xy = pts.map((p) => ({ x: (p.i / (values.length - 1)) * w, y: 30 - ((p.v - min) / (max - min)) * 28 }));
  const last = xy[xy.length - 1];
  return (
    <svg viewBox={`0 0 ${w} 32`} className="h-8 w-full overflow-visible" preserveAspectRatio="none" aria-hidden>
      <polyline points={xy.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" style={{ stroke: TEAL }} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {last ? <circle cx={last.x} cy={last.y} r="2.5" style={{ fill: TEAL }} /> : null}
    </svg>
  );
}

function Split({ parts }: { parts: { n: number; color: string; title: string }[] }) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  return (
    <span className="mt-2 flex h-2 overflow-hidden rounded-full bg-navy-line" aria-hidden>
      {total
        ? parts.map((p) => <span key={p.title} title={p.title} className="block h-full" style={{ width: `${(p.n / total) * 100}%`, background: p.color }} />)
        : null}
    </span>
  );
}

function Tile({ icon, name, value, delta, href, chart, detail }: { icon: ReactNode; name: string; value: string; delta?: string | null; href: string; chart: ReactNode; detail: ReactNode }) {
  return (
    <Link href={href} className="relative flex flex-col bg-navy/75 px-4.5 py-4 hover:bg-navy-2 [&>*:not([aria-hidden])]:relative">
      <CornerIcon icon={icon} onBrand />
      <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.14em] text-on-brand-muted uppercase [&_svg]:size-3.5 [&_svg]:text-teal">
        {icon}
        {name}
      </span>
      <span className="mt-1.5 flex items-baseline gap-2">
        <span className="text-4xl leading-none font-extrabold text-white">{value}</span>
        {delta ? <span className="text-xs font-bold text-teal">{delta}</span> : null}
      </span>
      <span className="mt-2 block">{chart}</span>
      <span className="mt-1.5 text-xs">{detail}</span>
    </Link>
  );
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function MomentumPanel({ momentum: m }: { momentum: MomentumSummary }) {
  const repsDelta = m.repsThisWeek - m.repsLastWeek;
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-navy-line bg-navy-line lg:grid-cols-4">
      <Tile
        icon={<Repeat2 aria-hidden />}
        name="Practice this week"
        value={String(m.repsThisWeek)}
        delta={m.repsThisWeek || m.repsLastWeek ? `${signed(repsDelta)} vs last week` : null}
        href="/practice"
        chart={<Bars values={m.repsByDay} />}
        detail={m.streak > 1 ? `${m.streak}-day streak` : m.repsThisWeek ? "Answers practiced in the last 7 days" : "No practice in the last 7 days"}
      />
      <Tile
        icon={<Gauge aria-hidden />}
        name="Average score"
        value={m.score === null ? "–" : String(m.score)}
        delta={m.scoreChange === null ? null : `${signed(m.scoreChange)} in ${m.scoreByWeek.length} weeks`}
        href="/progress"
        chart={<Line values={m.scoreByWeek} />}
        detail={m.score === null ? "Score a practice answer to start the trend" : "Weekly average of scored practice"}
      />
      <Tile
        icon={<BookCheck aria-hidden />}
        name="Bank practiced"
        value={`${m.bank.practiced + m.bank.due}/${m.bank.total}`}
        href="/questions"
        chart={
          <Split
            parts={[
              { n: m.bank.practiced, color: TEAL, title: "Practiced" },
              { n: m.bank.due, color: AMBER, title: "Due for review" },
              { n: m.bank.never, color: TRACE, title: "Never practiced" },
            ]}
          />
        }
        detail={`${m.bank.due} due for review · ${m.bank.never} never practiced`}
      />
      <Tile
        icon={<Star aria-hidden />}
        name="Best answers"
        value={String(m.best.verified)}
        delta={m.best.verifiedThisWeek ? `+${m.best.verifiedThisWeek} this week` : null}
        href="/library"
        chart={
          <Split
            parts={[
              { n: m.best.verified, color: TEAL, title: "Verified" },
              { n: m.best.drafts, color: STEEL, title: "Drafts" },
            ]}
          />
        }
        detail={`Verified · ${m.best.drafts} ${m.best.drafts === 1 ? "draft" : "drafts"} to check`}
      />
    </div>
  );
}
