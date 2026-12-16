"use client";

import { CalendarCheck, CalendarSearch, ChevronDown, MapPin, RefreshCw, Settings, Sparkles, Users, Video } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { InterviewerRows, type KnownPerson } from "@/components/interviewer-rows";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Field, inputClass } from "@/components/ui";
import type { JobInvite } from "@/lib/services/calendar-sync";

/** What the job page knows about the user's calendars, for Book it. */
export interface CalendarPickData {
  connected: boolean;
  /** The feeds have been read since unlock. */
  read: boolean;
  /** Calendars whose last read failed, by name. */
  failing: string[];
  invites: JobInvite[];
}

/** Invites shown before "Show more". */
const FIRST = 6;

/**
 * Book it, from the calendar: pick an invite and the round takes its date and
 * time; its invitees come in as interviewers (with their role when they are
 * already one of the company's people) and can be edited before booking.
 */
export function CalendarPick({
  data,
  roles,
  people,
  company,
  book,
  refresh,
}: {
  data: CalendarPickData;
  roles: readonly string[];
  /** The company's people, offered for each interviewer. */
  people: readonly KnownPerson[];
  company: string | null;
  book: (form: FormData) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const [uid, setUid] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const [showAll, setShowAll] = useState(false);

  if (!data.connected) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line-2 p-3 text-sm">
        <CalendarSearch className="size-4 shrink-0 text-accent-text" aria-hidden />
        <span className="min-w-0 flex-1 text-muted">Connect your Google or Outlook calendar to pick the invite instead of typing the date and time.</span>
        <Link title="Add a calendar feed in Settings" href="/settings/calendars" className={buttonClass("secondary")}>
          <Settings aria-hidden />
          Connect a calendar
        </Link>
      </div>
    );
  }

  const refreshButton = (label: string) => (
    <form action={refresh}>
      <SubmitButton title="Read your calendars for invites that match this job" variant="ghost" icon={<RefreshCw />} pending="Reading…">
        {label}
      </SubmitButton>
    </form>
  );

  if (!data.read) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3 text-sm">
        <CalendarSearch className="size-4 shrink-0 text-accent-text" aria-hidden />
        <span className="min-w-0 flex-1 text-muted">Your calendars have not been read since you unlocked.</span>
        {refreshButton("Read my calendars")}
      </div>
    );
  }

  const likely = data.invites.filter((i) => i.likely);
  const others = data.invites.filter((i) => !i.likely);
  const pool = showOthers ? data.invites : likely;
  const visible = showAll ? pool : pool.slice(0, FIRST);
  const picked = data.invites.find((i) => i.uid === uid) ?? null;

  return (
    <div className="space-y-2 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarSearch className="size-4 shrink-0 text-accent-text" aria-hidden />
        <span className="min-w-0 flex-1 text-sm font-bold text-ink">Pick from my calendar</span>
        {refreshButton("Refresh")}
      </div>
      {data.failing.length ? <p className="text-xs text-danger">Could not read {data.failing.join(" and ")}. See Settings, Calendars.</p> : null}
      {visible.length ? (
        <ul className="flex flex-col gap-1.5" aria-label="Calendar invites">
          {visible.map((i) => {
            const on = i.uid === uid;
            return (
              <li key={i.uid}>
                <button title={on ? "Unpick this invite" : "Pick this invite to book the round"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setUid(on ? null : i.uid)}
                  className={`w-full rounded-md border px-3 py-2 text-left text-sm ${on ? "border-accent bg-accent/10" : "border-line hover:bg-surface-2"}`}
                >
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span className="font-bold text-ink">{i.summary || "Untitled event"}</span>
                    {i.match ? (
                      <span title={`Why: ${i.match}`} className="inline-flex items-center gap-1 rounded-full bg-people-soft px-2 py-0.5 text-[11px] font-bold text-people">
                        <Sparkles className="size-3" aria-hidden />
                        Looks like this job
                      </span>
                    ) : null}
                    {i.past ? <span className="text-[11px] font-bold text-muted uppercase">Past</span> : null}
                  </span>
                  <span className="block text-[13px] text-ink">
                    {i.when}
                    {i.allDay ? " (all day)" : ""}
                    {i.minutes ? `, ${i.minutes} min` : ""}
                    {i.theirTime ? <span className="text-muted"> · {i.theirTime} their time</span> : null}
                    <span className="text-muted"> · {i.feedName}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-muted">
                    {i.interviewers.length ? (
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3" aria-hidden />
                        {i.interviewers.map((p) => p.name).join(", ")}
                      </span>
                    ) : null}
                    {i.meetingUrl ? (
                      <span className="inline-flex items-center gap-1">
                        <Video className="size-3" aria-hidden />
                        Meeting link
                      </span>
                    ) : i.location ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3" aria-hidden />
                        {i.location}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          No invites {showOthers ? "" : "that look like interviews "}coming up or from the past four weeks that are not already on a job. A just-booked invite can take a while to reach the feed.
        </p>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {pool.length > FIRST && !showAll ? (
          <button title="Show every matching invite" type="button" onClick={() => setShowAll(true)} className="inline-flex items-center gap-1 text-sm font-bold text-accent-text">
            <ChevronDown className="size-4" aria-hidden />
            Show {pool.length - FIRST} more
          </button>
        ) : null}
        {others.length && !showOthers ? (
          <button title="Show invites that do not look like this job" type="button" onClick={() => setShowOthers(true)} className="inline-flex items-center gap-1 text-sm font-bold text-accent-text">
            <ChevronDown className="size-4" aria-hidden />
            Show {others.length} other {others.length === 1 ? "event" : "events"}
          </button>
        ) : null}
      </div>
      {picked ? (
        <form action={book} className="space-y-3 border-t border-line pt-3">
          <input type="hidden" name="uid" value={picked.uid} />
          <p className="text-sm">
            Books it for <span className="font-bold">{picked.when}</span>, from the invite. If the invite moves or is cancelled, the interview follows it and is flagged.
          </p>
          <InterviewerRows key={picked.uid} initial={picked.interviewers.map((p) => ({ name: p.name, role: p.role }))} roles={roles} people={people} company={company} />
          <Field label="Notes for the interview" hint="optional">
            <input name="bookingNotes" maxLength={4000} className={inputClass} />
          </Field>
          <SubmitButton title="Book this round with the picked invite's date, time and people" icon={<CalendarCheck />} pending="Booking…">
            Book from this invite
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
