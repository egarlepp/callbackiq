import { dueDate, offsetLabel, PREP_GROUP_LABELS, PREP_SOURCE_LABELS, type PrepStepView } from "./prep";

/*
 * The prep steps laid out as a board: one column per day counting back from
 * the interview, everything five or more days out in the first column and the
 * day itself with what follows it in the last. Pure, so the page and the tests
 * read the same columns.
 */

/** Offsets at or above this share the first column. */
export const BOARD_EARLY_DAYS = 5;

export type BoardColumnKey = "early" | "d4" | "d3" | "d2" | "d1" | "day";
const ORDER: readonly BoardColumnKey[] = ["early", "d4", "d3", "d2", "d1", "day"];

export function boardColumnKey(offsetDays: number): BoardColumnKey {
  if (offsetDays >= BOARD_EARLY_DAYS) return "early";
  if (offsetDays <= 0) return "day";
  return `d${offsetDays}` as BoardColumnKey;
}

/** What a step counts as in the board's filter: who wrote it, or the set it belongs to. */
export type BoardFilterKey = "kind" | "document" | "yours" | "every" | "job";
export const BOARD_FILTERS: readonly BoardFilterKey[] = ["kind", "document", "yours", "every", "job"];
export const BOARD_FILTER_LABELS: Record<BoardFilterKey, string> = {
  ...PREP_SOURCE_LABELS,
  every: PREP_GROUP_LABELS.every,
  job: "Whole job",
};

export function boardFilterKey(step: Pick<PrepStepView, "source" | "group">): BoardFilterKey {
  if (step.source) return step.source;
  return step.group === "round" ? "kind" : step.group;
}

export interface BoardColumn {
  key: BoardColumnKey;
  label: string;
  /** The column's day, for a column that is one day; the interview's day for the last one. Null for the first. */
  date: string | null;
  /** Today falls in this column. */
  today: boolean;
  steps: PrepStepView[];
  done: number;
  /** It has steps and every one is ticked. */
  complete: boolean;
}

function columnLabel(key: BoardColumnKey, steps: readonly PrepStepView[]): string {
  const offsets = [...new Set(steps.map((s) => s.offsetDays))];
  if (offsets.length === 1) return offsetLabel(offsets[0] as number);
  if (key === "early") return `${BOARD_EARLY_DAYS}+ days before`;
  if (key === "day") return offsets.every((o) => o < 0) ? "After the interview" : "Day of and after";
  return offsetLabel(Number(key.slice(1)));
}

/**
 * The columns that have steps, in order. `today` and the interview's date
 * decide which one is today's; when today's column has no steps, none is
 * marked.
 */
export function prepBoard(steps: readonly PrepStepView[], today: string, roundDate: string): BoardColumn[] {
  const daysOut = Math.round((Date.parse(`${roundDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const todayKey = boardColumnKey(daysOut);
  return ORDER.flatMap((key) => {
    const mine = steps.filter((s) => boardColumnKey(s.offsetDays) === key);
    if (!mine.length) return [];
    const done = mine.filter((s) => s.done).length;
    const date = key === "early" ? null : key === "day" ? roundDate : dueDate(roundDate, Number(key.slice(1)));
    return [{ key, label: columnLabel(key, mine), date, today: key === todayKey, steps: mine, done, complete: done === mine.length }];
  });
}

/** The filter pills worth showing: each kind of step on the list with its count. */
export function boardFilters(steps: readonly PrepStepView[]): { key: BoardFilterKey; label: string; count: number }[] {
  return BOARD_FILTERS.map((key) => ({ key, label: BOARD_FILTER_LABELS[key], count: steps.filter((s) => boardFilterKey(s) === key).length })).filter((f) => f.count > 0);
}

export interface DoNow {
  step: PrepStepView;
  /** Its date has come (or passed), so it is due now and not just next in line. */
  due: boolean;
  then: PrepStepView | null;
}

/** The open step to do first, by date and then by its place on the list, and the one after it. */
export function doNow(steps: readonly PrepStepView[], today: string): DoNow | null {
  const open = steps.map((s, i) => ({ s, i })).filter(({ s }) => !s.done);
  open.sort((a, b) => a.s.dueDate.localeCompare(b.s.dueDate) || a.i - b.i);
  const first = open[0]?.s;
  if (!first) return null;
  return { step: first, due: first.overdue || first.dueNow || first.dueDate <= today, then: open[1]?.s ?? null };
}
