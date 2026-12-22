import { daysBetween, formatDate, localIsoDate } from "./calendar";

/** How long something has been on hold: "today", "1 day" or "12 days"; null when the pause date was not kept. */
export function pausedFor(since: Date | null, today: string): string | null {
  if (!since) return null;
  const days = Math.max(0, daysBetween(localIsoDate(since), today));
  return days === 0 ? "today" : `${days} ${days === 1 ? "day" : "days"}`;
}

/** The short status: "Paused", "Paused today" or "Paused 12 days". */
export function pausedLabel(since: Date | null, today: string): string {
  const long = pausedFor(since, today);
  return long ? `Paused ${long}` : "Paused";
}

/** For a sentence: "is paused", "was paused today" or "has been paused since Thu, Dec 10 (12 days)". */
export function pausedSince(since: Date | null, today: string): string {
  const long = pausedFor(since, today);
  if (!since || !long) return "is paused";
  return long === "today" ? "was paused today" : `has been paused since ${formatDate(localIsoDate(since))} (${long})`;
}

/** A warning for resuming when an interview on hold has gone by: it would count as held. Empty otherwise. */
export function missedNote(interviewDate: string | null, today: string): string {
  return interviewDate && interviewDate < today ? ` Its interview on ${formatDate(interviewDate)} has passed, so it would count as held: change that date first if it did not happen.` : "";
}
