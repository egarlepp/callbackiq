/*
 * Sorting for the job page's Interviews table. Read from ?isort=&idir= so the
 * column headers are plain links and the page needs no client code to sort.
 */

export const INTERVIEW_SORTS = ["number", "when", "name", "people", "status"] as const;
export type InterviewSort = (typeof INTERVIEW_SORTS)[number];
export type SortDir = "asc" | "desc";

export interface SortableRound {
  id: string;
  name: string;
  date: string;
  time: string | null;
  /** Interviewer names in display order. */
  interviewers: readonly string[];
  debriefed: boolean;
}

/** Number and date read newest first unless asked otherwise; text columns read A to Z. */
const DEFAULT_DIR: Record<InterviewSort, SortDir> = { number: "desc", when: "desc", name: "asc", people: "asc", status: "asc" };

export function parseInterviewSort(sort: string | undefined, dir: string | undefined): { sort: InterviewSort; dir: SortDir } {
  const s = (INTERVIEW_SORTS as readonly string[]).includes(sort ?? "") ? (sort as InterviewSort) : "number";
  return { sort: s, dir: dir === "desc" || dir === "asc" ? dir : DEFAULT_DIR[s] };
}

/** The direction a header link asks for: the other way when its column is active, else that column's default. */
export function nextSortDir(col: InterviewSort, current: { sort: InterviewSort; dir: SortDir }): SortDir {
  if (current.sort === col) return current.dir === "asc" ? "desc" : "asc";
  return DEFAULT_DIR[col];
}

const when = (r: SortableRound) => `${r.date} ${r.time ?? ""}`;

/** Upcoming first, then past interviews still to debrief, then debriefed ones. */
const statusRank = (r: SortableRound, today: string) => (r.date >= today ? 0 : r.debriefed ? 2 : 1);

/**
 * Numbers interviews in date order (1 is the earliest; the number stays with
 * the interview whatever the sort), then sorts them by the chosen column.
 */
export function sortInterviews<T extends SortableRound>(rounds: readonly T[], sort: InterviewSort, dir: SortDir, today: string): { round: T; number: number }[] {
  const numbered = [...rounds]
    .sort((a, b) => when(a).localeCompare(when(b)) || a.name.localeCompare(b.name))
    .map((round, i) => ({ round, number: i + 1 }));
  const cmp = (a: { round: T; number: number }, b: { round: T; number: number }): number => {
    switch (sort) {
      case "number":
      case "when":
        return a.number - b.number;
      case "name":
        return a.round.name.localeCompare(b.round.name, undefined, { sensitivity: "base" }) || a.number - b.number;
      case "people":
        return (a.round.interviewers[0] ?? "￿").localeCompare(b.round.interviewers[0] ?? "￿", undefined, { sensitivity: "base" }) || a.number - b.number;
      case "status":
        return statusRank(a.round, today) - statusRank(b.round, today) || a.number - b.number;
    }
  };
  const sorted = numbered.sort(cmp);
  return dir === "desc" ? sorted.reverse() : sorted;
}
