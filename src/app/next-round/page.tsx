import Link from "next/link";
import { CircleCheck, CircleX, Hourglass, ListChecks, Scale, ScrollText, TrendingUp, Upload, Waypoints } from "lucide-react";
import { SortableTable } from "@/components/sortable-table";
import { Banner, ButtonLink, Card, CellLink, Chip, MetricCard, PageHeader, SectionLabel } from "@/components/ui";
import { requireUnlocked, rubrics } from "@/lib/app/server";
import { formatDuration } from "@/lib/ingest/call-answers";
import { interviewHref } from "@/lib/links";
import { type Comparison, type InterviewResult, luckLine, MIN_PER_SIDE, signsByLuck, type Verdict } from "@/lib/next-round/compare";
import { type Measure, type MeasureGroup, type MeasureUnit, nextRoundInsights, type NextRoundInterview, type StoryRow } from "@/lib/services/next-round";
import { ResultSelect } from "./result-select";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);

const RESULT_LABELS: Record<InterviewResult, string> = { passed: "Passed", not_passed: "Not passed", waiting: "Waiting", skip: "Not counted" };
const RESULT_TONES: Record<InterviewResult, "people" | "danger" | undefined> = { passed: "people", not_passed: "danger", waiting: undefined, skip: undefined };

const VERDICT_LOOK: Record<Verdict, { label: string; tone?: "people" | "process" }> = {
  look: { label: "Worth a look", tone: "people" },
  early: { label: "Early sign", tone: "process" },
  same: { label: "No clear difference" },
  thin: { label: "Too few to say" },
};
const GROUP_LABELS: Record<MeasureGroup, string> = { scores: "Score", style: "Answer style", lessons: "Lessons" };

function shown(value: number | null, unit: MeasureUnit): string {
  if (value === null) return "none yet";
  switch (unit) {
    case "score":
      return String(Math.round(value));
    case "of5":
      return `${oneDecimal(value)} of 5`;
    case "seconds":
      return formatDuration(value * 1000);
    case "words":
      return `${oneDecimal(value)} words`;
    case "rate":
      return `${oneDecimal(value)} a minute`;
    case "count":
      return oneDecimal(value);
    case "percent":
      return `${Math.round(value)}%`;
  }
}

function verdictHint(c: Comparison): string {
  if (c.luck === null) return `Needs at least ${MIN_PER_SIDE} interviews you passed and ${MIN_PER_SIDE} you didn't.`;
  return luckLine(c.luck);
}

function VerdictChip({ result }: { result: Comparison }) {
  const look = VERDICT_LOOK[result.verdict];
  return (
    <span title={verdictHint(result)}>
      <Chip tone={look.tone}>{look.label}</Chip>
    </span>
  );
}

/** Points that would cover each other on the lane, joined, so no interview is hidden. */
function together(points: Measure["points"], at: (v: number) => number): Measure["points"][] {
  const groups: Measure["points"][] = [];
  for (const p of [...points].sort((a, b) => a.value - b.value)) {
    const last = groups.at(-1);
    const first = last?.[0];
    if (last && first && at(p.value) - at(first.value) < 3) last.push(p);
    else groups.push([p]);
  }
  return groups;
}

