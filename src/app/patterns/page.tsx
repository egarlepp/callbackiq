import Link from "next/link";
import { Building2, ChartNoAxesColumn, MessageCircleQuestion, Repeat, ScanSearch, UserRound, Waypoints } from "lucide-react";
import { SortableTable } from "@/components/sortable-table";
import { Banner, ButtonLink, Card, CATEGORY_LABELS, CATEGORY_TONES, Chip, MetricCard, PageHeader, SectionLabel } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import {
  interviewPatterns,
  LEAD_MIN_COUNT,
  LEAD_MIN_SHARE,
  parsePatternView,
  PATTERN_MIN_INTERVIEWS,
  PATTERN_STRENGTH_HINTS,
  PATTERN_STRENGTH_LABELS,
  type PatternCount,
  type PatternGroup,
  type PatternStrength,
  type PatternView,
} from "@/lib/services/patterns";

const VIEW_LABELS: Record<PatternView, { label: string; title: string; group: string }> = {
  interviewer: { label: "By interviewer", title: "Group the questions by the interviewer's part in the process", group: "interviewer role" },
  round: { label: "By round", title: "Group the questions by the kind of round they were asked in", group: "round kind" },
};

const STRENGTH_TONES: Record<PatternStrength, "people" | "process" | "product" | undefined> = {
  single: undefined,
  one_company: "product",
  emerging: "process",
  pattern: "people",
};

