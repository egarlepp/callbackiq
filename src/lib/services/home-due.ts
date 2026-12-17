import type { CatchUp } from "./agenda";
import type { CalendarEvent } from "./jobs";

/*
 * Home's Prove column (what is owed across all jobs): the catch-up items from homeAgenda, one
 * row per thing to write or do, in the order they matter. It reads the same
 * agenda the rest of Home does, so it can't disagree with it, and it ignores
 * the job chips on purpose.
 */

/** Rows shown under the top item before the card links to the rest. */
export const DUE_MORE_LIMIT = 3;

export type DueKind = "debrief" | "thanks" | "prep";

export interface DueItem {
  kind: DueKind;
  event: CalendarEvent;
  /** Thank-you notes are written from the debrief, so they wait for it. */
  afterDebrief: boolean;
  /** Prep only: step titles past due, then steps due now. */
  overdue: string[];
  dueNow: string[];
}

/**
 * Debriefs first (newest interview first, while it is fresh), then thank-you
 * notes, then late prep (overdue before due-now, soonest interview first).
 */
export function dueAcrossJobs(catchUp: readonly CatchUp[]): DueItem[] {
  const debriefs: DueItem[] = [];
  const thanks: DueItem[] = [];
  const overduePrep: DueItem[] = [];
  const nowPrep: DueItem[] = [];
  for (const item of catchUp) {
    if (item.kind === "followUp") {
      const base = { event: item.event, overdue: [], dueNow: [] };
      if (item.needsDebrief)
        debriefs.push({ ...base, kind: "debrief", afterDebrief: false });
      if (item.needsThankYou)
        thanks.push({
          ...base,
          kind: "thanks",
          afterDebrief: item.needsDebrief,
        });
      continue;
    }
    const prep: DueItem = {
      kind: "prep",
      event: item.event,
      afterDebrief: false,
      overdue: item.overdue,
      dueNow: item.dueNow,
    };
    (item.overdue.length ? overduePrep : nowPrep).push(prep);
  }
  // A thank-you that can be written now comes before one still waiting on its debrief.
  thanks.sort((a, b) => Number(a.afterDebrief) - Number(b.afterDebrief));
  return [...debriefs, ...thanks, ...overduePrep, ...nowPrep];
}
