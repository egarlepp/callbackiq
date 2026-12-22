import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { prepItems, roles } from "../db/schema";
import { daysBetween, localIsoDate, localTime } from "../jobs/calendar";
import { dueDate } from "../jobs/prep";
import { roundPrep } from "./job-prep";
import { calendarEvents, type CalendarEvent } from "./jobs";

/*
 * Home's week at a glance, across every job: the interviews in the next seven
 * days, what needs catching up (prep steps overdue or due now, debriefs not
 * written, thank-yous not drafted), and every interview booked after that,
 * however far off.
 *
 * Weeks are rolling from today, not calendar weeks, so "This week" is never
 * just a day or two long on a Friday or Saturday.
 */

/** A debrief still counts as owed for this many days after the interview. */
export const DEBRIEF_LOOKBACK_DAYS = 14;
/** A thank-you note is only worth nudging about for this long. */
export const THANK_YOU_LOOKBACK_DAYS = 7;
/** Steps covered by the follow-up line, so they are not listed twice as prep. */
const FOLLOW_UP_STEPS = new Set(["debrief", "thanks"]);

export interface AgendaInterview {
  event: CalendarEvent;
  prepDone: number;
  prepTotal: number;
}

interface CatchUpBase {
  roleId: string;
  roundId: string;
  event: CalendarEvent;
}

/**
 * Prep for an interview still to come: steps overdue (the interview is under
 * 24 hours away) and steps due now (their date has come, the interview is
 * further off). See src/lib/jobs/prep.ts for the rule.
 */
export interface PrepCatchUp extends CatchUpBase {
  kind: "prep";
  overdue: string[];
  dueNow: string[];
}

/** After an interview: the debrief and thank-you notes still to write. */
export interface FollowUpCatchUp extends CatchUpBase {
  kind: "followUp";
  needsDebrief: boolean;
  needsThankYou: boolean;
}

export type CatchUp = PrepCatchUp | FollowUpCatchUp;

export interface HomeAgenda {
  today: string;
  thisWeek: { from: string; to: string; interviews: AgendaInterview[]; catchUp: CatchUp[] };
  /** Booked after this week, soonest first. Rounds on hold stay in, marked paused; closed jobs do not. */
  upcoming: CalendarEvent[];
}

/** True once an interview's start has passed (an interview with no time counts from the next day). */
export function hasHappened(event: { date: string; time: string | null }, today: string, nowTime: string): boolean {
  if (event.date < today) return true;
  return event.date === today && event.time !== null && event.time <= nowTime;
}

export function homeAgenda(db: AppDatabase, now: Date = new Date()): HomeAgenda {
  const today = localIsoDate(now);
  const nowTime = localTime(now);
  const day = (offset: number) => dueDate(today, -offset);
  const thisWeek = { from: today, to: day(6) };

  const closed = new Set(
    db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.stage, "closed"))
      .all()
      .map((r) => r.id),
  );

  // Every upcoming round, however far off, because a custom prep step can be due weeks before it.
  const window = calendarEvents(db, day(-DEBRIEF_LOOKBACK_DAYS), "9999-12-31");
  const upcoming = window.filter((e) => e.date >= today);

  const prepCatchUp: PrepCatchUp[] = [];
  const interviews: AgendaInterview[] = [];
  for (const event of upcoming) {
    const steps = roundPrep(db, event.id, today, now).filter((s) => !FOLLOW_UP_STEPS.has(s.id));
    if (event.date <= thisWeek.to) {
      interviews.push({ event, prepDone: steps.filter((s) => s.done).length, prepTotal: steps.length });
    }
    if (event.paused || closed.has(event.roleId) || hasHappened(event, today, nowTime)) continue;
    const overdue = steps.filter((s) => s.overdue).map((s) => s.title);
    const dueNow = steps.filter((s) => s.dueNow).map((s) => s.title);
    if (overdue.length || dueNow.length) prepCatchUp.push({ kind: "prep", roleId: event.roleId, roundId: event.id, event, overdue, dueNow });
  }

  const happened = window.filter((e) => !e.paused && !closed.has(e.roleId) && hasHappened(e, today, nowTime));
  const thanked = happened.length
    ? new Set(
        db
          .select({ roundId: prepItems.roundId })
          .from(prepItems)
          .where(and(inArray(prepItems.roundId, happened.map((e) => e.id)), eq(prepItems.key, "thanks"), isNotNull(prepItems.doneAt)))
          .all()
          .map((r) => r.roundId),
      )
    : new Set<string>();
  const followUps: FollowUpCatchUp[] = happened
    .map((event): FollowUpCatchUp => {
      const age = daysBetween(event.date, today);
      return {
        kind: "followUp",
        roleId: event.roleId,
        roundId: event.id,
        event,
        needsDebrief: event.debrief === null,
        needsThankYou: age <= THANK_YOU_LOOKBACK_DAYS && event.thankYou === null && !thanked.has(event.id),
      };
    })
    .filter((f) => f.needsDebrief || f.needsThankYou)
    // The most recent interview first: its notes matter most while it is fresh.
    .reverse();

  return {
    today,
    thisWeek: { ...thisWeek, interviews, catchUp: [...prepCatchUp, ...followUps] },
    upcoming: upcoming.filter((e) => e.date > thisWeek.to && !closed.has(e.roleId)),
  };
}

/**
 * The week starting on `start` (a day picked on the calendar), with the days counted from the real today. Its
 * upcoming interviews are everything still to come outside that week, so browsing a past or later week never
 * hides one or lists one that has been held.
 */
export function pickedWeekAgenda(db: AppDatabase, start: Date, now: Date = new Date()): HomeAgenda {
  const { thisWeek } = homeAgenda(db, start);
  const current = homeAgenda(db, now);
  const ahead = [...current.thisWeek.interviews.map((i) => i.event), ...current.upcoming];
  const outside = (e: CalendarEvent) => e.date < thisWeek.from || e.date > thisWeek.to;
  return { today: current.today, thisWeek, upcoming: ahead.filter((e) => outside(e) && !hasHappened(e, current.today, localTime(now))) };
}
