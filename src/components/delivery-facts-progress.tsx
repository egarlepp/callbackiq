import { Hash, Ruler, Table2 } from "lucide-react";
import { Card } from "@/components/ui";
import { weekStart, type FactsRow } from "@/lib/services/analytics";
import { summarizeFacts, type FactsSummary, type FactsView } from "@/lib/text/delivery-facts";

const DAY_MS = 86_400_000;
const weekFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export interface FactsItem {
  row: FactsRow;
  view: FactsView;
}

interface WeekPoint {
  week: Date;
  practice: number | null;
  practiceAnswers: number;
  written: number | null;
  writtenAnswers: number;
}

/** Fillers per minute by week: practice from measured recordings, interviews from their written transcripts. */
export function fillerWeeks(items: readonly FactsItem[], weeks: number, now: Date): WeekPoint[] {
  const first = weekStart(now).getTime() - (weeks - 1) * 7 * DAY_MS;
  const out: WeekPoint[] = [];
  for (let k = 0; k < weeks; k++) {
    const start = first + k * 7 * DAY_MS;
    const inWeek = items.filter((i) => {
      const t = weekStart(i.row.createdAt).getTime();
      return t === start;
    });
    const rate = (xs: FactsItem[]) => {
      const minutes = xs.reduce((m, i) => m + i.view.length.seconds / 60, 0);
      return minutes > 0 ? Math.round((xs.reduce((m, i) => m + i.view.facts.fillers.total, 0) / minutes) * 10) / 10 : null;
    };
    const practice = inWeek.filter((i) => i.view.fillersPerMinute !== null);
    const written = inWeek.filter((i) => i.view.source === "imported");
    out.push({ week: new Date(start), practice: rate(practice), practiceAnswers: practice.length, written: rate(written), writtenAnswers: written.length });
  }
  return out;
}

export function DeliveryFactsProgress({ items, weeks, now, maxFillersPerMinute }: { items: FactsItem[]; weeks: number; now: Date; maxFillersPerMinute: number | null }) {
  if (!items.length) return null;
  const points = fillerWeeks(items, weeks, now);
  const summary = summarizeFacts(items.map((i) => ({ view: i.view, category: i.row.category })));
  const half = Math.min(30, Math.floor(items.length / 2));
  return (
    <section className="mt-10">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-ink">
        <Ruler className="size-5" aria-hidden />
        Delivery facts
      </h2>
      <p className="mb-4 text-sm text-muted">
        Counted on this computer from the words of {items.length} answer{items.length === 1 ? "" : "s"}, practice and imported interviews.
        Interview transcripts often leave out um and uh, so their filler line is as written, not as said.
      </p>
      <div className="grid gap-6 md:grid-cols-2">
        <FillerTrend points={points} max={maxFillersPerMinute} />
        <FillerShares summary={summary} />
      </div>
      {half >= 3 ? <Habits items={items} half={half} /> : null}
    </section>
  );
}

function FillerTrend({ points, max }: { points: WeekPoint[]; max: number | null }) {
  const W = 800;
  const H = 110;
  const pad = 8;
  const values = points.flatMap((p) => [p.practice, p.written]).filter((v): v is number => v !== null);
  const hi = Math.max(1, ...values, max ?? 0);
  const x = (i: number) => pad + (i * (W - 2 * pad)) / Math.max(1, points.length - 1);
  const y = (v: number) => H - pad - (v * (H - 2 * pad)) / hi;
  const line = (key: "practice" | "written") =>
    points
      .map((p, i) => ({ i, v: p[key] }))
      .filter((p) => p.v !== null)
      .map((p, k) => `${k === 0 ? "M" : "L"}${x(p.i).toFixed(1)},${y(p.v as number).toFixed(1)}`)
      .join(" ");
  return (
    <Card title="Fillers per minute" icon={<Ruler />}>
      {values.length ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full" role="img" aria-label="Fillers per minute by week">
          {max !== null ? <rect x={pad} width={W - 2 * pad} y={y(max)} height={Math.max(0, y(0) - y(max))} className="fill-people-soft" /> : null}
          <path d={line("practice")} fill="none" strokeWidth={2} className="stroke-accent" />
          <path d={line("written")} fill="none" strokeWidth={2} strokeDasharray="5 4" className="stroke-product" />
          {points.map((p, i) => (
            <g key={i}>
              {p.practice !== null ? (
                <circle cx={x(i)} cy={y(p.practice)} r={3} className="fill-accent">
                  <title>{`Week of ${weekFmt.format(p.week)}: ${p.practice} per min in practice (${p.practiceAnswers} answers)`}</title>
                </circle>
              ) : null}
              {p.written !== null ? (
                <circle cx={x(i)} cy={y(p.written)} r={3} className="fill-product">
                  <title>{`Week of ${weekFmt.format(p.week)}: ${p.written} per min as written in interviews (${p.writtenAnswers} answers)`}</title>
                </circle>
              ) : null}
            </g>
          ))}
        </svg>
      ) : (
        <p className="text-sm text-muted">No answers with a length yet.</p>
      )}
      <p className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-5 bg-accent" aria-hidden /> Practice, measured
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-product" aria-hidden /> Interviews, as written
        </span>
        {max !== null ? <span>Shaded: at most {max} per min</span> : null}
      </p>
    </Card>
  );
}

