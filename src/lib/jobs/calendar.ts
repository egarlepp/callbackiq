/*
 * Month-grid arithmetic for the Home page calendar. Dates are local calendar
 * dates as YYYY-MM-DD text, the same form interview rounds are stored in, so
 * nothing here depends on the server's time zone beyond "today".
 */

export const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const ISO_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface MonthRef {
  year: number;
  /** 1-12. */
  month: number;
}

export interface CalendarDay {
  date: string;
  day: number;
  inMonth: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function isoDate(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** The local calendar date of a Date, as YYYY-MM-DD. */
export function localIsoDate(d: Date): string {
  return isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** The local wall-clock time of a Date, as HH:MM. */
export function localTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** True for a real calendar date (rejects 2026-02-30). */
/** The local date `n` days after `iso` (negative goes back). */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return localIsoDate(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + n));
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return d <= daysInMonth(y, m);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Reads ?month=YYYY-MM, falling back to the month of `today`. */
export function parseMonth(param: string | undefined | null, today: string): MonthRef {
  const m = param ? ISO_MONTH.exec(param) : null;
  if (m) return { year: Number(m[1]), month: Number(m[2]) };
  const [y, mo] = today.split("-").map(Number) as [number, number];
  return { year: y, month: mo };
}

export function shiftMonth(ref: MonthRef, by: number): MonthRef {
  const index = ref.year * 12 + (ref.month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function monthParam(ref: MonthRef): string {
  return `${ref.year}-${pad(ref.month)}`;
}

/**
 * The weeks shown for a month, Sunday first, padded with the days of the
 * months either side so every week has seven days.
 */
export function monthGrid(ref: MonthRef): CalendarDay[][] {
  const first = new Date(Date.UTC(ref.year, ref.month - 1, 1));
  const lead = first.getUTCDay();
  const total = daysInMonth(ref.year, ref.month);
  const cells = Math.ceil((lead + total) / 7) * 7;
  const weeks: CalendarDay[][] = [];
  for (let i = 0; i < cells; i++) {
    const d = new Date(Date.UTC(ref.year, ref.month - 1, 1 - lead + i));
    const day: CalendarDay = {
      date: isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === ref.month - 1,
    };
    if (i % 7 === 0) weeks.push([day]);
    else weeks[weeks.length - 1]?.push(day);
  }
  return weeks;
}

/** The first and last dates shown in a month's grid. */
export function gridRange(ref: MonthRef): { from: string; to: string } {
  const days = monthGrid(ref).flat();
  return { from: days[0]?.date ?? isoDate(ref.year, ref.month, 1), to: days[days.length - 1]?.date ?? isoDate(ref.year, ref.month, 28) };
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split("-").map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

/** "Today", "Tomorrow", "In 5 days", "3 days ago". */
export function relativeDay(from: string, to: string): string {
  const n = daysBetween(from, to);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  return n > 0 ? `In ${n} days` : `${-n} days ago`;
}

/** The Sunday to Saturday week a date falls in. */
export function calendarWeek(date: string): { from: string; to: string } {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const from = addDays(date, -new Date(Date.UTC(y, m - 1, d)).getUTCDay());
  return { from, to: addDays(from, 6) };
}

/** "This week", "Next week", "In 3 weeks", by calendar week (Sunday to Saturday). */
export function relativeWeek(from: string, to: string): string {
  const n = daysBetween(calendarWeek(from).from, calendarWeek(to).from) / 7;
  if (n === 0) return "This week";
  if (n === 1) return "Next week";
  if (n === -1) return "Last week";
  return n > 0 ? `In ${n} weeks` : `${-n} weeks ago`;
}

/** "9:30 AM" from "09:30". */
export function formatTime(time: string | null): string | null {
  if (!time || !ISO_TIME.test(time)) return null;
  const [h, m] = time.split(":").map(Number) as [number, number];
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
}

/** "Tue, Dec 15" from "2026-12-15", without any time-zone shift. */
export function formatDate(date: string, withYear = false): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

export function monthLabel(ref: MonthRef): string {
  return new Date(Date.UTC(ref.year, ref.month - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
}

/** "Dec 2026" from "2026-12-15". */
export function monthYearShort(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
}

/** "Tue" from "2026-12-15". */
export function weekdayShort(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" });
}
