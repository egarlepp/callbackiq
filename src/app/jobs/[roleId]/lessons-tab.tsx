import Link from "next/link";
import { Check, CircleCheck, ClipboardList, Inbox, Lightbulb, ListChecks, Mic, RefreshCw, Target, TrendingDown, TrendingUp, Undo2, X } from "lucide-react";
import { startPracticeAction } from "@/app/practice/actions";
import { FoldCard } from "@/components/fold-card";
import { FollowedPercent } from "@/components/lessons-followed";
import { SubmitButton } from "@/components/submit-button";
import { Card, Chip, MetricCard, selectClass } from "@/components/ui";
import type { LessonCell } from "@/lib/jobs/job-lessons";
import type { JobLessons, LessonRow } from "@/lib/services/job-lessons";
import { addLessonFromDebriefAction, addLessonPrepAction, checkJobRoundsAction, keepPointForJobAction, matchDebriefPointAction, reopenPointAction } from "./lesson-actions";

/*
 * The job page's Lessons tab: what to focus on before the next round, how
 * each lesson went round by round (folded by default), and the debriefs'
 * "do better" points that are not lessons yet.
 */

const CELL: Record<LessonCell, { label: string; className: string }> = {
  kept: { label: "Kept", className: "text-people" },
  partial: { label: "Partly", className: "text-product" },
  missed: { label: "Missed", className: "text-danger" },
  none: { label: "Didn't come up", className: "text-muted" },
  unchecked: { label: "Not checked", className: "text-muted" },
  upcoming: { label: "Upcoming", className: "text-muted" },
  reminder: { label: "Reminder only", className: "text-muted" },
};

function CellMark({ cell, kept, applicable }: { cell: LessonCell; kept: number; applicable: number }) {
  const c = CELL[cell];
  if (cell === "kept") return <Check className={`mx-auto size-4 ${c.className}`} aria-label={c.label} />;
  if (cell === "missed") return <X className={`mx-auto size-4 ${c.className}`} aria-label={c.label} />;
  if (cell === "partial") return <span className={`font-bold ${c.className}`}>{`${kept}/${applicable}`}</span>;
  return <span className={`text-xs ${c.className}`}>{cell === "none" ? "–" : cell === "upcoming" || cell === "reminder" ? "" : "·"}</span>;
}

function cellTitle(row: LessonRow, round: string, c: LessonRow["cells"][number]): string {
  const head = `${row.title}, ${round}: ${CELL[c.cell].label}${c.cell === "partial" ? ` (kept ${c.kept} of ${c.applicable})` : ""}.`;
  const finding = c.finding ? ` ${c.finding.quote ? `"${c.finding.quote}" ` : ""}${c.finding.note}` : "";
  return `${head}${finding || (c.summary ? ` ${c.summary}` : "")}`.trim();
}

function DrillForm({ lessonId, title, questionIds, roleId, label }: { lessonId: string; title: string; questionIds: readonly string[]; roleId: string; label?: string }) {
  return (
    <form action={startPracticeAction}>
      {questionIds.length ? questionIds.map((id) => <input key={id} type="hidden" name="questions" value={id} />) : <input type="hidden" name="role" value={roleId} />}
      <input type="hidden" name="lesson" value={lessonId} />
      <SubmitButton
        title={`Practice ${questionIds.length ? "the questions picked for the next round" : "this job's questions"} with this lesson in mind: ${title}`}
        variant="secondary"
        icon={<Mic />}
        pending="Starting…"
      >
        {label ?? "Drill"}
      </SubmitButton>
    </form>
  );
}

