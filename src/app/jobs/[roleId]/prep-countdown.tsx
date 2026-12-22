import { ArrowRight, CheckCircle2, ChevronDown, Circle, ListChecks, ListPlus, Trash2 } from "lucide-react";
import Link from "next/link";
import { addPrepStepAction, deletePrepStepAction, togglePrepAction } from "../prep-actions";
import { SubmitButton } from "@/components/submit-button";
import { inputClass, selectClass } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { offsetLabel, type PrepStepView } from "@/lib/jobs/prep";
import { jobFitHref } from "@/lib/links";

const OFFSET_CHOICES = [14, 10, 7, 5, 4, 3, 2, 1, 0, -1, -2];

function stepHref(step: PrepStepView, roleId: string, companyId: string | null, roundId: string): string | null {
  switch (step.link) {
    case "targeting":
      return jobFitHref(roleId);
    case "practice":
      return jobFitHref(roleId, { hash: "practice" });
    case "research":
      return companyId ? `/companies/${companyId}#research` : "/companies";
    case "mock":
      return `/mock?role=${roleId}`;
    case "stories":
      return "/stories";
    case "cv":
      return `/jobs/${roleId}?docs=1#files`;
    case "debrief":
      return `#debrief-${roundId}`;
    case "sheet":
      return `/jobs/${roleId}/sheet/${roundId}`;
    default:
      return null;
  }
}

function StepRow({ s, roleId, companyId, roundId }: { s: PrepStepView; roleId: string; companyId: string | null; roundId: string }) {
  const href = stepHref(s, roleId, companyId, roundId);
  return (
    <li className={`flex items-start gap-2 px-4 py-2.5 text-sm ${s.done ? "text-muted" : ""}`}>
      <form action={togglePrepAction.bind(null, roleId, roundId, s.id, !s.done)}>
        <button
          title={s.autoDone ? `Done in the app: ${s.title}` : s.done ? `Mark "${s.title}" as not done` : `Mark "${s.title}" as done`}
          type="submit"
          disabled={s.autoDone}
          aria-label={s.done ? `Mark "${s.title}" not done` : `Mark "${s.title}" done`}
          className="grid size-8 place-items-center rounded-full hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent"
        >
          {s.done ? <CheckCircle2 className="size-5 text-people" aria-hidden /> : <Circle className="size-5 text-muted" aria-hidden />}
        </button>
      </form>
      <div className="min-w-0 flex-1">
        <span className={`font-semibold ${s.done ? "line-through decoration-1" : "text-ink"}`}>{s.title}</span>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          {s.autoDone ? <span className="rounded-full bg-people-soft px-2 py-0.5 text-[11px] font-bold text-people">Done in the app</span> : null}
          <span
            className={s.overdue ? "font-bold text-product" : s.dueNow ? "font-bold text-accent-text" : "text-muted"}
            title={
              s.overdue
                ? `Due ${formatDate(s.dueDate, true)}. Overdue because the interview is less than 24 hours away`
                : s.dueNow
                  ? `Due ${formatDate(s.dueDate, true)}. Not overdue yet: that only starts 24 hours before the interview`
                  : `Due ${formatDate(s.dueDate, true)}`
            }
          >
            {s.overdue ? "Overdue · " : s.dueNow ? "Do now · " : ""}
            {offsetLabel(s.offsetDays)}
          </span>
          {href && !s.done ? (
            <Link href={href} className="inline-flex items-center gap-1 font-bold text-accent-text" aria-label={`Go: ${s.title}`}>
              Go
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : null}
        </div>
      </div>
      {s.custom ? (
        <form action={deletePrepStepAction.bind(null, roleId, roundId, s.id)}>
          <button title={`Delete the step "${s.title}"`} type="submit" className="grid size-7 place-items-center rounded text-muted hover:text-danger" aria-label={`Delete "${s.title}"`}>
            <Trash2 className="size-4" aria-hidden />
          </button>
        </form>
      ) : null}
    </li>
  );
}

/**
 * The prep checklist for one booked round, inside its panel under Prep by
 * round: open steps first, completed ones folded below, and a way to add your
 * own step. Every step's due date counts back from the interview.
 */
export function PrepChecklist({
  roleId,
  companyId,
  interviewId,
  steps,
}: {
  roleId: string;
  companyId: string | null;
  interviewId: string;
  steps: PrepStepView[];
}) {
  const open = steps.filter((s) => !s.done);
  const completed = steps.filter((s) => s.done);
  const pct = steps.length ? Math.round((completed.length / steps.length) * 100) : 0;
  return (
    <section id={`prep-${interviewId}`} aria-label="Prep steps" className="scroll-mt-32 overflow-hidden rounded-lg border border-line">
      <div className="sub-bar flex items-center gap-3 border-b border-line bg-surface-2 px-4 py-2">
        <ListChecks className="size-4 text-accent-text" aria-hidden />
        <span className="text-xs font-bold tracking-wider text-ink uppercase">Prep steps</span>
        <span className="text-xs text-muted">
          {completed.length} of {steps.length} done
        </span>
        <span className="ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-line-2" aria-hidden>
          <span className="block h-full rounded-full bg-people" style={{ width: `${pct}%` }} />
        </span>
      </div>
      {open.length ? (
        <ol className="divide-y divide-line" aria-label="Open prep steps">
          {open.map((s) => (
            <StepRow key={s.id} s={s} roleId={roleId} companyId={companyId} roundId={interviewId} />
          ))}
        </ol>
      ) : (
        <p className="flex items-center gap-2 px-4 py-3 text-sm font-semibold text-people">
          <CheckCircle2 className="size-4" aria-hidden />
          Every step for this round is done.
        </p>
      )}
      {completed.length ? (
        <details className="group border-t border-line">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 bg-surface-2 px-4 py-2 text-sm font-bold text-muted">
            <ChevronDown className="size-4 -rotate-90 transition-transform group-open:rotate-0" aria-hidden />
            Completed ({completed.length})
          </summary>
          <ol className="divide-y divide-line border-t border-line" aria-label="Completed prep steps">
            {completed.map((s) => (
              <StepRow key={s.id} s={s} roleId={roleId} companyId={companyId} roundId={interviewId} />
            ))}
          </ol>
        </details>
      ) : null}
      <details className="border-t border-line px-4 py-3">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
          <ListPlus className="size-4" aria-hidden />
          Add your own step
        </summary>
        <form action={addPrepStepAction.bind(null, roleId, interviewId)} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="w-full text-sm">
            <span className="font-bold text-ink">Step</span>
            <input name="title" required maxLength={200} className={`${inputClass} mt-1.5`} placeholder="Print the org chart" />
          </label>
          <label className="text-sm">
            <span className="font-bold text-ink">Due</span>
            <select name="offsetDays" defaultValue="2" className={`${selectClass} mt-1.5 block`}>
              {OFFSET_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {offsetLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton title="Add this step to this round's prep" icon={<ListPlus />} variant="secondary" pending="Adding…">
            Add step
          </SubmitButton>
        </form>
      </details>
    </section>
  );
}
