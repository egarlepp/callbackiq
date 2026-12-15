/*
 * Sorting shared by every list table in the app (see src/components/sortable-table.tsx).
 * Kept free of React so it can be unit tested.
 */

/** What a cell sorts by. Blank values (null, undefined, "") always go last, whatever the direction. */
export type SortValue = string | number | boolean | null | undefined;
export type SortDir = "asc" | "desc";

const isBlank = (v: SortValue): v is null | undefined | "" => v === null || v === undefined || v === "";

/** Compares two cell values: numbers as numbers, text case-insensitively with numbers inside text in order ("Round 2" before "Round 10"). */
export function compareSortValues(a: SortValue, b: SortValue): number {
  if (typeof a === "boolean") a = a ? 1 : 0;
  if (typeof b === "boolean") b = b ? 1 : 0;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
}

/**
 * Sorts rows by one column. Stable: rows that tie keep the order the page gave
 * them, so the page's own default order breaks ties. Blank values go last in
 * both directions, so "desc" never buries the filled-in rows under empty ones.
 */
export function sortRows<T>(rows: readonly T[], value: (row: T) => SortValue, dir: SortDir): T[] {
  const indexed = rows.map((row, i) => ({ row, i, v: value(row) }));
  indexed.sort((x, y) => {
    const xb = isBlank(x.v);
    const yb = isBlank(y.v);
    if (xb || yb) return xb && yb ? x.i - y.i : xb ? 1 : -1;
    const c = compareSortValues(x.v, y.v);
    return (dir === "desc" ? -c : c) || x.i - y.i;
  });
  return indexed.map((x) => x.row);
}

/** The URL parameter names a table keeps its sort in, so two tables on one page don't clash. */
export function sortParamNames(tableId: string): { sort: string; dir: string } {
  return { sort: `${tableId}Sort`, dir: `${tableId}Dir` };
}

/**
 * Reads a table's sort from the URL. Unknown or unsortable columns fall back
 * to the page's own order (null).
 */
export function parseTableSort(
  params: { get(name: string): string | null },
  tableId: string,
  sortable: readonly string[],
): { key: string; dir: SortDir } | null {
  const names = sortParamNames(tableId);
  const key = params.get(names.sort);
  if (!key || !sortable.includes(key)) return null;
  return { key, dir: params.get(names.dir) === "desc" ? "desc" : "asc" };
}

/** Header click: a new column sorts ascending, the same column flips, and a third click goes back to the page's order. */
export function nextSort(current: { key: string; dir: SortDir } | null, key: string): { key: string; dir: SortDir } | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}
