"use client";

import { RefreshCw } from "lucide-react";
import { useFormStatus } from "react-dom";

/** The Home calendar's Refresh: an icon button the size of the month arrows that spins while the calendars are read. */
export function CalendarRefreshButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      aria-label={pending ? "Reading your calendars" : "Refresh calendars"}
      title="Read your calendars again and update the days"
      className="grid size-8 place-items-center rounded-md text-[#C9D6E3] hover:bg-navy-line hover:text-white disabled:opacity-70"
    >
      <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
    </button>
  );
}
