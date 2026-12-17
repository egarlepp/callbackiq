/*
 * The kinds of thing an interviewer shares about themselves in a call, in the
 * order they are shown. Pure, so client components can use it.
 */

export const PERSON_DETAIL_KINDS = ["follow_up", "priorities", "common_ground", "background", "personal"] as const;
export type PersonDetailKind = (typeof PERSON_DETAIL_KINDS)[number];

export const PERSON_DETAIL_LABELS: Record<PersonDetailKind, string> = {
  follow_up: "Follow-up",
  priorities: "Priorities",
  common_ground: "Common ground",
  background: "Background",
  personal: "Personal",
};

/** What each kind means, for hover text. */
export const PERSON_DETAIL_HINTS: Record<PersonDetailKind, string> = {
  follow_up: "Something you promised to send or do for them, or they asked to hear more about",
  priorities: "What they care about or worry about at work, and what they look for in a hire",
  common_ground: "Something you share: a past employer, a place, a tool, someone you both know",
  background: "Their career path and what they did before",
  personal: "Life outside work they chose to share, such as a hobby or a trip",
};

export function isPersonDetailKind(value: unknown): value is PersonDetailKind {
  return typeof value === "string" && (PERSON_DETAIL_KINDS as readonly string[]).includes(value);
}
