"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useMemo, useState, type ReactNode } from "react";
import { RowPanelsContext, rowPanelId } from "@/components/row-panels";
import { HoverInfo, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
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
  /** Hover text that explains the column, shown under the header (and on keyboard focus). */
  hint?: ReactNode;
  /** Which edge the hint lines up with; use "right" for columns near the right of the table. */
  hintAlign?: "left" | "right";
}

export interface TableRow {
  key: string;
  cells: Record<string, ReactNode>;
  /** What each column sorts by. A column missing here sorts by its cell when the cell is plain text or a number. */
  sort?: Record<string, SortValue>;
  className?: string;
  /**
   * Fold-out panels shown as full-width rows under this row, opened by a
   * RowPanelToggle in one of its cells. A panel keeps to the visible width
   * of the table when the table scrolls sideways.
   */
  panels?: readonly { key: string; content: ReactNode; defaultOpen?: boolean }[];
  /** A full-width row shown above this one, such as a group heading. */
  before?: ReactNode;
}

const panelKey = (rowKey: string, key: string) => `${rowKey}\u0000${key}`;

/** Zebra stripes by position, for tables with panel rows (which would throw nth-child striping off). */
const STRIPE = ["", "bg-surface-2"] as const;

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
  serverSort = false,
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
  /**
   * The page sorts the rows itself (it shows one page of a longer list, so the
   * sort has to cover rows not sent here). A header click then loads the page
   * again with the new sort, back on its first page, instead of reordering
   * the rows in the browser.
   */
  serverSort?: boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const sortableKeys = useMemo(() => columns.filter((c) => c.sortable !== false).map((c) => c.key), [columns]);
  const [localSort, setSort] = useState(() => parseTableSort(params, id, sortableKeys));
  // Server-sorted tables read the URL every render: a saved view or a Back link can change the sort without a remount.
  const sort = serverSort ? parseTableSort(params, id, sortableKeys) : localSort;

  const hasPanels = rows.some((r) => r.panels?.length);
  const defaultOpen = useMemo(() => rows.flatMap((r) => (r.panels ?? []).filter((p) => p.defaultOpen).map((p) => panelKey(r.key, p.key))), [rows]);
  // As a string so a fresh rows array with the same open panels counts as unchanged.
  const defaultsSignature = defaultOpen.join("\u0001");
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(defaultOpen));
  // The page can change which panels start open without remounting the table (Show answers
  // is a link to the same page), so a new set of defaults replaces the open panels.
  const [seenDefaults, setSeenDefaults] = useState(defaultsSignature);
  if (seenDefaults !== defaultsSignature) {
    setSeenDefaults(defaultsSignature);
    setOpen(new Set(defaultOpen));
  }
  const toggle = useCallback(
    (rowKey: string, key: string) =>
      setOpen((prev) => {
        const next = new Set(prev);
        const k = panelKey(rowKey, key);
        if (next.has(k)) next.delete(k);
        else next.add(k);
        return next;
      }),
    [],
  );
  const panelsState = useMemo(() => ({ isOpen: (rowKey: string, key: string) => open.has(panelKey(rowKey, key)), toggle, tableId: id }), [open, toggle, id]);

  const ordered = useMemo(() => (sort && !serverSort ? sortRows(rows, (r) => cellSortValue(r, sort.key), sort.dir) : rows), [rows, sort, serverSort]);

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
    if (serverSort) {
      url.delete("page");
      const qs = url.toString();
      router.push(`${window.location.pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
      return;
    }
    const qs = url.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  };

  const ariaSort = (key: string, dir: SortDir | undefined) => (sort?.key === key ? (dir === "asc" ? "ascending" : "descending") : "none");

  const table = (
    <div className={`${wrapClassName} ${hasPanels ? "@container" : ""}`}>
      <table className={hasPanels ? tableClassName.replace(/\S*nth-child\(even\)\S*/g, "") : tableClassName}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className={headRowClassName}>
            {columns.map((c) => {
              const canSort = c.sortable !== false;
              const active = sort?.key === c.key;
              const plain = c.label || (c.srLabel ? <span className="sr-only">{c.srLabel}</span> : null);
              const label = c.hint ? (
                <HoverInfo text={c.hint} align={c.hintAlign} focusable={!canSort}>
                  <span className="underline decoration-dotted decoration-1 underline-offset-4">{plain}</span>
                </HoverInfo>
              ) : (
                plain
              );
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
          {ordered.map((r, i) => {
            const stripe = hasPanels ? STRIPE[i % 2] : "";
            const shown = (r.panels ?? []).filter((p) => open.has(panelKey(r.key, p.key)));
            return (
              <Fragment key={r.key}>
                {r.before ? (
                  <tr className="border-t-0!">
                    <td colSpan={columns.length} className="p-0">
                      {r.before}
                    </td>
                  </tr>
                ) : null}
                <tr className={`${r.className ?? ""} ${stripe}`}>
                  {columns.map((c) => (
                    <td key={c.key} className={`${tdClassName} ${c.tdClassName ?? ""}`}>
                      {r.cells[c.key] ?? null}
                    </td>
                  ))}
                </tr>
                {shown.map((p) => (
                  <tr key={p.key} className={`${stripe} border-t-0!`}>
                    <td colSpan={columns.length} className="px-4 pt-0 pb-4">
                      {/* Sticky and as wide as the visible table, so it stays in view when the table scrolls sideways. */}
                      <div id={rowPanelId(id, r.key, p.key)} className="sticky left-4 w-[calc(100cqw-2rem)]">
                        {p.content}
                      </div>
                    </td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && empty ? empty : null}
    </div>
  );
  return hasPanels ? <RowPanelsContext.Provider value={panelsState}>{table}</RowPanelsContext.Provider> : table;
}
