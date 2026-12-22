import { CalendarCheck, CalendarPlus, CalendarRange } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { formatDate, formatTime, relativeDay, weekdayShort } from "@/lib/jobs/calendar";
import type { HomeAgenda } from "@/lib/services/agenda";
import type { CalendarEvent } from "@/lib/services/jobs";

/*
 * Home banner, left side: this week across every job, then next week
 * condensed to dates. Debriefs, thank-you notes and late prep live in the
 * Prove column of Home's loop (home-cross-loop.tsx). A day picked on the calendar shows that week instead. Server-rendered on the navy banner; every color here is
 * checked against navy (company badges carry their own navy ink).
 */

const MAX_INTERVIEWS = 5;

const who = (e: CalendarEvent) => e.company ?? e.title;
const jobHref = (roleId: string) => `/jobs/${encodeURIComponent(roleId)}`;
/** The interview's own page: the After tab for a debrief, else the page as it opens. */
const interviewHref = (e: CalendarEvent) => `${jobHref(e.roleId)}/interview/${encodeURIComponent(e.id)}`;
const roundHref = (e: CalendarEvent, open: "debrief" | "round") => (open === "debrief" ? `${interviewHref(e)}?tab=after#debrief` : interviewHref(e));

/** "Dec 12 – 18", or "Dec 26 – Jan 1" across a month. */
function rangeLabel(from: string, to: string): string {
  const a = formatDate(from).split(", ")[1] ?? from;
  const b = formatDate(to).split(", ")[1] ?? to;
  return a.split(" ")[0] === b.split(" ")[0] ? `${a} – ${b.split(" ")[1]}` : `${a} – ${b}`;
}

function DateTile({ date }: { date: string }) {
  return (
    <span className="w-11 shrink-0 rounded-md border border-navy-trace py-0.5 text-center leading-tight">
      <span className="block text-[10px] font-bold text-teal uppercase">{weekdayShort(date)}</span>
      <span className="block text-base font-extrabold text-white">{Number(date.slice(8))}</span>
    </span>
  );
}

function Row({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 rounded-md px-1.5 py-1.5 hover:bg-navy-line">
        {children}
      </Link>
    </li>
  );
}

export function WeekAgenda({ agenda, picked = null }: { agenda: HomeAgenda; picked?: string | null }) {
  const { today, thisWeek, nextWeek } = agenda;
  const label = "text-[11px] font-bold tracking-[0.14em] uppercase";
  const nothing = !thisWeek.interviews.length;

  return (
    <section aria-labelledby="this-week-title" className="mt-7 rounded-xl border border-navy-line bg-navy-2/85 p-4 text-on-brand shadow-lg backdrop-blur-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="this-week-title" className="flex items-center gap-2 text-[15px] font-bold text-white">
          <CalendarRange className="size-4.5 shrink-0 self-center text-teal" aria-hidden />
          {picked ? "Week of" : "This week"}
          <span className="text-[13px] font-semibold text-on-brand-muted">{rangeLabel(thisWeek.from, thisWeek.to)}</span>
        </h2>
        {picked ? (
          <Link href="/" scroll={false} title="Show this week again" className="text-xs font-bold text-teal hover:underline">
            Back to this week
          </Link>
        ) : (
          <span className="text-xs text-on-brand-muted">Across all your jobs · pick a day on the calendar for its week</span>
        )}
      </div>

      {nothing ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-navy-trace px-3 py-3 text-sm">
          <CalendarCheck className="size-5 shrink-0 text-teal" aria-hidden />
          <span className="min-w-0 flex-1">{picked ? "No interviews that week." : "No interviews this week. Anything still owed is in Prove below."}</span>
          <Link href="/jobs/interview" className="inline-flex items-center gap-1.5 text-sm font-bold text-teal hover:underline">
            <CalendarPlus className="size-4" aria-hidden />
            Add an interview
          </Link>
        </div>
      ) : (
        <div className="mt-3">
          <div className="min-w-0">
            <div className={`${label} mb-1.5 text-teal`}>Interviews</div>
            {thisWeek.interviews.length ? (
              <ul className="flex flex-col gap-0.5">
                {thisWeek.interviews.slice(0, MAX_INTERVIEWS).map(({ event: e, prepDone, prepTotal }) => (
                  <Row key={e.id} href={roundHref(e, "round")}>
                    <DateTile date={e.date} />
                    <CompanyBadge look={e.look} label={who(e)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-white">
                        {who(e)} <span className="font-semibold text-on-brand">· {e.name}</span>
                      </span>
                      <span className="block truncate text-xs">
                        {relativeDay(today, e.date)}
                        {e.time ? ` at ${formatTime(e.time)}` : ""}
                        {e.paused ? " · paused" : prepTotal ? ` · prep ${prepDone} of ${prepTotal} done` : ""}
                      </span>
                    </span>
                  </Row>
                ))}
              </ul>
            ) : (
              <p className="px-1.5 py-1.5 text-sm">No interviews in the next seven days.</p>
            )}
            {thisWeek.interviews.length > MAX_INTERVIEWS ? (
              <Link href="/jobs" className="mt-1 inline-block px-1.5 text-xs font-bold text-teal hover:underline">
                +{thisWeek.interviews.length - MAX_INTERVIEWS} more this week
              </Link>
            ) : null}
          </div>
        </div>
      )}

      <div className="mt-3 border-t border-navy-line pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={`${label} text-teal`}>
            Next week <span className="font-semibold tracking-normal text-on-brand-muted normal-case">{rangeLabel(nextWeek.from, nextWeek.to)}</span>
          </span>
          {nextWeek.days.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {nextWeek.days.map(({ date, events }) => (
                <li key={date}>
                  <Link
                    href={events.length === 1 && events[0] ? roundHref(events[0], "round") : "/jobs"}
                    className="inline-flex items-center gap-1.5 rounded-full border border-navy-trace py-0.5 pr-2.5 pl-1 text-xs hover:bg-navy-line"
                    title={events.map((e) => `${who(e)}: ${e.name}${e.time ? ` at ${formatTime(e.time)}` : ""}${e.paused ? " (paused)" : ""}`).join("\n")}
                  >
                    <span className="flex -space-x-1">
                      {events.slice(0, 3).map((e) => (
                        <CompanyBadge key={e.id} look={e.look} size="xs" />
                      ))}
                    </span>
                    <span className="font-bold text-white">
                      {weekdayShort(date)} {Number(date.slice(8))}
                    </span>
                    <span className="max-w-40 truncate">{events.length === 1 && events[0] ? `${who(events[0])}${events[0].paused ? " · paused" : ""}` : `${events.length} interviews`}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-sm">No interviews booked yet.</span>
          )}
        </div>
      </div>
    </section>
  );
}
