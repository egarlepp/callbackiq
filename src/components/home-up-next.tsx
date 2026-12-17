import { CalendarPlus, CalendarX, CalendarCheck, ListOrdered, Mic, Play, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { startPracticeAction } from "@/app/practice/actions";
import { CATEGORY_LABELS, METHODOLOGY_LABELS } from "@/components/ui";
import { formatDate, formatTime, relativeDay } from "@/lib/jobs/calendar";
import { interviewHref, stepHref } from "@/lib/links";
import type { FocusJob, FocusQuestion, HomeFocus, NextRound } from "@/lib/services/home-focus";

/*
 * Home's "Up next in practice": pick a job, see its next round, and practice
 * the questions most likely to come up in it, one at a time or as a drill.
 */

const DOTS = ["bg-navy-2", "bg-navy-2/85", "bg-navy-2/70"];

const jobLabel = (j: FocusJob) => j.company ?? j.title;

/** Home with another job picked, keeping the calendar's month. */
function jobUrl(roleId: string, month: string | undefined): string {
  const params = new URLSearchParams({ job: roleId });
  if (month) params.set("month", month);
  return `/?${params.toString()}#up-next`;
}

function JobChips({ jobs, picked, month }: { jobs: FocusJob[]; picked: string; month: string | undefined }) {
  if (jobs.length < 2) return null;
  return (
    <nav aria-label="Practice for a job" className="flex flex-wrap gap-2 border-b border-line px-5.5 py-3">
      {jobs.map((j) => {
        const on = j.roleId === picked;
        return (
          <Link
            key={j.roleId}
            href={jobUrl(j.roleId, month)}
            title={`Show what to practice for ${jobLabel(j)}, ${j.title}`}
            aria-current={on ? "true" : undefined}
            scroll={false}
            className={`inline-flex min-h-9 items-center rounded-full border px-3.5 text-sm font-semibold ${
              on ? "border-accent bg-accent text-on-accent" : "border-line-2 bg-surface text-ink hover:bg-surface-2"
            }`}
          >
            {jobLabel(j)}
          </Link>
        );
      })}
    </nav>
  );
}

function RoundPanel({ job, round, today }: { job: FocusJob; round: NextRound; today: string }) {
  let icon: ReactNode;
  let title: string;
  let detail: string;
  let action: { href: string; label: string; title: string };
  if (round.state === "booked") {
    icon = <CalendarCheck className="size-5 text-people" aria-hidden />;
    title = `Round ${round.number}: ${round.name}`;
    const when = [relativeDay(today, round.date), formatDate(round.date), formatTime(round.time)].filter(Boolean).join(", ");
    detail = round.people.length ? `${when} · with ${round.people.join(", ")}` : when;
    action = { href: interviewHref(job.roleId, round.roundId), label: "Open the round", title: `Open round ${round.number} with ${jobLabel(job)}` };
  } else if (round.state === "unbooked") {
    icon = <CalendarPlus className="size-5 text-product" aria-hidden />;
    title = `Round ${round.number}: ${round.name}, not booked yet`;
    detail = [round.format, round.minutes ? `${round.minutes} min` : null, round.who.length ? `with ${round.who.join(", ")}` : null].filter(Boolean).join(" · ") || "No details yet";
    action = { href: stepHref(job.roleId, round.stepId), label: "Add the date", title: `Add the date for round ${round.number} with ${jobLabel(job)}` };
  } else {
    icon = <CalendarX className="size-5 text-muted" aria-hidden />;
    title = `Round ${round.number} not set`;
    detail = "Until it is, these are your weakest answers for this job.";
    action = { href: `/jobs/interview?job=${encodeURIComponent(job.roleId)}`, label: "Add an interview", title: `Add the next interview for ${jobLabel(job)}` };
  }
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface-2 px-5.5 py-3.5">
      {icon}
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold tracking-wide text-muted uppercase">Next round · {jobLabel(job)}</div>
        <div className="font-bold text-ink">{title}</div>
        <div className="text-[13px]">{detail}</div>
      </div>
      <Link href={action.href} title={action.title} className="shrink-0 text-sm font-bold text-accent-text underline">
        {action.label}
      </Link>
    </div>
  );
}

function QuestionRow({ q, i }: { q: FocusQuestion; i: number }) {
  const meta = [
    CATEGORY_LABELS[q.category],
    q.factCount ? `${q.factCount} verified ${q.factCount === 1 ? "fact" : "facts"} linked` : "No verified facts linked",
    q.lastScore !== null ? `last score ${q.lastScore}` : "never practiced",
  ];
  return (
    <li className="flex items-center gap-4 px-5.5 py-4">
      <span className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-extrabold text-white dark:border dark:border-navy-trace ${DOTS[i] ?? DOTS[0]}`}>
        {i + 1}
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-ink">{q.text}</div>
        <div className="mt-0.5 text-[13px] font-semibold text-accent-text">{q.why}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[13px]">
          {meta.map((m, n) => (
            <span key={m}>
              {n ? "· " : ""}
              {n === 1 && q.factCount ? <ShieldCheck className="mr-0.5 inline size-3.5 text-people" aria-hidden /> : null}
              {m}
            </span>
          ))}
        </div>
      </div>
      <form action={startPracticeAction}>
        <input type="hidden" name="question" value={q.id} />
        <button
          type="submit"
          title="Practice this question out loud now"
          aria-label={`Practice “${q.text}” out loud`}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent hover:brightness-110"
        >
          <Mic className="size-5" aria-hidden />
        </button>
      </form>
    </li>
  );
}

export function HomeUpNext({ focus, fallback, today, month }: { focus: HomeFocus; fallback: FocusQuestion[]; today: string; month: string | undefined }) {
  const questions = focus.job ? focus.questions : fallback;
  return (
    <section id="up-next" className="card scroll-mt-4 overflow-hidden rounded-xl border border-line bg-surface">
      <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5.5 py-4.5">
        <h2 className="flex items-center gap-2 text-[19px] font-bold">
          <ListOrdered className="size-5 shrink-0 text-accent-text" aria-hidden />
          Up next in practice
        </h2>
        <span className="text-[13px]">
          {METHODOLOGY_LABELS.classic} · {METHODOLOGY_LABELS.demo}
        </span>
      </div>
      {focus.job ? <JobChips jobs={focus.jobs} picked={focus.job.roleId} month={month} /> : null}
      {focus.job && focus.round ? <RoundPanel job={focus.job} round={focus.round} today={today} /> : null}
      {questions.length ? (
        <>
          <ol>
            {questions.map((q, i) => (
              <QuestionRow key={q.id} q={q} i={i} />
            ))}
          </ol>
          <form action={startPracticeAction} className="border-t border-line px-5.5 py-3.5">
            {questions.map((q) => (
              <input key={q.id} type="hidden" name="questions" value={q.id} />
            ))}
            <button
              type="submit"
              title={`Practice these ${questions.length} questions out loud, one after another`}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-bold text-on-accent hover:brightness-110"
            >
              <Play className="size-4" aria-hidden />
              {questions.length === 1 ? "Start a 1-question drill" : `Start a ${questions.length}-question drill`}
            </button>
          </form>
        </>
      ) : (
        <p className="px-5.5 py-6 text-sm">
          No questions yet.{" "}
          <Link href="/import" className="font-bold text-accent-text underline">
            Import a transcript
          </Link>{" "}
          to fill your bank.
        </p>
      )}
    </section>
  );
}
