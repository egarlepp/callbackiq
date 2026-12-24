import type { MockPressure } from "../db/schema";

/** How the interviewer behaves in a mock, as picked before it starts. */
export const INTERVIEWER_STYLES = [
  { value: "none", label: "Questions only", hint: "Asks each question and moves on. No AI calls until the debrief." },
  { value: "standard", label: "Standard", hint: "May ask one follow-up when an answer leaves something out." },
  { value: "probing", label: "Probing", hint: "Pushes back on vague claims and missing numbers, up to twice on one answer." },
  { value: "tough", label: "Tough", hint: "Pushes back like Probing, and cuts in when an answer rambles or runs over." },
] as const satisfies readonly { value: MockPressure | "none"; label: string; hint: string }[];

export type InterviewerStyle = (typeof INTERVIEWER_STYLES)[number]["value"];

/** The mock settings behind a picked style. Anything unknown is no follow-ups. */
export function interviewerStyle(value: string): { followUps: boolean; pressure: MockPressure } {
  return value === "standard" || value === "probing" || value === "tough" ? { followUps: true, pressure: value } : { followUps: false, pressure: "standard" };
}

const THANKS = ["Okay, thank you.", "Got it, thanks.", "Alright, thanks for that.", "Okay. Let me note that down."] as const;

/** Said the moment an answer ends. A few, so they don't all sound the same, and always the same one for one turn. */
export function thanksLine(turn: number): string {
  return THANKS[turn % THANKS.length] ?? THANKS[0];
}
