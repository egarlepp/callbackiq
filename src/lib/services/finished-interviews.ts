import { and, gte, inArray, isNull, lte, ne, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { calendarLinks, companies, hiringSteps, interviewRounds, roles } from "../db/schema";
import { localIsoDate } from "../jobs/calendar";
import { dueDate } from "../jobs/prep";
import { pausedInterviewIds } from "./paused-rounds";

/*
 * When an interview is over, so the app can ask "How did it go?" and stop
 * calling it the next interview. Dates and times on a round are the user's
 * local wall-clock time, read against this computer's clock like the rest of
 * Home; a synced calendar event's end is an exact moment.
 */

/** Used when neither the calendar invite nor the hiring step gives a length. */
export const DEFAULT_INTERVIEW_MINUTES = 60;
/** The banner only asks about interviews that ended this many days ago or less. */
export const DEBRIEF_PROMPT_DAYS = 3;
/** The cookie holding the rounds the user answered "Not now" for. */
export const DEBRIEF_DISMISS_COOKIE = "ciq-debrief-not-now";
const MAX_DISMISSED = 30;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{2}:\d{2}$/;

/**
 * When an interview ends: the calendar invite's end when there is one, else
 * its start plus its length (the call length set on the interview, else the
 * round's planned minutes; 60 minutes when unknown). An interview
 * with no time counts as over at the end of its day.
 */
export function interviewEnd(round: { date: string; time: string | null }, opts: { calendarEnd?: Date | null; minutes?: number | null } = {}): Date | null {
  if (opts.calendarEnd) return opts.calendarEnd;
  if (!ISO_DATE.test(round.date)) return null;
  const [y, m, d] = round.date.split("-").map(Number) as [number, number, number];
  if (!round.time || !ISO_TIME.test(round.time)) return new Date(y, m - 1, d + 1, 0, 0);
  const [hh, mm] = round.time.split(":").map(Number) as [number, number];
  const minutes = opts.minutes && opts.minutes > 0 ? opts.minutes : DEFAULT_INTERVIEW_MINUTES;
  return new Date(y, m - 1, d, hh, mm + minutes);
}

/** End times for these rounds, from their calendar invites and hiring steps. */
export function roundEnds(db: AppDatabase, rounds: readonly { id: string; date: string; time: string | null }[]): Map<string, Date | null> {
  const out = new Map<string, Date | null>();
  if (!rounds.length) return out;
  const ids = rounds.map((r) => r.id);
  const calendarEnd = new Map(
    db
      .select({ roundId: calendarLinks.roundId, end: calendarLinks.end })
      .from(calendarLinks)
      .where(inArray(calendarLinks.roundId, ids))
      .all()
      .map((l) => [l.roundId, l.end]),
  );
  const minutes = new Map(
    db
      .select({ roundId: hiringSteps.interviewRoundId, minutes: hiringSteps.minutes })
      .from(hiringSteps)
      .where(inArray(hiringSteps.interviewRoundId, ids))
      .all()
      .map((s) => [s.roundId as string, s.minutes]),
  );
  for (const r of db.select({ id: interviewRounds.id, minutes: interviewRounds.durationMinutes }).from(interviewRounds).where(inArray(interviewRounds.id, ids)).all()) {
    if (r.minutes) minutes.set(r.id, r.minutes);
  }
  for (const r of rounds) out.set(r.id, interviewEnd(r, { calendarEnd: calendarEnd.get(r.id) ?? null, minutes: minutes.get(r.id) ?? null }));
  return out;
}

/** True once the interview is over. */
export function hasEnded(end: Date | null, now: Date): boolean {
  return end !== null && end.getTime() <= now.getTime();
}

export interface FinishedInterview {
  roundId: string;
  roleId: string;
  name: string;
  title: string;
  company: string | null;
  date: string;
  end: Date;
}

/**
 * Interviews that are over, have no debrief yet, ended within the last few
 * days, and weren't put off with "Not now". The most recent first. Closed
 * jobs are left out.
 */
export function debriefsToAsk(db: AppDatabase, now: Date, dismissed: ReadonlySet<string> = new Set()): FinishedInterview[] {
  const today = localIsoDate(now);
  const paused = pausedInterviewIds(db);
  const rows = db
    .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date, time: interviewRounds.time, title: roles.title, company: companies.name })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(and(isNull(interviewRounds.debriefedAt), gte(interviewRounds.date, dueDate(today, DEBRIEF_PROMPT_DAYS + 1)), lte(interviewRounds.date, today), ne(roles.stage, "closed")))
    .all()
    .filter((r) => !dismissed.has(r.id) && !paused.has(r.id));
  const ends = roundEnds(db, rows);
  const oldest = now.getTime() - DEBRIEF_PROMPT_DAYS * 86_400_000;
  return rows
    .flatMap((r) => {
      const end = ends.get(r.id) ?? null;
      if (!end || !hasEnded(end, now) || end.getTime() < oldest) return [];
      return [{ roundId: r.id, roleId: r.roleId, name: r.name, title: r.title, company: r.company, date: r.date, end }];
    })
    .sort((a, b) => b.end.getTime() - a.end.getTime());
}

/** The round ids in the "Not now" cookie. */
export function parseDismissed(value: string | undefined): Set<string> {
  return new Set((value ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)));
}

/** The cookie value after adding a round, keeping the most recent few. */
export function addDismissed(value: string | undefined, roundId: string): string {
  const ids = [...parseDismissed(value)].filter((id) => id !== roundId);
  return [...ids, roundId].slice(-MAX_DISMISSED).join(",");
}
