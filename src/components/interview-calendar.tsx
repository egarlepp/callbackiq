import { CalendarDays, CalendarPlus, CalendarSearch, ChevronLeft, ChevronRight, CircleAlert } from "lucide-react";
import Link from "next/link";
import {
  formatDate,
  formatTime,
  monthGrid,
  monthLabel,
  monthParam,
  relativeDay,
  shiftMonth,
  type MonthRef,
} from "@/lib/jobs/calendar";
import type { PossibleInterview } from "@/lib/services/calendar-sync";
import type { CalendarEvent } from "@/lib/services/jobs";
import { CompanyBadge } from "@/components/company-badge";
import { CalendarRefreshButton } from "@/components/calendar-refresh-button";

/*
 * The Home page calendar: a month of interview dates on the navy banner, with
 * the next few interviews listed under it, or beside it on wide screens.
 * Server-rendered; the arrows change ?month= so it works without client code.
 */

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

export function InterviewCalendar({
  month,
  today,
  events,
  upcoming,
  compact = false,
  selectedWeek,
  invites,
  refresh,
  refreshFailed = 0,
}: {
  month: MonthRef;
  today: string;
  /** Interviews in the visible grid. */
  events: readonly CalendarEvent[];
  /** The next interviews from today, soonest first. */
  upcoming: readonly CalendarEvent[];
  compact?: boolean;
  /** Home banner: the month only (no upcoming list or buttons), and a day click shows that week in the card beside it. */
  selectedWeek?: { from: string; to: string };
  /**
   * Calendar feeds: whether one is connected, how many followed interviews
   * changed, and invites that look like interviews but are on no job yet, by date.
   */
  invites?: { connected: boolean; changed: number; possible?: ReadonlyMap<string, readonly PossibleInterview[]> };
  /** Reads the connected calendars again; shown only when one is connected. */
  refresh?: () => Promise<void>;
  /** How many calendars failed on the last Refresh. */
  refreshFailed?: number;
}) {
  const weeks = monthGrid(month);
  const byDate = new Map<string, CalendarEvent[]>();
  for (const e of events) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const label = (e: CalendarEvent) => `${e.name}, ${e.company ?? e.title}${e.time ? ` at ${formatTime(e.time)}` : ""}${e.paused ? " (paused)" : ""}`;
  const navLink = "grid size-8 place-items-center rounded-md text-on-brand hover:bg-navy-line hover:text-white";
  const thisMonth = monthParam(month) === today.slice(0, 7);
  const possibleOn = (date: string) => invites?.possible?.get(date) ?? [];
  const possibleLabel = (p: PossibleInterview) => `Possible interview: ${p.summary}${p.time ? ` at ${formatTime(p.time)}` : ""}${p.job ? ` (looks like ${p.job})` : ""}`;
  const anyPossible = weeks.some((w) => w.some((d) => possibleOn(d.date).length > 0));

  return (
    <section
      aria-label="Interview calendar"
      className={`rounded-xl border border-navy-line bg-navy-2/85 p-4 text-on-brand shadow-lg backdrop-blur-sm ${compact ? "p-3" : "2xl:grid 2xl:grid-cols-[308px_minmax(0,1fr)] 2xl:items-start"}`}
    >
      {/* Wide screens: the month on the left, the upcoming list and buttons beside it, so the card is only as tall as the month. */}
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-white">
            <CalendarDays className="size-4.5 shrink-0 text-teal" aria-hidden />
            {monthLabel(month)}
          </h2>
          <div className="flex items-center gap-1">
            {refresh && invites?.connected ? (
              <form action={refresh}>
                <CalendarRefreshButton />
              </form>
            ) : null}
            {!thisMonth ? (
              <Link href="/" className="rounded-md px-2 py-1 text-xs font-bold text-teal hover:bg-navy-line">
                Today
              </Link>
            ) : null}
            <Link href={`/?month=${monthParam(shiftMonth(month, -1))}`} className={navLink} aria-label="Previous month" scroll={false}>
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
            <Link href={`/?month=${monthParam(shiftMonth(month, 1))}`} className={navLink} aria-label="Next month" scroll={false}>
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>

        <table className="mt-3 w-full table-fixed border-collapse text-center text-[13px]">
          <thead>
            <tr>
              {WEEKDAYS.map((d, i) => (
                <th key={i} scope="col" className="pb-1.5 text-[11px] font-bold tracking-wider text-[#7F95AC]">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]?.date}>
                {week.map((day) => {
                  const dayEvents = byDate.get(day.date) ?? [];
                  const isToday = day.date === today;
                  const first = dayEvents[0];
                  const has = first !== undefined;
                  const possible = possibleOn(day.date);
                  const maybe = possible.length > 0;
                  const cls = [
                    "relative mx-auto grid size-8 place-items-center rounded-full font-semibold",
                    day.inMonth ? "text-on-brand" : "text-on-brand-muted/50",
                    has ? "font-extrabold !text-navy hover:brightness-110" : "hover:bg-navy-line",
                    isToday && !has ? "ring-2 ring-teal text-white" : "",
                    isToday && has ? "ring-2 ring-white" : "",
                    // A dotted circle: invites that look like interviews, not on a job yet.
                    maybe ? "outline-2 outline-offset-2 outline-teal outline-dotted" : "",
                    maybe && !has && !isToday ? "text-white" : "",
                  ].join(" ");
                  const lines = [...dayEvents.map(label), ...possible.map(possibleLabel)];
                  const aria = has || maybe
                    ? `${formatDate(day.date)}: ${lines.join("; ")}`
                    : `${formatDate(day.date)}${isToday ? ", today" : ""}: add an interview`;
                  return (
                    <td key={day.date} className={`py-1 ${selectedWeek && day.date >= selectedWeek.from && day.date <= selectedWeek.to ? "bg-navy-line/70 first:rounded-l-lg last:rounded-r-lg" : ""}`}>
                      <Link
                        href={compact ? `/?week=${day.date}&month=${monthParam(month)}` : first ? `/jobs/${first.roleId}` : maybe ? "/jobs/calendar" : `/jobs/interview?date=${day.date}`}
                        scroll={false}
                        className={cls}
                        aria-label={aria}
                        title={lines.length ? `${lines.join("\n")}${maybe && !has ? "\nClick to add it to a job." : ""}` : undefined}
                        aria-current={isToday ? "date" : undefined}
                        // The first interview's company color, so whose day it is shows at a glance.
                        style={first ? { backgroundColor: first.look.hex } : undefined}
                      >
                        {day.day}
                        {dayEvents.length > 1 ? (
                          <span className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-white text-[10px] font-extrabold text-navy">
                            {dayEvents.length}
                          </span>
                        ) : null}
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        {refreshFailed ? (
          <Link href="/settings/calendars" className="mt-2 flex items-center gap-2 rounded-md bg-[#F8EEDD] px-3 py-1.5 text-xs font-bold text-[#7A4508]">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            {refreshFailed} {refreshFailed === 1 ? "calendar" : "calendars"} could not be read. See Settings, Calendars.
          </Link>
        ) : null}
        {anyPossible ? (
          <Link href="/jobs/calendar" className="mt-2 flex items-center gap-2 rounded-md px-1 py-0.5 text-xs text-on-brand hover:text-white">
            <span className="size-3.5 shrink-0 rounded-full outline-2 outline-offset-0 outline-teal outline-dotted" aria-hidden />
            Possible interview, not on a job yet
          </Link>
        ) : null}
        {compact && invites?.changed ? (
          <Link href="/jobs/calendar" className="mt-2 flex items-center gap-2 rounded-md bg-[#F8EEDD] px-3 py-1.5 text-xs font-bold text-[#7A4508] hover:brightness-105">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            {invites.changed} {invites.changed === 1 ? "interview" : "interviews"} changed in your calendar
          </Link>
        ) : null}
      </div>

      {compact ? null : (
      <div className="mt-3 border-t border-navy-line pt-3 2xl:mt-0 2xl:ml-5 2xl:border-t-0 2xl:border-l 2xl:pt-0 2xl:pl-5">
        <div className="mb-2 text-[11px] font-bold tracking-[0.14em] text-teal uppercase">Upcoming interviews</div>
        {upcoming.length ? (
          <ul className="flex flex-col gap-1">
            {upcoming.map((e) => (
              <li key={e.id}>
                <Link href={`/jobs/${e.roleId}/interview/${e.id}`} className="flex items-center gap-3 rounded-md px-1.5 py-1.5 hover:bg-navy-line">
                  <span className="w-11 shrink-0 rounded-md border border-navy-trace py-0.5 text-center leading-tight">
                    <span className="block text-[10px] font-bold text-teal uppercase">{formatDate(e.date).split(", ")[1]?.split(" ")[0]}</span>
                    <span className="block text-base font-extrabold text-white">{Number(e.date.slice(8))}</span>
                  </span>
                  <CompanyBadge look={e.look} label={e.company ?? e.title} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-white">{e.company ?? e.title}</span>
                    <span className="block truncate text-xs">
                      {e.name}
                      {e.time ? ` · ${formatTime(e.time)}` : ""} · {relativeDay(today, e.date)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">No interviews scheduled. Add the next one to start preparing for it.</p>
        )}
        <Link
          href="/jobs/interview"
          className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-md bg-teal px-3 text-sm font-bold text-navy hover:brightness-110"
        >
          <CalendarPlus className="size-4" aria-hidden />
          Add an interview
        </Link>
        {invites?.changed ? (
          <Link href="/jobs/calendar" className="mt-2 flex items-center gap-2 rounded-md bg-[#F8EEDD] px-3 py-2 text-sm font-bold text-[#7A4508] hover:brightness-105">
            <CircleAlert className="size-4 shrink-0" aria-hidden />
            {invites.changed} {invites.changed === 1 ? "interview" : "interviews"} changed in your calendar
          </Link>
        ) : null}
        <Link
          href={invites?.connected ? "/jobs/calendar" : "/settings/calendars"}
          className="mt-2 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-md border border-navy-trace px-3 text-sm font-bold text-white hover:bg-navy-line"
        >
          <CalendarSearch className="size-4" aria-hidden />
          {invites?.connected ? "Pick from my calendar" : "Connect my calendar"}
        </Link>
      </div>
      )}
    </section>
  );
}
