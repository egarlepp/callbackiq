import { Pause, Play } from "lucide-react";
import { toggleHoldAction } from "@/app/jobs/pause-actions";
import { missedNote, pausedLabel, pausedSince } from "@/lib/jobs/paused-label";
import type { JobHold } from "@/lib/services/paused-rounds";

/**
 * Active or paused, as one button whose icon and color show what it is now:
 * play while active, pause while on hold. Clicking switches it; the hover text
 * says both.
 */
function HoldToggle({ roleId, stepId, paused, label, title, compact }: { roleId: string; stepId: string | null; paused: boolean; label: string; title: string; compact: boolean }) {
  const Icon = paused ? Pause : Play;
  return (
    <form action={toggleHoldAction.bind(null, roleId, stepId, !paused)} className="inline-flex">
      <button
        type="submit"
        title={title}
        aria-label={compact ? title : undefined}
        className={`inline-flex items-center justify-center gap-1.5 rounded-full border text-xs font-bold hover:brightness-95 ${compact ? "size-7" : "min-h-7 px-3"} ${
          paused ? "border-product bg-product-soft text-product" : "border-people bg-people-soft text-people"
        }`}
      >
        <Icon className="size-3.5 fill-current" strokeWidth={paused ? 1 : 2} aria-hidden />
        {compact ? null : label}
      </button>
    </form>
  );
}

/**
 * The toggle for a job. With only a round on hold it shows paused and resumes
 * that round, so one click always gets the job moving again.
 */
export function JobPauseToggle({ roleId, job, hold, today, compact = false }: { roleId: string; job: string; hold: JobHold | null | undefined; today: string; /** The icon alone, for tables. */ compact?: boolean }) {
  const what = hold?.round ? hold.round.name : job;
  const title = hold
    ? `${what} ${pausedSince(hold.since, today)}. Click to resume it.${missedNote(hold.interviewDate, today)}`
    : `${job} is active. Click to pause the whole job.`;
  return <HoldToggle roleId={roleId} stepId={hold?.round?.stepId ?? null} paused={Boolean(hold)} label={hold ? pausedLabel(hold.since, today) : "Active"} title={title} compact={compact} />;
}

/** The toggle for one round, beside its name. */
export function RoundPauseToggle({ roleId, step, today }: { roleId: string; step: { id: string; name: string; paused: boolean; pausedAt: Date | null; date: string | null }; today: string }) {
  const title = step.paused
    ? `${step.name} ${pausedSince(step.pausedAt, today)}. Click to resume it.${missedNote(step.date, today)}`
    : `${step.name} is active. Click to pause this round.`;
  return <HoldToggle roleId={roleId} stepId={step.id} paused={step.paused} label={step.paused ? pausedLabel(step.pausedAt, today) : "Active"} title={title} compact={false} />;
}
