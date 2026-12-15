"use client";

import { ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

/**
 * One interview in the job's Interviews table: a numbered summary row that
 * opens a details row (transcript and questions, debrief, edit) beneath it.
 * Closed by default; opens itself when the page is opened at this interview
 * (#round-…, #debrief-…, #transcript-…, #thanks-…) or asked to with `defaultOpen`.
 * The details stay in the page while closed, so a half-typed form survives.
 */
export function RoundRow({
  roundId,
  number,
  label,
  defaultOpen,
  colSpan,
  cells,
  children,
}: {
  roundId: string;
  /** Position in date order, 1 for the earliest. */
  number: number;
  /** The interview's name, for the toggle's accessible label. */
  label: string;
  defaultOpen: boolean;
  /** Columns after the toggle column. */
  colSpan: number;
  cells: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash.slice(1);
      if (hash && hash.endsWith(roundId) && /^(round|debrief|transcript|thanks)-/.test(hash)) setOpen(true);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [roundId]);

  const detailsId = `round-details-${roundId}`;
  return (
    <tbody id={`round-${roundId}`} className="scroll-mt-4 border-t border-line">
      <tr className={`align-top ${open ? "bg-surface-2/60" : ""}`}>
        <td className="py-3 pr-1 pl-3">
          <button title={`${open ? "Close" : "Open"} round ${number}`}
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={detailsId}
            aria-label={`${open ? "Close" : "Open"} interview ${number}, ${label}`}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-sm font-bold text-muted hover:bg-surface-2 hover:text-ink"
          >
            <ChevronRight className={`size-4 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
            {number}
          </button>
        </td>
        {cells}
      </tr>
      <tr id={detailsId} hidden={!open}>
        <td colSpan={colSpan + 1} className="px-5 pt-1 pb-4">
          {children}
        </td>
      </tr>
    </tbody>
  );
}
