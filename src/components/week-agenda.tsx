import { ArrowRight, CalendarCheck, CalendarClock, CalendarPlus, CalendarRange, CirclePlay, Gift } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { PAUSED_LOOK, StatusPill, type PillLook } from "@/components/status-pill";
import { calendarWeek, formatDate, formatTime, daysBetween, relativeDay, relativeWeek, weekdayShort } from "@/lib/jobs/calendar";
import { daysLeftLabel, SOON_DAYS } from "@/lib/jobs/offer";
import { offerHref } from "@/lib/links";
import type { HomeAgenda } from "@/lib/services/agenda";
import type { CalendarEvent } from "@/lib/services/jobs";
import type { OfferSummary } from "@/lib/services/offers";

/*
 * Home banner, left side: this week across every job, then every
 * interview booked after it, however far off. Debriefs, thank-you notes and late prep live in the
 * Prove column of Home's loop (home-cross-loop.tsx). A day picked on the calendar shows that week instead. Server-rendered on the navy banner; every color here is
 * checked against navy (company badges carry their own navy ink).
 */

const MAX_INTERVIEWS = 5;
const MAX_UPCOMING = 4;
const MAX_OFFERS = 3;

const ACTIVE_LOOK: PillLook = { label: "Active", icon: CirclePlay, tone: "people" };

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

/** One interview further off: its day, its week, whether the round is active or on hold, and a button to it. */
function UpcomingRow({ event: e, today }: { event: CalendarEvent; today: string }) {
  const week = calendarWeek(e.date);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1.5 py-1.5">
      <DateTile date={e.date} />
      <CompanyBadge look={e.look} label={who(e)} />
      <span className="min-w-0 flex-1 basis-36">
        <span className="block truncate text-sm font-bold text-white" title={`${who(e)} · ${e.name}`}>
          {who(e)} <span className="font-semibold text-on-brand">· {e.name}</span>
        </span>
        <span className="block text-xs">
          {formatDate(e.date)}
          {e.time ? ` at ${formatTime(e.time)}` : ""} · {relativeDay(today, e.date)}
        </span>
      </span>
      <span className="w-24 shrink-0 text-xs leading-snug">
        <span className="block font-bold text-white">{relativeWeek(today, e.date)}</span>
        <span className="block text-on-brand-muted">{rangeLabel(week.from, week.to)}</span>
      </span>
      <span className="w-22 shrink-0" title={e.paused ? "On hold: this round, or its whole job, is paused" : "This round is going ahead"}>
        <StatusPill look={e.paused ? PAUSED_LOOK : ACTIVE_LOOK} />
      </span>
      <Link
        href={interviewHref(e)}
        title={`Open the ${e.name} round at ${who(e)}`}
        className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-navy-trace px-3 text-xs font-bold text-white hover:bg-navy-line"
      >
        <ArrowRight className="size-3.5 text-teal" aria-hidden />
        Open round
      </Link>
    </li>
  );
}

/** One offer waiting for an answer: its deadline, what is left to ask, and a button to it. */
function OfferRow({ offer: o, today }: { offer: OfferSummary; today: string }) {
  const { answerBy } = o.terms;
  const asks = o.toAsk ? `${o.toAsk} ${o.toAsk === 1 ? "ask" : "asks"} still to make` : o.asks ? "Every ask made" : "No asks written yet";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1.5 py-1.5">
      {answerBy ? <DateTile date={answerBy} /> : <span className="w-11 shrink-0 text-center text-xs text-on-brand-muted">No date</span>}
      <CompanyBadge look={o.look} label={o.company} />
      <span className="min-w-0 flex-1 basis-36">
        <span className="block truncate text-sm font-bold text-white" title={`${o.company} · ${o.role}`}>
          {o.company} <span className="font-semibold text-on-brand">· answer the offer</span>
        </span>
        <span className="block text-xs">
          {answerBy ? (
            <strong className={daysBetween(today, answerBy) <= SOON_DAYS ? "text-[#F2C46B]" : "font-semibold"}>
              {daysLeftLabel(today, answerBy)}
              {o.answerTime ? `, by ${formatTime(o.answerTime)}` : ""}
            </strong>
          ) : (
            "Ask when they need an answer"
          )}{" "}
          · {asks}
        </span>
      </span>
      <Link
        href={offerHref(o.roleId)}
        title={`Open the offer from ${o.company}`}
        className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-navy-trace px-3 text-xs font-bold text-white hover:bg-navy-line"
      >
        <ArrowRight className="size-3.5 text-teal" aria-hidden />
        Open offer
      </Link>
    </li>
  );
}

export function WeekAgenda({ agenda, offers, picked = null }: { agenda: HomeAgenda; offers: readonly OfferSummary[]; picked?: string | null }) {
  const { today, thisWeek, upcoming } = agenda;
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

      {offers.length ? (
        <div className="on-navy mt-3 border-t border-navy-line pt-3">
          <h3 className={`${label} flex items-center gap-1.5 text-teal`}>
            <Gift className="size-3.5 shrink-0" aria-hidden />
            Offers to answer
          </h3>
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {offers.slice(0, MAX_OFFERS).map((o) => (
              <OfferRow key={o.roleId} offer={o} today={today} />
            ))}
          </ul>
          <Link href="/jobs/offers" title="See your offers side by side" className="mt-1 inline-block px-1.5 text-xs font-bold text-teal hover:underline">
            {offers.length > MAX_OFFERS ? `+${offers.length - MAX_OFFERS} more, side by side` : "Compare offers"}
          </Link>
        </div>
      ) : null}

      <div className="on-navy mt-3 border-t border-navy-line pt-3">
        <h3 className={`${label} flex items-center gap-1.5 text-teal`}>
          <CalendarClock className="size-3.5 shrink-0" aria-hidden />
          Upcoming interviews
        </h3>
        {upcoming.length ? (
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {upcoming.slice(0, MAX_UPCOMING).map((e) => (
              <UpcomingRow key={e.id} event={e} today={today} />
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-sm">{picked ? "No other interviews booked." : "Nothing booked after this week."}</p>
        )}
        {upcoming.length > MAX_UPCOMING ? (
          <Link href="/jobs/calendar" title="See every interview on the calendar" className="mt-1 inline-block px-1.5 text-xs font-bold text-teal hover:underline">
            +{upcoming.length - MAX_UPCOMING} more on the calendar
          </Link>
        ) : null}
      </div>
    </section>
  );
}