export function LessonsTab({
  roleId,
  view,
  hasKey,
  lastRun,
  drillQuestionIds,
}: {
  roleId: string;
  view: JobLessons;
  hasKey: boolean;
  /** When Check all rounds last ran, for its hover text. */
  lastRun: string;
  /** The questions picked for the round you are on now; empty to drill the job's questions. */
  drillQuestionIds: readonly string[];
}) {
  const { metrics, rounds, lessons, next, focus } = view;
  const toCheck = rounds.filter((r) => r.needsCheck).length;
  const doneRounds = rounds.filter((r) => r.done);
  const checkedNames = new Set(rounds.filter((r) => r.checked || r.stale).map((r) => r.name));

  if (!lessons.length) {
    return (
      <Card id="lessons" title="Lessons learned" icon={<Lightbulb />} className="scroll-mt-32">
        <p className="text-sm text-muted">
          No lessons yet.{" "}
          <Link href="/lessons" className="font-semibold text-accent-text underline">
            Add the lessons you want to keep
          </Link>
        </p>
      </Card>
    );
  }

  const checkButton = (
    <form action={checkJobRoundsAction.bind(null, roleId)}>
      <SubmitButton
        lastRun={lastRun}
        variant={toCheck ? "primary" : "ghost"}
        disabled={!hasKey || toCheck === 0}
        title={
          !hasKey
            ? "Connect an AI service in Settings first"
            : toCheck
              ? `Checks the ${toCheck} ${toCheck === 1 ? "round" : "rounds"} with a labeled transcript and no current check against your scored lessons. Rounds already checked are skipped (sends your answers, what was said just before each, and those lessons; uses your AI service)`
              : "Every done round with a labeled transcript is already checked. A round is checked again only when its transcript or your lessons change."
        }
        icon={<RefreshCw />}
        pending="Starting…"
      >
        {toCheck ? `Check ${toCheck} ${toCheck === 1 ? "round" : "rounds"}` : "All rounds checked"}
      </SubmitButton>
    </form>
  );

  const missedRounds = new Set(lessons.flatMap((l) => l.cells.filter((c) => c.cell === "missed" || c.cell === "partial").map((c) => c.stepId))).size;
  const missedLessons = lessons.filter((l) => l.cells.some((c) => c.cell === "missed" || c.cell === "partial")).length;
  const summary = `${lessons.length} ${lessons.length === 1 ? "lesson" : "lessons"}${metrics.followed !== null ? ` · ${metrics.followed}% followed` : ""}${missedLessons ? ` · ${missedLessons} missed in ${missedRounds} ${missedRounds === 1 ? "round" : "rounds"}` : ""}${toCheck ? ` · ${toCheck} to check` : ""}`;

  return (
    <div id="lessons" className="scroll-mt-32 space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          icon={<CircleCheck />}
          label="Lessons followed"
          value={metrics.followed === null ? "–" : `${metrics.followed}%`}
          detail={metrics.checkedRounds ? `${metrics.checkedRounds} of ${doneRounds.length} done ${doneRounds.length === 1 ? "round" : "rounds"} checked` : "No round checked yet"}
        />
        <MetricCard
          icon={metrics.trend && metrics.trend.to < metrics.trend.from ? <TrendingDown /> : <TrendingUp />}
          label="Trend"
          value={metrics.trend ? `${metrics.trend.from}% → ${metrics.trend.to}%` : "–"}
          detail={metrics.trend ? `${metrics.trend.fromName} to ${metrics.trend.toName}` : "Needs two checked rounds"}
          tone={metrics.trend && metrics.trend.to < metrics.trend.from ? "danger" : undefined}
        />
        <MetricCard
          icon={<Target />}
          label="Missed most"
          value={metrics.missedMost ? `${metrics.missedMost.rounds} ${metrics.missedMost.rounds === 1 ? "round" : "rounds"}` : "–"}
          detail={metrics.missedMost?.title ?? "Nothing missed yet"}
        />
        <MetricCard
          icon={<Inbox />}
          label="From your debriefs"
          value={String(view.inbox.length)}
          detail={view.inbox.length ? "points not yet a lesson" : "Nothing waiting"}
          href={view.inbox.length ? "#lessons-inbox" : undefined}
          title="Do-better points from this job's debriefs that are not a lesson yet"
        />
      </div>

      <Card id="lessons-focus" title={next ? `Focus for ${next.name}` : "Focus for the next round"} icon={<Target />} className="scroll-mt-32">
        {!view.scoredCount ? (
          <p className="text-sm text-muted">
            None of your lessons is scored yet. In{" "}
            <Link href="/lessons" className="font-semibold text-accent-text underline">
              Lessons learned
            </Link>
            , draft the checks and turn scoring on; then each round can be checked and the lessons you miss show up here.
          </p>
        ) : !next ? (
          <p className="text-sm text-muted">There is no round ahead on this job. Add the next round on the Overview tab to get lessons to focus on.</p>
        ) : !metrics.checkedRounds && !focus.length ? (
          <div className="space-y-2 text-sm text-muted">
            <p>No round of this job is checked against your lessons yet. Check the rounds you have done and the lessons you missed show up here.</p>
            {checkButton}
          </div>
        ) : !focus.length ? (
          <p className="text-sm text-muted">You kept every lesson that came up in the rounds checked so far. Keep doing what you did.</p>
        ) : (
          <ol className="divide-y divide-line">
            {focus.map((f, i) => (
              <li key={f.lessonId} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-process text-xs font-bold text-white dark:text-navy">{i + 1}</span>
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p className="font-bold text-ink">{f.title}</p>
                  <p className="flex flex-wrap gap-1.5">
                    {f.missedIn.length ? <Chip tone="danger">{`Missed in ${f.missedIn.join(", ")}`}</Chip> : null}
                    {f.fromDebrief ? <Chip tone="process">Learned in this job</Chip> : null}
                  </p>
                  {f.evidence?.finding ? (
                    <p className="text-muted">
                      {f.evidence.finding.quote ? <span className="italic">&ldquo;{f.evidence.finding.quote}&rdquo;</span> : null}{f.evidence.finding.quote ? " " : null}
                      {f.evidence.finding.note}
                    </p>
                  ) : f.text ? (
                    <p className="text-muted">{f.text}</p>
                  ) : null}
                  {f.keptWhen ? <p className="text-xs text-muted">Kept when: {f.keptWhen}</p> : null}
                  {next.kind ? (
                    <p className="text-xs text-muted">
                      <span className="font-semibold text-text">Why it matters for {next.kind.label.toLowerCase()}: </span>
                      {next.kind.tests}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <DrillForm lessonId={f.lessonId} title={f.title} questionIds={drillQuestionIds} roleId={roleId} />
                  {next.interviewId ? (
                    <form action={addLessonPrepAction.bind(null, roleId, next.interviewId, f.lessonId)}>
                      <SubmitButton title={`Add "Lesson: ${f.title}" to the prep for ${next.name}, the day before`} variant="ghost" icon={<ClipboardList />} pending="Adding…">
                        Add to prep
                      </SubmitButton>
                    </form>
                  ) : (
                    <button type="button" disabled title={`Book ${next.name} first; prep steps belong to a booked interview`} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-muted opacity-60">
                      <ClipboardList className="size-4" aria-hidden />
                      Add to prep
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <FoldCard id="lessons-rounds" storageKey="job-lessons:table" title="Lessons by round" icon={<ListChecks />} summary={summary} defaultOpen={false} actions={checkButton} padded={false} className="scroll-mt-32">
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-thead text-left text-[13px] text-white">
                <th className="py-2 pr-3 pl-4 font-semibold">Lesson</th>
                {rounds.map((r) => (
                  <th key={r.stepId} className="px-2 py-2 text-center font-semibold">
                    {r.interviewId && r.done ? (
                      <Link href={`/jobs/${roleId}/interview/${r.interviewId}?tab=after#lessons`} title={`Open the lessons breakdown for ${r.name}${r.stale ? " (its check is out of date)" : ""}`} className="hover:underline">
                        {r.name}
                      </Link>
                    ) : (
                      <span title={r.done ? `${r.name} has no interview with a transcript` : `${r.name} is still ahead`}>{r.name}</span>
                    )}
                    <span className="block text-xs font-normal text-on-brand-muted">
                      {r.done ? (r.percent !== null && checkedNames.has(r.name) ? `${r.percent}%${r.stale ? " · out of date" : ""}` : r.needsCheck ? "to check" : "not checked") : "upcoming"}
                    </span>
                  </th>
                ))}
                <th className="px-3 py-2 text-center font-semibold">This job</th>
                <th className="py-2 pr-4 pl-2">
                  <span className="sr-only">Drill</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lessons.map((l) => (
                <tr key={l.id} className="border-t border-line align-middle">
                  <td className="py-2 pr-3 pl-4">
                    <span className="font-semibold text-ink">{l.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      {l.source ? <span>{l.source}</span> : <span>Added by hand</span>}
                      {l.learnedHere ? <Chip tone="process">Learned here</Chip> : null}
                      {l.reminder ? <span>· reminder, not scored</span> : !l.scored ? <span>· scoring off</span> : null}
                    </span>
                  </td>
                  {rounds.map((r, i) => {
                    const c = l.cells[i];
                    return c ? (
                      <td key={r.stepId} className="px-2 py-2 text-center" title={cellTitle(l, r.name, c)}>
                        <CellMark cell={c.cell} kept={c.kept} applicable={c.applicable} />
                      </td>
                    ) : (
                      <td key={r.stepId} />
                    );
                  })}
                  <td className="px-3 py-2 text-center">
                    {l.reminder || !l.scored ? <span className="text-xs text-muted">Not scored</span> : <FollowedPercent percent={l.percent} className="text-xs font-bold" />}
                  </td>
                  <td className="py-2 pr-4 pl-2 text-right">{l.reminder || !l.scored ? null : <DrillForm lessonId={l.id} title={l.title} questionIds={drillQuestionIds} roleId={roleId} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-4 pt-2 pb-3 text-xs text-muted">
          A round is checked once its transcript is labeled; Check skips rounds whose check is still current.{" "}
          <Link href="/lessons" className="font-semibold text-accent-text underline">
            Edit lessons and checks
          </Link>
        </p>
      </FoldCard>

      <Card id="lessons-inbox" title="From your debriefs, not yet lessons" icon={<Inbox />} className="scroll-mt-32">
        {view.inbox.length ? (
          <ul className="divide-y divide-line">
            {view.inbox.map((p) => (
              <li key={`${p.roundId}:${p.key}`} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="text-ink">{p.text}</p>
                  <p className="text-xs text-muted">{p.roundName} debrief, do better</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <form action={addLessonFromDebriefAction.bind(null, roleId, p.roundId, p.key)}>
                    <SubmitButton title="Add this point to your lessons learned, noting it came from this debrief" variant="secondary" icon={<Lightbulb />} pending="Adding…">
                      Add as a lesson
                    </SubmitButton>
                  </form>
                  <form action={matchDebriefPointAction.bind(null, roleId, p.roundId, p.key)} className="flex items-center gap-1.5">
                    <select name="lesson" aria-label="The lesson this point is the same as" className={`${selectClass} max-w-48 text-sm`} defaultValue="">
                      <option value="" disabled>
                        Same as…
                      </option>
                      {lessons.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title}
                        </option>
                      ))}
                    </select>
                    <SubmitButton title="Mark this point as covered by the lesson picked" variant="ghost" icon={<Check />} pending="Saving…">
                      Same
                    </SubmitButton>
                  </form>
                  <form action={keepPointForJobAction.bind(null, roleId, p.roundId, p.key)}>
                    <SubmitButton title="Keep this point for this job only; it will not become a lesson" variant="ghost" icon={<Target />} pending="Saving…">
                      Just this job
                    </SubmitButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{doneRounds.length ? "Every do-better point from this job's debriefs is already a lesson or decided." : "Once you write a debrief after a round, its do-better points show up here."}</p>
        )}
        {view.jobOnly.length ? (
          <details className="mt-3 border-t border-line pt-2 text-sm">
            <summary className="cursor-pointer text-xs font-semibold text-muted">{`Kept for this job only (${view.jobOnly.length})`}</summary>
            <ul className="mt-1.5 space-y-1">
              {view.jobOnly.map((p) => (
                <li key={`${p.roundId}:${p.key}`} className="flex items-center justify-between gap-3">
                  <span className="text-text">
                    {p.text} <span className="text-xs text-muted">({p.roundName})</span>
                  </span>
                  <form action={reopenPointAction.bind(null, roleId, p.roundId, p.key)}>
                    <SubmitButton title="Put this point back in the list above" variant="ghost" icon={<Undo2 />} pending="Saving…">
                      Reopen
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>
    </div>
  );
}
