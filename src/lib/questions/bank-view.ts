/*
 * How the Question bank page reads its URL: which page, how many rows, how
 * the list is grouped, the extra list filters the left rail sets, and the
 * query a saved view keeps. Kept free of React and the database so it can be
 * unit tested.
 */

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 10;

/** What the list can be grouped by, in the order the Group by menu offers them. */
export const GROUP_BY = {
  category: "Category",
  type: "Type",
  theme: "Theme",
  company: "Company",
  job: "Job",
  round: "Round",
  askedBy: "Asked by",
  region: "Region",
  status: "Status",
  prep: "Prep",
} as const;
export type GroupBy = keyof typeof GROUP_BY;
/** What the Group toggle turns on when no grouping was picked before. */
export const DEFAULT_GROUP_BY: GroupBy = "category";

export function parsePageSize(value: string | undefined): PageSize {
  const n = Number(value);
  return PAGE_SIZES.find((s) => s === n) ?? DEFAULT_PAGE_SIZE;
}

/** A 1-based page number; anything unreadable is page 1. Clamped to the last page by paginate. */
export function parsePage(value: string | undefined): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function parseGroupBy(value: string | undefined): GroupBy | null {
  return value && value in GROUP_BY ? (value as GroupBy) : null;
}

export interface Paged<T> {
  items: T[];
  /** The page shown, after clamping to the pages there are. */
  page: number;
  pages: number;
  total: number;
  /** 1-based position of the first and last row shown; 0 when the list is empty. */
  from: number;
  to: number;
}

/** One page of a list. A page past the end shows the last page, so a filter that shrinks the list never shows an empty page. */
export function paginate<T>(items: readonly T[], page: number, size: number): Paged<T> {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * size;
  const slice = items.slice(start, start + size);
  return { items: slice, page: current, pages, total, from: total ? start + 1 : 0, to: start + slice.length };
}

/**
 * The page numbers a pager shows: always the first and last, the current
 * page and its neighbors, with "gap" where pages are skipped.
 * 13 pages on page 6: 1 … 5 6 7 … 13.
 */
export function pageWindow(page: number, pages: number): (number | "gap")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const wanted = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  if (page <= 3) for (const n of [2, 3, 4]) wanted.add(n);
  if (page >= pages - 2) for (const n of [pages - 3, pages - 2, pages - 1]) wanted.add(n);
  const sorted = [...wanted].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  sorted.forEach((n, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && n - prev > 1) out.push("gap");
    out.push(n);
  });
  return out;
}

/** Where a row sits when the list is grouped. `filter` is the URL parameter and value that show only this group, when there is one. */
export interface GroupKey {
  key: string;
  label: string;
  filter?: { param: string; value: string };
}

/** The key rows with nothing to group by get; that group always comes last. */
export const NO_GROUP = "\u0000none";

export interface GroupedRow<T> {
  row: T;
  group: GroupKey;
  /** True for the first row of its group in the whole list (not just on this page). */
  first: boolean;
}

/**
 * Puts rows in groups, groups in label order (the empty group last), and
 * keeps the rows' own order inside each group, so the table's sort applies
 * within a group. A row lands in one group only (its first value), so ticking
 * a group never ticks a question twice.
 */
export function groupRows<T>(rows: readonly T[], keyOf: (row: T) => GroupKey): GroupedRow<T>[] {
  const groups = new Map<string, { group: GroupKey; rows: T[] }>();
  for (const row of rows) {
    const group = keyOf(row);
    const entry = groups.get(group.key);
    if (entry) entry.rows.push(row);
    else groups.set(group.key, { group, rows: [row] });
  }
  const ordered = [...groups.values()].sort((a, b) => {
    if (a.group.key === NO_GROUP || b.group.key === NO_GROUP) return a.group.key === NO_GROUP ? 1 : -1;
    return a.group.label.localeCompare(b.group.label, undefined, { sensitivity: "base", numeric: true });
  });
  return ordered.flatMap(({ group, rows: list }) => list.map((row, i) => ({ row, group, first: i === 0 })));
}

/** How many rows each group holds, by group key. */
export function groupSizes<T>(grouped: readonly GroupedRow<T>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of grouped) out.set(g.group.key, (out.get(g.group.key) ?? 0) + 1);
  return out;
}

/** The list filters the left rail adds on top of listQuestions' own. */
export interface RailFilters {
  /** "no": nothing to read under Answers yet; "yes": something there. */
  answered?: "yes" | "no";
  /** Asked at least this many times. */
  minAsked?: number;
  /** Added in the last this many days. */
  recentDays?: number;
}

export function parseRailFilters(params: { answered?: string; asked?: string; recent?: string }): RailFilters {
  const minAsked = Number.parseInt(params.asked ?? "", 10);
  const recentDays = Number.parseInt(params.recent ?? "", 10);
  return {
    answered: params.answered === "no" || params.answered === "yes" ? params.answered : undefined,
    minAsked: Number.isFinite(minAsked) && minAsked > 1 ? minAsked : undefined,
    recentDays: Number.isFinite(recentDays) && recentDays > 0 ? recentDays : undefined,
  };
}

export function matchesRailFilters(
  row: { id: string; timesAsked: number; addedAt: Date },
  filters: RailFilters,
  hasAnswer: (id: string) => boolean,
  now: Date = new Date(),
): boolean {
  if (filters.answered && hasAnswer(row.id) !== (filters.answered === "yes")) return false;
  if (filters.minAsked && row.timesAsked < filters.minAsked) return false;
  if (filters.recentDays && now.getTime() - row.addedAt.getTime() > filters.recentDays * 86_400_000) return false;
  return true;
}

/** Every URL parameter that filters the list. Clear all removes these and keeps the view (sort, grouping, rows per page). */
export const FILTER_PARAMS = [
  "q",
  "category",
  "cat",
  "company",
  "role",
  "interviewer",
  "status",
  "theme",
  "round",
  "region",
  "prep",
  "detail",
  "tailor",
  "pair",
  "answered",
  "asked",
  "recent",
] as const;

/** How the list is shown, apart from what it shows. */
export const VIEW_PARAMS = ["qSort", "qDir", "group", "size"] as const;

const SAVED_PARAMS = new Set<string>([...FILTER_PARAMS, ...VIEW_PARAMS]);

/**
 * The query a saved view keeps: filters, sort, grouping and rows per page, in
 * a fixed order. Never the page number, an open question or a result banner,
 * so opening a saved view always starts at the top of the list.
 */
export function savedViewQuery(params: Iterable<[string, string]>): string {
  const kept = [...params].filter(([k, v]) => SAVED_PARAMS.has(k) && v.trim() !== "").sort(([a], [b]) => a.localeCompare(b));
  return new URLSearchParams(kept).toString();
}

/**
 * Whether a question has anything to read under Answers: an answer of your
 * own, a best answer, an AI answer, or an answer given to it together with
 * other questions and saved under one of them.
 */
export function hasAnyAnswer(
  questionId: string,
  answers: { mine: readonly unknown[]; best: readonly unknown[]; ai: readonly unknown[] },
  togetherGroups: readonly { answers: readonly { questionId: string }[] }[] | undefined,
): boolean {
  if (answers.mine.length || answers.best.length || answers.ai.length) return true;
  return (togetherGroups ?? []).some((g) => g.answers.some((a) => a.questionId !== questionId));
}