const pct = (share: number) => `${Math.round(share * 100)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const questionHref = (text: string) => `/questions?q=${encodeURIComponent(text.slice(0, 80))}`;

function MixBars({ items, total, empty }: { items: readonly PatternCount[]; total: number; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {items.slice(0, 6).map((m) => (
        <li key={m.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-sm" title={`${m.count} of ${total} askings`}>
          <span className="truncate text-ink">{m.label}</span>
          <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <span className="block h-full rounded-full bg-accent" style={{ width: pct(m.share), ...(m.hex ? { backgroundColor: m.hex } : {}) }} />
          </span>
          <span className="text-xs text-muted tabular-nums">
            {m.count} · {pct(m.share)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function leadLine(g: PatternGroup): string | null {
  const parts = [
    g.leadType ? `${pct(g.leadType.share)} ${g.leadType.label.toLowerCase()}` : null,
    g.leadCategory ? `${pct(g.leadCategory.share)} about ${g.leadCategory.label}` : null,
  ].filter(Boolean);
  return parts.length ? `Mostly ${parts.join(", ")}.` : null;
}

function GroupCard({ g, view }: { g: PatternGroup; view: PatternView }) {
  const lead = leadLine(g);
  return (
    <Card
      title={g.label}
      icon={view === "interviewer" ? <UserRound /> : <Waypoints />}
      actions={
        <span title={PATTERN_STRENGTH_HINTS[g.strength]}>
          <Chip tone={STRENGTH_TONES[g.strength]}>{PATTERN_STRENGTH_LABELS[g.strength]}</Chip>
        </span>
      }
    >
      <p className="mb-3 text-sm text-muted">
        {plural(g.askings, "question asked", "questions asked")} ({plural(g.questions, "different one", "different ones")}) in {plural(g.interviews, "interview")} at{" "}
        {plural(g.companies, "company", "companies")}
        {g.people ? `, by ${plural(g.people, "person", "people")}` : ""}.
      </p>
      {lead ? <p className="mb-4 text-sm font-semibold text-ink">{lead}</p> : g.strength === "single" ? null : (
        <p className="mb-4 text-sm text-muted">No type or category leads yet.</p>
      )}
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <SectionLabel>Question types</SectionLabel>
          <MixBars items={g.types} total={g.askings} empty="None yet." />
        </div>
        <div>
          <SectionLabel>Categories</SectionLabel>
          <MixBars items={g.categories} total={g.askings} empty="None of these questions has a category yet." />
          {g.uncategorized && g.categories.length ? <p className="mt-1.5 text-xs text-muted">{g.uncategorized} with no category.</p> : null}
        </div>
      </div>
      <div className="mt-5">
        <SectionLabel>Asked most</SectionLabel>
        <ol className="space-y-1.5 text-sm">
          {g.top.map((q) => (
            <li key={q.id} className="flex flex-wrap items-baseline gap-2">
              <Link href={questionHref(q.text)} title="Open this question in the Question bank" className="font-semibold text-ink hover:text-accent-text hover:underline">
                {q.text}
              </Link>
              <Chip tone={CATEGORY_TONES[q.category]}>{CATEGORY_LABELS[q.category] ?? q.category}</Chip>
              <span className="text-xs text-muted">
                {q.times > 1 ? `${q.times} times` : "once"}
                {q.companies > 1 ? ` · ${q.companies} companies` : ""}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

export default async function PatternsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const view = parsePatternView(sp.view);
  const p = interviewPatterns(ctx.database.db, view);
  const set = p.groups.filter((g) => !g.unset);
  const unsetGroup = p.groups.find((g) => g.unset);
  const unsetCount = view === "interviewer" ? p.unsetInterviewer : p.unsetRound;

  return (
    <>
      <PageHeader title="Patterns across interviews">
        What each kind of interviewer and each kind of round asks, across every company and job. Read from the questions already in
        your vault; nothing is sent to the AI. Practice and job-description questions are left out: only questions asked in a real
        interview count.
      </PageHeader>

      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Group by">
        {(Object.keys(VIEW_LABELS) as PatternView[]).map((v) => (
          <Link
            key={v}
            href={v === "interviewer" ? "/patterns" : `/patterns?view=${v}`}
            title={VIEW_LABELS[v].title}
            aria-current={v === view ? "page" : undefined}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold [&_svg]:size-3.5 ${v === view ? "bg-accent text-on-accent" : "border border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
          >
            {v === "interviewer" ? <UserRound aria-hidden /> : <Waypoints aria-hidden />}
            {VIEW_LABELS[v].label}
          </Link>
        ))}
      </nav>

      {p.totals.askings === 0 ? (
        <div className="rounded-xl border border-dashed border-line-2 p-10 text-center">
          <p className="mb-4 text-sm text-muted">
            No interview questions yet. Import a transcript and review its questions; patterns start to show once a few interviews are in.
          </p>
          <ButtonLink title="Bring in a transcript or notes from an interview" href="/import" icon={<ScanSearch />}>
            Import an interview
          </ButtonLink>
        </div>
      ) : (
        <>
          <section className="mb-6 grid gap-3 md:grid-cols-4">
            <MetricCard label="Interviews read" icon={<MessageCircleQuestion />} value={p.totals.interviews} detail={plural(p.totals.questions, "question")} />
            <MetricCard label="Companies" icon={<Building2 />} value={p.totals.companies} />
            <MetricCard
              label="Asked at 2+ companies"
              icon={<Repeat />}
              value={p.repeats.length}
              detail={p.repeats.length ? "The strongest signal" : undefined}
              href={p.repeats.length ? "#repeats" : undefined}
              title={p.repeats.length ? "Jump to the questions more than one company asked" : undefined}
            />
            <MetricCard
              label={view === "interviewer" ? "Interviewer roles with a pattern" : "Round kinds with a pattern"}
              icon={<ChartNoAxesColumn />}
              value={`${p.strengths.pattern} of ${set.length}`}
            />
          </section>

          {p.strengths.pattern === 0 ? (
            <div className="mb-6">
              <Banner tone="info">
                Not enough interviews for a pattern yet. A group needs {PATTERN_MIN_INTERVIEWS} interviews at two or more companies before
                it is called one; until then, read each card as what those calls asked. A type or category is only called out as leading
                with at least {LEAD_MIN_COUNT} askings and {pct(LEAD_MIN_SHARE)} of the group.
              </Banner>
            </div>
          ) : null}

          {unsetCount ? (
            <div className="mb-6">
              <Banner tone="warn">
                {plural(unsetCount, "question asking has", "question askings have")} no {VIEW_LABELS[view].group}.{" "}
                {view === "interviewer" ? (
                  <>
                    Set each person&apos;s part in the process (Recruiter, Hiring manager...) on their{" "}
                    <Link href="/companies" className="font-semibold underline" title="Open Companies to set each person's role">
                      company page
                    </Link>
                    .
                  </>
                ) : (
                  <>
                    Pick each interview&apos;s round kind in the job&apos;s{" "}
                    <Link href="/jobs" className="font-semibold underline" title="Open Jobs to set each round's kind">
                      Rounds
                    </Link>
                    , or tag the questions with their interview in the Question bank.
                  </>
                )}
              </Banner>
            </div>
          ) : null}

          <div className="mb-10 grid gap-5 xl:grid-cols-2">
            {set.map((g) => (
              <GroupCard key={g.key} g={g} view={view} />
            ))}
            {unsetGroup ? <GroupCard g={unsetGroup} view={view} /> : null}
          </div>

          <section id="repeats" className="mb-10 scroll-mt-32">
            <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-ink">
              <Repeat className="size-5 text-accent-text" aria-hidden /> Asked at more than one company
            </h2>
            <p className="mb-3 text-sm text-muted">
              Questions that came up at two or more companies: the ones most likely to come up again, whoever is asking.
            </p>
            <SortableTable
              id="rep"
              columns={[
                { key: "question", label: "Question" },
                { key: "type", label: "Type" },
                { key: "companies", label: "Companies" },
                { key: "times", label: "Times asked" },
                { key: "roles", label: "Asked by" },
                { key: "rounds", label: "Rounds" },
              ]}
              empty={<p className="px-4 py-6 text-sm text-muted">No question has come up at two companies yet.</p>}
              rows={p.repeats.map((r) => ({
                key: r.id,
                cells: {
                  question: (
                    <Link href={questionHref(r.text)} title="Open this question in the Question bank" className="font-semibold text-ink hover:text-accent-text hover:underline">
                      {r.text}
                    </Link>
                  ),
                  type: <Chip tone={CATEGORY_TONES[r.category]}>{CATEGORY_LABELS[r.category] ?? r.category}</Chip>,
                  companies: r.companies.join(", "),
                  times: r.times,
                  roles: r.roles.join(", ") || "Not set",
                  rounds: r.rounds.join(", ") || "Not set",
                },
                sort: { question: r.text, type: r.category, companies: r.companies.length, times: r.times, roles: r.roles.join(", "), rounds: r.rounds.join(", ") },
              }))}
            />
          </section>
        </>
      )}
    </>
  );
}
