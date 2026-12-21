"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

/** A list row that opens in place: what it says, its buttons beside it, and the details at the row's full width below. */
export function ExpandRow({ head, actions, children, label }: { head: ReactNode; actions?: ReactNode; children?: ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 sm:flex-nowrap">
        {children ? (
          <button
            type="button"
            title={open ? `Hide the details of ${label}` : `Show what ${label} is based on`}
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
            className="flex min-w-0 flex-1 items-start gap-2 text-left"
          >
            <Chevron className="mt-1 size-4 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">{head}</span>
          </button>
        ) : (
          <div className="min-w-0 flex-1 pl-6">{head}</div>
        )}
        {actions}
      </div>
      {/* Hidden rather than removed, so a number typed here is still sent by the Add button beside the row. */}
      {children ? (
        <div id={id} hidden={!open} className="mt-3 sm:ml-6">
          {children}
        </div>
      ) : null}
    </div>
  );
}
