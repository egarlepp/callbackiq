"use client";

import { ChevronRight } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";

/**
 * Fold-out panels under a SortableTable row that use the table's full width
 * (Answers, Edit theme...). The toggle sits in a cell; the panel opens as a
 * row of its own under it. SortableTable owns which panels are open and
 * provides them here, so server-rendered cells can hold a client toggle.
 */
interface RowPanelsState {
  isOpen: (rowKey: string, panelKey: string) => boolean;
  toggle: (rowKey: string, panelKey: string) => void;
  /** The table's id, to give each panel a unique element id. */
  tableId: string;
}

export const RowPanelsContext = createContext<RowPanelsState | null>(null);

export const rowPanelId = (tableId: string, rowKey: string, panelKey: string) => `${tableId}-${rowKey}-${panelKey}`;

/** The button in a cell that opens or closes one of its row's panels. */
export function RowPanelToggle({ rowKey, panelKey, children, title }: { rowKey: string; panelKey: string; children: ReactNode; title: string }) {
  const ctx = useContext(RowPanelsContext);
  if (!ctx) return null;
  const open = ctx.isOpen(rowKey, panelKey);
  return (
    <button
      type="button"
      title={title}
      aria-expanded={open}
      aria-controls={rowPanelId(ctx.tableId, rowKey, panelKey)}
      onClick={() => ctx.toggle(rowKey, panelKey)}
      className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent-text hover:underline"
    >
      <ChevronRight aria-hidden className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
      {children}
    </button>
  );
}