function FillerShares({ summary }: { summary: FactsSummary }) {
  const top = summary.fillerShares.slice(0, 6);
  return (
    <Card title="Your fillers" icon={<Hash />}>
      {top.length ? (
        <ul className="space-y-2 text-sm">
          {top.map((f) => (
            <li key={f.word} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-3">
              <span className="font-semibold text-ink">&ldquo;{f.word}&rdquo;</span>
              <span className="h-2 rounded-full bg-surface-2">
                <span className="block h-2 rounded-full bg-danger" style={{ width: `${Math.round(f.share * 100)}%` }} />
              </span>
              <span className="text-right text-muted">{Math.round(f.share * 100)}%</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No filler words counted. Change the list in Settings, Words counted.</p>
      )}
      <p className="mt-3 text-xs text-muted">Share of all filler words counted in these answers.</p>
    </Card>
  );
}

const one = (n: number | null, digits = 1) => (n === null ? "—" : String(Math.round(n * 10 ** digits) / 10 ** digits));
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

function Habits({ items, half }: { items: FactsItem[]; half: number }) {
  const sum = (xs: FactsItem[]) => summarizeFacts(xs.map((i) => ({ view: i.view, category: i.row.category })));
  const first = sum(items.slice(0, half));
  const last = sum(items.slice(-half));
  const rows: { label: string; a: string; b: string; better: boolean | null }[] = [
    { label: "Fillers per minute (practice)", a: one(first.fillersPerMinute), b: one(last.fillersPerMinute), better: cmp(first.fillersPerMinute, last.fillersPerMinute, "down") },
    { label: "Words before the answer starts (median)", a: one(first.medianLeadInWords, 0), b: one(last.medianLeadInWords, 0), better: cmp(first.medianLeadInWords, last.medianLeadInWords, "down") },
    { label: "Hedges per answer", a: one(first.hedgesPerAnswer), b: one(last.hedgesPerAnswer), better: cmp(first.hedgesPerAnswer, last.hedgesPerAnswer, "down") },
    { label: "\u201cI\u201d share in behavioral answers", a: pct(first.behavioralSelfShare), b: pct(last.behavioralSelfShare), better: cmp(first.behavioralSelfShare, last.behavioralSelfShare, "up") },
    { label: "Answers with a number", a: pct(first.withNumberShare), b: pct(last.withNumberShare), better: cmp(first.withNumberShare, last.withNumberShare, "up") },
    { label: "Answers within the target length", a: pct(first.withinLengthShare), b: pct(last.withinLengthShare), better: cmp(first.withinLengthShare, last.withinLengthShare, "up") },
  ];
  return (
    <div className="mt-6">
      <Card title={`Answer habits, first ${half} vs last ${half}`} icon={<Table2 />}>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1.5 pr-4 font-semibold">Habit</th>
              <th className="py-1.5 pr-4 font-semibold">First {half}</th>
              <th className="py-1.5 font-semibold">Last {half}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-line">
                <td className="py-2 pr-4 text-ink">{r.label}</td>
                <td className="py-2 pr-4 text-muted">{r.a}</td>
                <td className={`py-2 font-semibold ${r.better === true ? "text-people" : r.better === false ? "text-product" : "text-ink"}`}>{r.b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Green when the habit moved the right way, amber when it moved the wrong way.</p>
      </Card>
    </div>
  );
}

function cmp(a: number | null, b: number | null, good: "up" | "down"): boolean | null {
  if (a === null || b === null || a === b) return null;
  return good === "down" ? b < a : b > a;
}
