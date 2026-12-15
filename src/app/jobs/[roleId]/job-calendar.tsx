import { Activity, CalendarHeart, CalendarPlus, ChevronLeft, ChevronRight, Flag, History, Mic, Trash2, Trophy, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { addMeetingAction, deleteJobEventAction } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Card, Field, inputClass } from "@/components/ui";
import { ExpandableItem } from "@/components/expandable-item";
import { formatDate, formatTime, monthGrid, monthLabel, monthParam, shiftMonth, type MonthRef } from "@/lib/jobs/calendar";
import type { TimelineEntry, TimelineKind } from "@/lib/services/jobs";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

/** One icon and color per kind of entry, used on the days, in the legend and in the list. */
const KIND_STYLE: Record<TimelineKind, { icon: LucideIcon; text: string; label: string }> = {
  interview: { icon: Mic, text: "text-accent", label: "Interview" },
  meeting: { icon: Users, text: "text-process", label: "Meeting" },
  stage: { icon: Flag, text: "text-product", label: "Stage change" },
  outcome: { icon: Trophy, text: "text-people", label: "Outcome" },
  activity: { icon: Activity, text: "text-muted", label: "Activity" },
};

function KindIcon({ kind, className }: { kind: TimelineKind; className: string }) {
  const { icon: Icon, text } = KIND_STYLE[kind];
  return <Icon className={`${className} shrink-0 ${text}`} strokeWidth={2.5} aria-hidden />;
}

/** The month list shows this many entries, newest first; the rest are on the Full audit page. */
const LIST_LIMIT = 8;

/**
 * This job's own month calendar and the short view of its audit trail:
 * interviews, other meetings, the days the stage or outcome changed, and what
 * was done on the job (activity). Server-rendered; the arrows change ?cal= so it
 * works without client code.
 */
export function JobCalendar({
  roleId,
  month,
  today,
  entries,
}: {
  roleId: string;
  month: MonthRef;
  today: string;
  /** Everything dated in the visible grid. */
  entries: readonly TimelineEntry[];
}) {
  const weeks = monthGrid(month);
  const byDate = new Map<string, TimelineEntry[]>();
  for (const e of entries) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const inMonth = entries.filter((e) => e.date.slice(0, 7) === monthParam(month)).reverse();
  const shown = inMonth.slice(0, LIST_LIMIT);
  const hidden = inMonth.length - shown.length;
  const base = `/jobs/${roleId}`;
  const nav = "grid size-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-ink";

  return (
    <Card
      id="job-calendar"
      title="Job calendar"
      icon={<CalendarHeart />}
      className="scroll-mt-4"
      actions={
        <div className="flex items-center gap-1">
          <Link href={`${base}?cal=${monthParam(shiftMonth(month, -1))}#job-calendar`} className={nav} aria-label="Previous month" scroll={false}>
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
          <Link href={`${base}?cal=${monthParam(shiftMonth(month, 1))}#job-calendar`} className={nav} aria-label="Next month" scroll={false}>
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
      }
    >
      <div className="mb-2 flex items-center justify-between text-sm font-bold text-ink">
        {monthLabel(month)}
        {monthParam(month) !== today.slice(0, 7) ? (
          <Link href={`${base}#job-calendar`} className="text-xs text-accent-text underline" scroll={false}>
            This month
          </Link>
        ) : null}
      </div>
      <table className="w-full table-fixed text-center text-[13px]">
        <thead>
          <tr className="text-xs text-muted">
            {WEEKDAYS.map((d, i) => (
              <th key={i} className="pb-1 font-bold">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]?.date}>
              {week.map((day) => {
                const items = byDate.get(day.date) ?? [];
                const isToday = day.date === today;
                return (
                  <td key={day.date} className="py-0.5">
                    <div
                      title={items.map((e) => `${KIND_STYLE[e.kind].label}: ${e.title}`).join("\n") || undefined}
                      className={`mx-auto flex h-9 w-9 flex-col items-center justify-center rounded-md ${day.inMonth ? "text-ink" : "text-muted/60"} ${
                        isToday ? "ring-2 ring-accent" : ""
                      } ${items.length ? "bg-surface-2 font-bold" : ""}`}
                    >
                      {day.day}
                      {items.length ? (
                        <span className="mt-0.5 flex gap-px" aria-hidden>
                          {[...new Set(items.map((e) => e.kind))].map((k) => (
                            <KindIcon key={k} kind={k} className="size-2.5" />
                          ))}
                        </span>
                      ) : null}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted" aria-label="Legend">
        {(Object.keys(KIND_STYLE) as TimelineKind[]).map((k) => (
          <li key={k} className="inline-flex items-center gap-1">
            <KindIcon kind={k} className="size-3.5" />
            {KIND_STYLE[k].label}
          </li>
        ))}
      </ul>

      <ol className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
        {shown.length ? (
          shown.map((e) => (
            <li key={`${e.kind}-${e.id}`} className="flex items-start gap-2">
              <KindIcon kind={e.kind} className="mt-0.5 size-4" />
              <div className="min-w-0 flex-1">
                <ExpandableItem title={e.title}>
                  <div className="text-xs text-muted">
                    {KIND_STYLE[e.kind].label} · {formatDate(e.date)}
                    {e.time ? ` at ${formatTime(e.time)}` : ""}
                    {e.detail ? ` · ${e.detail}` : ""}
                  </div>
                </ExpandableItem>
              </div>
              {e.kind === "interview" ? (
                <a href={`#round-${e.id}`} className="text-xs font-bold text-accent-text">
                  Open
                </a>
              ) : e.kind === "meeting" ? (
                <form action={deleteJobEventAction.bind(null, roleId, e.id)}>
                  <button title={`Remove ${e.title} from this job's calendar`} type="submit" aria-label={`Remove ${e.title}`} className="grid size-7 place-items-center rounded text-muted hover:text-danger">
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </form>
              ) : null}
            </li>
          ))
        ) : (
          <li className="text-muted">Nothing this month.</li>
        )}
      </ol>
      <div className="mt-3 flex items-center justify-between gap-2">
        <Link
          href={`${base}/audit`}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm font-bold text-ink hover:bg-surface-2"
        >
          <History className="size-4" aria-hidden />
          Full audit
        </Link>
        {hidden > 0 ? <span className="text-xs text-muted">{hidden} more this month</span> : null}
      </div>

      <details className="mt-3 border-t border-line pt-3">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
          <CalendarPlus className="size-4" aria-hidden />
          Add a meeting
        </summary>
        <form action={addMeetingAction.bind(null, roleId)} className="mt-3 space-y-3">
          <Field label="What">
            <input name="title" required maxLength={120} className={inputClass} placeholder="Coffee chat, offer call…" />
          </Field>
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label="Date">
              <input name="date" type="date" required defaultValue={today} className={inputClass} />
            </Field>
            <Field label="Time">
              <input name="time" type="time" className={inputClass} />
            </Field>
          </div>
          <SubmitButton title="Add this meeting to the job's calendar" icon={<CalendarPlus />} variant="secondary" pending="Adding…">
            Add meeting
          </SubmitButton>
        </form>
      </details>
    </Card>
  );
}
