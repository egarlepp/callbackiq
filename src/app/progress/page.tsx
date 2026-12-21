import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { CellLink, MethodologyToggle, PageHeader } from "@/components/ui";
import { jobHref } from "@/lib/links";
import { requireUnlocked, rubrics } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, type Methodology } from "@/lib/db/schema";
import { getRubric, getRubricById, type Rubric } from "@/lib/rubrics";
import { deliveryFactRows, deliveryTrends, type WeekTrend } from "@/lib/services/analytics";
import { getWordLists } from "@/lib/services/settings";
import { factsView } from "@/lib/text/delivery-facts";
import { DeliveryFactsProgress } from "@/components/delivery-facts-progress";
import { listMocks } from "@/lib/services/mock";
import { LOOP_WEEKS, progressLoop } from "@/lib/services/progress-loop";
import { ProgressLoop } from "@/components/progress-loop";

const dayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const weekFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

type Metric = {
  key: keyof Omit<WeekTrend, "weekStart" | "answers">;
  label: string;
  unit: string;
  /** Target band, shown as a shaded area. */
  band?: [number, number];
};

/** Targets come from the behavioral rubric of the methodology, the most common kind of question. */
function metricsFor(target: Rubric["target"] | undefined): Metric[] {
  return [
    { key: "averageScore", label: "Score", unit: "/ 100" },
    { key: "wordsPerMinute", label: "Pace", unit: "words/min", ...(target ? { band: [target.wordsPerMinute.min, target.wordsPerMinute.max] as [number, number] } : {}) },
    { key: "fillersPerMinute", label: "Fillers", unit: "per min", ...(target ? { band: [0, target.maxFillersPerMinute] as [number, number] } : {}) },
    { key: "longPauses", label: "Pauses over 2 s", unit: "per answer" },
    { key: "durationSeconds", label: "Answer length", unit: "seconds", ...(target ? { band: [target.durationSeconds.min, target.durationSeconds.max] as [number, number] } : {}) },
  ];
}

