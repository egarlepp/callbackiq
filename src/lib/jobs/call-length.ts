/*
 * How long an interview call is booked for. It comes from the calendar
 * invite or is typed where the date and time are set; without either, the
 * run of show's total stands in. Time past it is over time.
 */

/** The range a call length may take, in minutes. */
export const CALL_MINUTES = { min: 5, max: 480 } as const;

/** Where a call's length came from. */
export type CallLengthSource = "invite" | "set" | "plan";

export interface CallLength {
  minutes: number;
  source: CallLengthSource;
}

/** The length to measure over time against: the booked one, else the plan's total; null with neither. */
export function callLengthOf(booked: number | null, fromInvite: boolean, planMinutes: number): CallLength | null {
  if (booked !== null && booked > 0) return { minutes: booked, source: fromInvite ? "invite" : "set" };
  return planMinutes > 0 ? { minutes: planMinutes, source: "plan" } : null;
}

/** "the 60-min slot on your calendar invite", for a sentence about the call. */
export function callLengthPhrase(call: CallLength): string {
  if (call.source === "invite") return `the ${call.minutes}-min slot on your calendar invite`;
  if (call.source === "set") return `the ${call.minutes}-min length you set for the call`;
  return `your plan's ${call.minutes}-min total (set a length on the interview to use the real slot)`;
}
