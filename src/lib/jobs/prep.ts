import { daysBetween } from "./calendar";

/*
 * The prep countdown for one interview: built-in steps, due a set number of
 * days before the interview, plus the user's own. Some built-in steps tick
 * themselves from what is already in the app (an analyzed job description, a
 * research brief, practice or a mock for the role, a debrief, a CV picked
 * for the job, a cheat sheet for the interview); the user can tick any step
 * by hand.
 *
 * Overdue is kept for what is actually urgent. Invites often arrive only a
 * day or two ahead, so a "7 days before" step whose date has passed is not
 * overdue on its own: it is "do now". A step before the interview turns
 * overdue only once the interview is less than 24 hours away. Steps after the
 * interview (debrief, thank-you notes) are overdue once their own date passes.
 */

export type AutoCheck = "analyzed" | "research" | "practiced" | "mock" | "debriefed" | "cv" | "sheet";

export interface PrepTemplateStep {
  key: string;
  title: string;
  /** Days before the interview it is due; negative is after it. */
  offsetDays: number;
  /** Where to do it, relative to the job: "targeting", "research", "practice", "mock", "debrief", "cv" (the job's Artifacts card), "sheet" (the interview's cheat sheet), or none. */
  link?: "targeting" | "research" | "practice" | "mock" | "stories" | "debrief" | "cv" | "sheet";
  auto?: AutoCheck;
}

export const PREP_TEMPLATE: readonly PrepTemplateStep[] = [
  { key: "cv", title: "Pick the CV you sent for this job", offsetDays: 7, link: "cv", auto: "cv" },
  { key: "analyze", title: "Analyze the job description", offsetDays: 7, link: "targeting", auto: "analyzed" },
  { key: "research", title: "Read a research brief on the company", offsetDays: 7, link: "research", auto: "research" },
  { key: "practice", title: "Practice the questions this role is likely to ask", offsetDays: 5, link: "practice", auto: "practiced" },
  { key: "stories", title: "Pick a story for each core competency", offsetDays: 4, link: "stories" },
  { key: "mock", title: "Run a mock interview for this role", offsetDays: 3, link: "mock", auto: "mock" },
  { key: "sheet", title: "Build the cheat sheet for this interview", offsetDays: 2, link: "sheet", auto: "sheet" },
  { key: "ask", title: "Write three questions to ask them", offsetDays: 2 },
  { key: "logistics", title: "Confirm the time, the link or address, and who you will meet", offsetDays: 1 },
  { key: "reread", title: "Reread the job description, the CV and the cover letter you sent", offsetDays: 1 },
  { key: "debrief", title: "Write your debrief while it is fresh", offsetDays: 0, link: "debrief", auto: "debriefed" },
  { key: "thanks", title: "Send thank-you notes", offsetDays: -1, link: "debrief" },
];

export interface StoredPrepItem {
  id: string;
  key: string | null;
  title: string | null;
  offsetDays: number | null;
  doneAt: Date | null;
}

export interface PrepStepView {
  /** Template key, or the stored id for a custom step. */
  id: string;
  custom: boolean;
  title: string;
  offsetDays: number;
  dueDate: string;
  link: PrepTemplateStep["link"] | null;
  done: boolean;
  /** Done because the app saw it happen, not ticked by hand. */
  autoDone: boolean;
  /** Not done and urgent: the interview is under 24 hours away, or a step after it is past its date. */
  overdue: boolean;
  /** Not done, its date has come, but the interview is still more than 24 hours away. */
  dueNow: boolean;
}

/** Hours before an interview when its unfinished prep turns overdue. */
export const OVERDUE_WINDOW_HOURS = 24;

/** The interview's start as a local Date; an interview with no time counts from the start of its day. */
export function interviewStart(date: string, time: string | null): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = (time ?? "00:00").split(":").map(Number) as [number, number];
  return new Date(y, m - 1, d, hh || 0, mm || 0);
}

/**
 * Whether the interview is less than 24 hours away (or has started). With a
 * clock reading, that is exact; without one, today or tomorrow counts.
 */
export function interviewIsClose(date: string, time: string | null, today: string, now?: Date): boolean {
  if (now) return interviewStart(date, time).getTime() - now.getTime() < OVERDUE_WINDOW_HOURS * 3_600_000;
  return daysBetween(today, date) <= 1;
}

function stepState(offsetDays: number, due: string, today: string, done: boolean, close: boolean): { overdue: boolean; dueNow: boolean } {
  if (done || due > today) return { overdue: false, dueNow: false };
  // After the interview: the step's own date is the deadline.
  if (offsetDays <= 0) return { overdue: due < today, dueNow: due === today };
  // Before it: only urgent once the interview is under 24 hours away.
  return { overdue: close, dueNow: !close };
}

/** The date `offsetDays` before `date` (YYYY-MM-DD). */
export function dueDate(date: string, offsetDays: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d - offsetDays));
  return t.toISOString().slice(0, 10);
}

export function prepSteps(
  roundDate: string,
  today: string,
  stored: readonly StoredPrepItem[],
  auto: ReadonlySet<AutoCheck>,
  /** The interview is under 24 hours away; defaults to "today or tomorrow". */
  close: boolean = daysBetween(today, roundDate) <= 1,
): PrepStepView[] {
  const ticks = new Map(stored.filter((s) => s.key).map((s) => [s.key as string, s]));
  const builtIn: PrepStepView[] = PREP_TEMPLATE.map((t) => {
    const autoDone = t.auto ? auto.has(t.auto) : false;
    const done = autoDone || Boolean(ticks.get(t.key)?.doneAt);
    const due = dueDate(roundDate, t.offsetDays);
    return { id: t.key, custom: false, title: t.title, offsetDays: t.offsetDays, dueDate: due, link: t.link ?? null, done, autoDone, ...stepState(t.offsetDays, due, today, done, close) };
  });
  const custom: PrepStepView[] = stored
    .filter((s) => !s.key && s.title)
    .map((s) => {
      const offset = s.offsetDays ?? 0;
      const due = dueDate(roundDate, offset);
      const done = Boolean(s.doneAt);
      return { id: s.id, custom: true, title: s.title as string, offsetDays: offset, dueDate: due, link: null, done, autoDone: false, ...stepState(offset, due, today, done, close) };
    });
  return [...builtIn, ...custom].sort((a, b) => b.offsetDays - a.offsetDays || Number(a.custom) - Number(b.custom));
}

/** "7 days before", "Day of", "1 day after". */
export function offsetLabel(offsetDays: number): string {
  if (offsetDays === 0) return "Day of";
  const n = Math.abs(offsetDays);
  return `${n} ${n === 1 ? "day" : "days"} ${offsetDays > 0 ? "before" : "after"}`;
}

/** "5 days to go", "Today", "Done 3 days ago". */
export function countdown(today: string, date: string): string {
  const n = daysBetween(today, date);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return n > 0 ? `${n} days to go` : `${-n} days ago`;
}
