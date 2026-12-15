"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { nextSort, parseTableSort, sortParamNames, sortRows, type SortDir, type SortValue } from "@/lib/table/sort";

export interface TableColumn {
  key: string;
  label: ReactNode;
  /** Text for screen readers when the label is an icon or empty, such as "Actions". */
  srLabel?: string;
  /** Defaults to true. Action columns (buttons) should set false. */
  sortable?: boolean;
  thClassName?: string;
  tdClassName?: string;
}

export interface TableRow {
  key: string;
  cells: Record<string, ReactNode>;
  /** What each column sorts by. A column missing here sorts by its cell when the cell is plain text or a number. */
  sort?: Record<string, SortValue>;
  className?: string;
}

function cellSortValue(row: TableRow, key: string): SortValue {
  if (row.sort && key in row.sort) return row.sort[key];
  const cell = row.cells[key];
  return typeof cell === "string" || typeof cell === "number" ? cell : null;
}

/**
 * A list table whose column headers sort it. Rows arrive already rendered
 * (server components can pass forms and links as cells); only the order
 * changes here. The sort is kept in the URL (?<id>Sort=&<id>Dir=) with
 * replaceState, so a reload, a filter or a link back keeps it without a
 * server round trip. A third click on the same header returns to the page's
 * own order.
 */
export function SortableTable({
  id,
  columns,
  rows,
  caption,
  empty,
  wrapClassName = tableWrapClass,
  tableClassName = tableClass,
  headRowClassName,
  thClassName = thClass,
  tdClassName = tdClass,
}: {
  /** Short and unique on the page, such as "q" or "jobs"; names the URL parameters. */
  id: string;
  columns: readonly TableColumn[];
  rows: readonly TableRow[];
  caption?: string;
  /** Shown under the header when there are no rows. */
  empty?: ReactNode;
  wrapClassName?: string;
  tableClassName?: string;
  headRowClassName?: string;
  thClassName?: string;
  tdClassName?: string;
}) {
  const params = useSearchParams();
  const sortableKeys = useMemo(() => columns.filter((c) => c.sortable !== false).map((c) => c.key), [columns]);
  const [sort, setSort] = useState(() => parseTableSort(params, id, sortableKeys));

  const ordered = useMemo(() => (sort ? sortRows(rows, (r) => cellSortValue(r, sort.key), sort.dir) : rows), [rows, sort]);

  const onSort = (key: string) => {
    const next = nextSort(sort, key);
    setSort(next);
    const names = sortParamNames(id);
    const url = new URLSearchParams(window.location.search);
    if (next) {
      url.set(names.sort, next.key);
      url.set(names.dir, next.dir);
    } else {
      url.delete(names.sort);
      url.delete(names.dir);
    }
    const qs = url.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  };

  const ariaSort = (key: string, dir: SortDir | undefined) => (sort?.key === key ? (dir === "asc" ? "ascending" : "descending") : "none");

  return (
    <div className={wrapClassName}>
      <table className={tableClassName}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className={headRowClassName}>
            {columns.map((c) => {
              const canSort = c.sortable !== false;
              const active = sort?.key === c.key;
              const label = c.label || (c.srLabel ? <span className="sr-only">{c.srLabel}</span> : null);
              return (
                <th key={c.key} scope="col" className={`${thClassName} ${c.thClassName ?? ""}`} aria-sort={canSort ? ariaSort(c.key, sort?.dir) : undefined}>
                  {canSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(c.key)}
                      className="inline-flex cursor-pointer items-center gap-1 font-[inherit] text-inherit hover:underline"
                      title={active ? (sort?.dir === "asc" ? "Sorted A to Z, low to high. Click to reverse." : "Sorted Z to A, high to low. Click to clear.") : "Sort by this column"}
                    >
                      {label}
                      {active ? (
                        sort?.dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-50" aria-hidden />
                      )}
                    </button>
                  ) : (
                    label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ordered.map((r) => (
            <tr key={r.key} className={r.className}>
              {columns.map((c) => (
                <td key={c.key} className={`${tdClassName} ${c.tdClassName ?? ""}`}>
                  {r.cells[c.key] ?? null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && empty ? empty : null}
    </div>
  );
}