function behavioralTarget(methodology: Methodology): Rubric["target"] | undefined {
  try {
    return getRubric(rubrics(), "behavioral", { methodology }).target;
  } catch {
    return undefined;
  }
}

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ method?: string; weeks?: string }> }) {
  const sp = await searchParams;
  const methodology: Methodology = sp.method === "demo" ? "demo" : DEFAULT_METHODOLOGY;
  const weeks = sp.weeks === "26" ? 26 : sp.weeks === "52" ? 52 : 12;
  const ctx = await requireUnlocked();
  const trends = deliveryTrends(ctx.database.db, { methodology, weeks });
  const total = trends.reduce((a, w) => a + w.answers, 0);
  const lists = getWordLists(ctx.database.db);
  const installed = rubrics();
  const targetOf = (id: string | null, version: number | null) => {
    if (!id || version === null) return null;
    try {
      return getRubricById(installed, id, version).target;
    } catch {
      return null;
    }
  };
  const now = new Date();
  const factItems = deliveryFactRows(ctx.database.db, { methodology, weeks, now }).map((row) => ({
    row,
    view: factsView(row.answer, row, targetOf(row.rubricId, row.rubricVersion), lists),
  }));
  const behavioral = behavioralTarget(methodology);
  const mocks = listMocks(ctx.database.db, 50).filter((m) => m.methodology === methodology && m.overall !== null).slice(0, 10);
  const qs = (over: { method?: string; weeks?: number }) => {
    const q = new URLSearchParams();
    const m = over.method ?? methodology;
    if (m !== DEFAULT_METHODOLOGY) q.set("method", m);
    const w = over.weeks ?? weeks;
    if (w !== 12) q.set("weeks", String(w));
    const s = q.toString();
    return s ? `/progress?${s}` : "/progress";
  };

  return (
    <>
      <PageHeader title="Progress">
        Weekly averages of your scored practice answers: score, pace, filler words, long pauses and length. Typed answers count towards
        the score only, and fillers are counted only when a local transcriber produced the transcript.
      </PageHeader>
      <ProgressLoop rows={progressLoop(ctx.database.db, trends, new Date())} weeks={LOOP_WEEKS} />
      <div className="flex flex-wrap items-center gap-6">
        <MethodologyToggle current={methodology} hrefFor={(m) => qs({ method: m })} />
        <nav aria-label="Time range" className="mb-6 flex gap-3 text-sm">
          {[12, 26, 52].map((w) => (
            <Link key={w} href={qs({ weeks: w })} aria-current={w === weeks ? "page" : undefined} className={w === weeks ? "font-bold text-ink" : "text-muted underline"}>
              {w} weeks
            </Link>
          ))}
        </nav>
      </div>

      {total === 0 ? (
        <p className="text-sm">
          No scored practice answers in the last {weeks} weeks for this methodology. <Link href="/practice" className="font-semibold text-accent-text underline">Practice</Link>{" "}
          a few questions and your trends show up here.
        </p>
      ) : (
        <>
          <p className="mb-6 text-sm text-muted">{total} scored answer{total === 1 ? "" : "s"}.</p>
          <div className="grid gap-6 md:grid-cols-2">
            {metricsFor(behavioral).map((m) => (
              <TrendCard key={m.key} metric={m} trends={trends} />
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            Mock interview answers count here once their debrief has scored them. Pauses are measured from word timings: Parakeet
            gives them per word, Whisper only per sentence, and Qwen3-ASR gives none, so its answers leave pauses out.
          </p>
        </>
      )}

      <DeliveryFactsProgress items={factItems} weeks={weeks} now={now} maxFillersPerMinute={behavioral?.maxFillersPerMinute ?? null} />

      {mocks.length ? (
        <section className="mt-10">
          <h2 className="mb-3 text-lg font-bold text-ink">Mock interviews</h2>
          <SortableTable
            id="mocks"
            caption="Mock interviews"
            columns={[
              { key: "date", label: "Date" },
              { key: "for", label: "For" },
              { key: "answers", label: "Answers" },
              { key: "overall", label: "Overall" },
            ]}
            rows={mocks.map((m) => ({
              key: m.id,
              sort: { date: m.startedAt.getTime(), for: m.role, answers: m.answered, overall: m.overall },
              cells: {
                date: <Link href={`/mock/${m.id}`} className="font-semibold text-ink hover:text-accent-text hover:underline">{dayFmt.format(m.startedAt)}</Link>,
                for: m.role && m.roleId ? <CellLink href={jobHref(m.roleId)}>{m.role}</CellLink> : (m.role ?? <span className="text-muted">Any role</span>),
                answers: m.answered,
                overall: m.overall,
              },
            }))}
          />
        </section>
      ) : null}
    </>
  );
}

function TrendCard({ metric, trends }: { metric: Metric; trends: WeekTrend[] }) {
  const points = trends.map((w, i) => ({ i, v: w[metric.key], week: w.weekStart, n: w.answers }));
  const values = points.map((p) => p.v).filter((v): v is number => v !== null);
  const latest = [...points].reverse().find((p) => p.v !== null);
  const first = points.find((p) => p.v !== null);
  const W = 320;
  const H = 96;
  const pad = 8;
  const lo = Math.min(...values, ...(metric.band ? [metric.band[0]] : []), metric.key === "averageScore" ? 0 : Infinity);
  const hi = Math.max(...values, ...(metric.band ? [metric.band[1]] : []), metric.key === "averageScore" ? 100 : -Infinity);
  const span = hi - lo || 1;
  const x = (i: number) => pad + (i * (W - 2 * pad)) / Math.max(1, points.length - 1);
  const y = (v: number) => H - pad - ((v - lo) * (H - 2 * pad)) / span;
  const path = points
    .filter((p) => p.v !== null)
    .map((p, k) => `${k === 0 ? "M" : "L"}${x(p.i).toFixed(1)},${y(p.v as number).toFixed(1)}`)
    .join(" ");
  const change = latest && first && latest !== first ? (latest.v as number) - (first.v as number) : null;

  return (
    <figure className="rounded-xl border border-line bg-surface p-5">
      <figcaption className="mb-2 flex items-baseline justify-between gap-3">
        <span className="text-sm font-bold text-ink">{metric.label}</span>
        <span className="text-sm">
          {latest ? (
            <>
              <span className="text-2xl font-extrabold text-ink">{latest.v}</span> <span className="text-xs text-muted">{metric.unit}</span>
              {change !== null ? (
                <span className="ml-2 text-xs text-muted">
                  {change >= 0 ? "+" : ""}
                  {Math.round(change * 10) / 10} since {weekFmt.format(first?.week ?? new Date())}
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-xs text-muted">no data</span>
          )}
        </span>
      </figcaption>
      {values.length ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full" role="img" aria-label={`${metric.label} by week`}>
          {metric.band ? (
            <rect
              x={pad}
              width={W - 2 * pad}
              y={y(metric.band[1])}
              height={Math.max(0, y(metric.band[0]) - y(metric.band[1]))}
              className="fill-people-soft"
            />
          ) : null}
          <path d={path} fill="none" strokeWidth={2} className="stroke-accent" />
          {points.map((p) =>
            p.v === null ? null : (
              <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={3} className="fill-accent">
                <title>{`Week of ${weekFmt.format(p.week)}: ${p.v} ${metric.unit} (${p.n} answers)`}</title>
              </circle>
            ),
          )}
        </svg>
      ) : null}
      {metric.band ? <p className="mt-1 text-xs text-muted">Shaded: behavioral rubric target {metric.band[0]}–{metric.band[1]} {metric.unit}</p> : null}
    </figure>
  );
}