/** Every interview as a dot (a number where several share a spot), passed over not passed, on one scale, so any overlap shows. */
function DotLanes({ m, names }: { m: Measure; names: ReadonlyMap<string, NextRoundInterview> }) {
  const values = m.points.map((p) => p.value);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const at = (v: number) => (span ? 4 + ((v - low) / span) * 92 : 50);
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-xs text-muted">
      {[true, false].map((passed) => {
        const average = passed ? m.result.passedAverage : m.result.notPassedAverage;
        return (
          <div key={String(passed)} className="contents">
            <span>{passed ? "Passed" : "Not passed"}</span>
            <span className="relative block h-5 rounded bg-surface-2">
              {average === null ? null : (
                <span aria-hidden className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-line-2" style={{ left: `${at(average)}%` }} />
              )}
              {together(m.points.filter((p) => p.passed === passed && names.has(p.roundId)), at).map((group) => {
                const label = group
                  .map((p) => {
                    const i = names.get(p.roundId);
                    return `${i?.name}, ${i?.company ?? i?.job}: ${shown(p.value, m.unit)}`;
                  })
                  .join("\n");
                const look = `absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${passed ? "border-people bg-people" : "border-danger bg-surface"}`;
                const style = { left: `${group.reduce((n, p) => n + at(p.value), 0) / group.length}%` };
                const only = group.length === 1 ? names.get(group[0]?.roundId ?? "") : undefined;
                return only ? (
                  <Link key={only.id} href={interviewHref(only.roleId, only.id)} title={label} aria-label={label} className={`${look} size-3`} style={style} />
                ) : (
                  <span
                    key={group[0]?.roundId}
                    role="img"
                    title={label}
                    aria-label={label}
                    className={`${look} grid size-5 place-items-center text-[0.65rem] leading-none font-bold ${passed ? "text-surface" : "text-danger"}`}
                    style={style}
                  >
                    {group.length}
                  </span>
                );
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MeasureRow({ m, names }: { m: Measure; names: ReadonlyMap<string, NextRoundInterview> }) {
  const r = m.result;
  return (
    <li className="grid gap-x-6 gap-y-3 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold text-ink">{m.label}</h3>
          <VerdictChip result={r} />
          <span className="text-xs text-muted">{GROUP_LABELS[m.group]}</span>
        </div>
        <p className="mt-1 text-sm text-ink">
          {shown(r.passedAverage, m.unit)} in {plural(r.passed, "interview")} you passed, {shown(r.notPassedAverage, m.unit)} in {r.notPassed} you didn&apos;t.
        </p>
        {r.middle !== null && r.passed && r.notPassed ? (
          <p className="mt-0.5 text-sm text-muted">
            Above {shown(r.middle, m.unit)}: {r.passedAbove} of {r.passed} passed, {r.notPassedAbove} of {r.notPassed} not passed.
          </p>
        ) : null}
        <p className="mt-1 text-xs text-muted">
          {m.hint} {r.luck === null ? "" : luckLine(r.luck)}
        </p>
      </div>
      <div className="self-center">
        <DotLanes m={m} names={names} />
      </div>
    </li>
  );
}

function StoriesCard({ rows, read, names }: { rows: readonly StoryRow[]; read: { passed: number; notPassed: number }; names: ReadonlyMap<string, NextRoundInterview> }) {
  return (
    <Card title="Stories you told" icon={<ScrollText />} className="mb-6" padded={false}>
      <p className="px-5 pt-4 pb-3 text-sm text-muted">
        A story counts as told when an answer from the interview is saved as a best answer that tells it, or shares enough of the
        story&apos;s own words. Open the interview to check. Read from {plural(read.passed, "interview")} you passed and {read.notPassed} you
        didn&apos;t.
      </p>
      <SortableTable
        id="st"
        wrapClassName="table-wrap relative overflow-x-auto"
        columns={[
          { key: "story", label: "Story" },
          { key: "passed", label: "Told in passed" },
          { key: "not", label: "Told in not passed" },
          { key: "where", label: "Where", sortable: false },
          { key: "sign", label: "What it says" },
        ]}
        empty={<p className="px-5 py-6 text-sm text-muted">None of your stories were found in these interviews yet.</p>}
        rows={rows.map((s) => {
          const inPassed = s.told.filter((t) => t.passed).length;
          const inNot = s.told.length - inPassed;
          return {
            key: s.id,
            cells: {
              story: (
                <CellLink href="/stories/library" title="Open your stories">
                  {s.title}
                </CellLink>
              ),
              passed: `${inPassed} of ${s.result.passed}`,
              not: `${inNot} of ${s.result.notPassed}`,
              where: (
                <ul className="space-y-0.5">
                  {s.told.map((t) => {
                    const i = names.get(t.roundId);
                    return i ? (
                      <li key={t.roundId}>
                        <CellLink href={interviewHref(i.roleId, i.id)} title="Open this interview">
                          {i.name}, {i.company ?? i.job}
                        </CellLink>
                      </li>
                    ) : null;
                  })}
                </ul>
              ),
              sign: <VerdictChip result={s.result} />,
            },
            sort: { story: s.title, passed: s.result.passedAverage, not: s.result.notPassedAverage, sign: s.result.luck },
          };
        })}
      />
    </Card>
  );
}

export default async function NextRoundPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const n = nextRoundInsights(ctx.database.db, rubrics(), { kind: sp.kind });
  const names = new Map(n.interviews.map((i) => [i.id, i]));
  const counted = n.kind ?? n.totals;
  const decided = n.interviews.filter(
    (i) => (i.reading.result === "passed" || i.reading.result === "not_passed") && (!n.kind || (i.kind?.key ?? "unset") === n.kind.key),
  );
  const withData = decided.filter((i) => i.hasData);
  const passedWithData = withData.filter((i) => i.reading.result === "passed").length;
  const compared = { passed: passedWithData, notPassed: withData.length - passedWithData };
  const enough = compared.passed >= MIN_PER_SIDE && compared.notPassed >= MIN_PER_SIDE;
  const comparable = n.measures.filter((m) => m.result.verdict !== "thin");
  const thin = n.measures.filter((m) => m.result.verdict === "thin");
  const signs = comparable.filter((m) => m.result.verdict !== "same").length;
  const missingData = decided.length - withData.length;

  return (
    <>
      <PageHeader title="What gets you to the next round">
        The interviews that led to another step, beside the ones that didn&apos;t: your scores, how you answered and the stories you told.
        Worked out on this computer; nothing is sent to the AI.
      </PageHeader>

      {n.interviews.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-2 p-10 text-center">
          <p className="mb-4 text-sm text-muted">No finished interviews yet. Once a few are over and their transcripts are in, this page compares them.</p>
          <ButtonLink title="Bring in a transcript or notes from an interview" href="/import" icon={<Upload />}>
            Import an interview
          </ButtonLink>
        </div>
      ) : (
        <>
          <section className="mb-6 grid gap-3 sm:grid-cols-2 md:grid-cols-4">
            <MetricCard label="Passed" icon={<CircleCheck />} value={counted.passed} detail="Led to another step" />
            <MetricCard label="Not passed" icon={<CircleX />} value={counted.notPassed} detail="The last step before a no" />
            <MetricCard label="Waiting" icon={<Hourglass />} value={n.totals.waiting} detail={n.kind ? "All rounds, not counted yet" : "Not counted yet"} />
            <MetricCard
              label="Differences found"
              icon={<Scale />}
              value={comparable.length ? `${signs} of ${comparable.length}` : "None yet"}
              detail={comparable.length ? "things compared" : undefined}
            />
          </section>

          <Banner tone="info">
            {enough ? (
              <>
                <strong>Read these as hints, not causes.</strong> With {plural(compared.passed + compared.notPassed, "interview")}, some differences
                are luck.{" "}
                {comparable.length > 1
                  ? `Of the ${comparable.length} things compared here, about ${signsByLuck(comparable.length)} would show at least an early sign by luck alone.`
                  : ""}{" "}
                Kinds of round differ too: a recruiter screen is short and often passed, so compare one kind at a time once you have enough.
              </>
            ) : (
              <>
                <strong>Too few interviews to compare{n.kind ? ` for ${n.kind.label}` : ""}.</strong> This needs at least {MIN_PER_SIDE} you passed and{" "}
                {MIN_PER_SIDE} you didn&apos;t; there {compared.passed === 1 ? "is" : "are"} {compared.passed} and {compared.notPassed} with a transcript or scores. The numbers below are
                what those interviews show, not a pattern.
              </>
            )}
          </Banner>

          {missingData ? (
            <Banner tone="warn">
              {plural(missingData, "interview has", "interviews have")} a result but no labeled transcript or scored answers, so{" "}
              {missingData === 1 ? "it is" : "they are"} left out of the comparison. Bring transcripts in on{" "}
              <Link href="/import" title="Open Imports" className="font-semibold underline">
                Imports
              </Link>
              .
            </Banner>
          ) : null}

          {n.kinds.length ? (
            <Card title="How far each kind of round got you" icon={<Waypoints />} className="mb-6">
              <p className="mb-3 text-sm text-muted">Pick a kind to compare only those interviews.</p>
              <nav className="flex flex-wrap gap-2" aria-label="Kind of round">
                {[null, ...n.kinds].map((k) => {
                  const current = (k?.key ?? null) === (n.kind?.key ?? null);
                  return (
                    <Link
                      key={k?.key ?? "all"}
                      href={k ? `/next-round?kind=${encodeURIComponent(k.key)}` : "/next-round"}
                      title={k ? `Compare only: ${k.label}` : "Compare every kind of round together"}
                      aria-current={current ? "page" : undefined}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold ${current ? "bg-accent text-on-accent" : "border border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
                    >
                      {k ? k.label : "All rounds"}
                      <span className="font-semibold">
                        {k ? k.passed : n.totals.passed} of {k ? k.passed + k.notPassed : n.totals.passed + n.totals.notPassed} passed
                      </span>
                    </Link>
                  );
                })}
              </nav>
            </Card>
          ) : null}

          <Card title="What was different" icon={<TrendingUp />} className="mb-6">
            {comparable.length ? (
              <ul>
                {comparable.map((m) => (
                  <MeasureRow key={m.key} m={m} names={names} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                Nothing has {MIN_PER_SIDE} interviews on each side yet. Label who said what in a transcript for your answer style, and score its answers for
                the rest.
              </p>
            )}
            {thin.length ? (
              <details className="mt-5 border-t border-line pt-4">
                <summary title="Show what has too few interviews to compare" className="cursor-pointer text-sm font-semibold text-ink">
                  {comparable.length ? plural(thin.length, "more has", "more have") : plural(thin.length, "thing has", "things have")} too few interviews to say
                </summary>
                <ul className="mt-4">
                  {thin.map((m) => (
                    <MeasureRow key={m.key} m={m} names={names} />
                  ))}
                </ul>
              </details>
            ) : null}
          </Card>

          <StoriesCard rows={n.stories} read={n.storyInterviews} names={names} />

          <Card title="How each interview was read" icon={<ListChecks />} padded={false}>
            <div className="px-5 pt-4 pb-3">
              <SectionLabel>The rule</SectionLabel>
              <p className="text-sm text-muted">
                An interview was passed when a later one followed on the same job, or the job reached an offer. The last day of interviews on a job
                that didn&apos;t select you was not passed. Anything else waits. Interviews booked together, or a company that went quiet, can be read
                wrong: set those yourself.
              </p>
            </div>
            <SortableTable
              id="iv"
              wrapClassName="table-wrap relative overflow-x-auto"
              columns={[
                { key: "interview", label: "Interview" },
                { key: "company", label: "Company" },
                { key: "date", label: "Date" },
                { key: "result", label: "Result" },
                { key: "why", label: "Why" },
                { key: "data", label: "Compared" },
                { key: "set", label: "How it went", sortable: false },
              ]}
              rows={n.interviews.map((i) => {
                const { result, why, auto, set } = i.reading;
                const counted = result === "passed" || result === "not_passed";
                return {
                  key: i.id,
                  cells: {
                    interview: (
                      <CellLink href={interviewHref(i.roleId, i.id)} title="Open this interview">
                        {i.name}
                      </CellLink>
                    ),
                    company: i.company ?? i.job,
                    date: <span className="whitespace-nowrap">{i.date}</span>,
                    result: <Chip tone={RESULT_TONES[result]}>{RESULT_LABELS[result]}</Chip>,
                    why,
                    data: counted ? (i.hasData ? "Yes" : "No transcript") : "No",
                    set: <ResultSelect roundId={i.id} interview={i.name} value={set} auto={RESULT_LABELS[auto]} />,
                  },
                  sort: { interview: i.name, company: i.company ?? i.job, date: i.date, result: RESULT_LABELS[result], why },
                };
              })}
            />
          </Card>
        </>
      )}
    </>
  );
}
