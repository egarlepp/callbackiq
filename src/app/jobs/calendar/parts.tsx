import { CalendarCheck, CalendarClock, ChevronLeft, ChevronRight, EyeOff, MapPin, Sparkles, Users, Video } from "lucide-react";
import Link from "next/link";
import { CompanyBadge } from "@/components/company-badge";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Chip } from "@/components/ui";
import { formatDate, formatTime, monthGrid, monthLabel, monthParam, shiftMonth, type MonthRef } from "@/lib/jobs/calendar";
import type { CandidateEvent, JobChoice } from "@/lib/services/calendar-sync";
import type { CalendarEvent } from "@/lib/services/jobs";
import { assignEventAction, hideInviteAction } from "./actions";
import { AssignForm } from "./assign-form";

/*
 * Pieces of the Calendar invites page: the invite rows with their one-click
 * Add, the selected invite's details, the small month picker and the full
 * Week and Month calendars. All server-rendered; links change the query string.
 */

/** Builds this page's links from its current query. */
export type HrefFor = (patch: Record<string, string | null>) => string;

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function DateTile({ date }: { date: string }) {
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  return (
    <div className="w-12 shrink-0 rounded-lg border border-line bg-surface-2 py-1 text-center" aria-hidden>
      <div className="text-[10px] font-extrabold tracking-wider text-danger">{MONTHS[m - 1]}</div>
      <div className="text-lg leading-tight font-extrabold text-ink">{d}</div>
      <div className="text-[10px] font-semibold text-muted">{formatDate(date).slice(0, 3)}</div>
    </div>
  );
}

const timeLabel = (c: CandidateEvent) => (c.allDay ? "All day" : (formatTime(c.time) ?? ""));

/** The suggested job and round, with an Add that saves them as they are. */
function QuickAdd({ c, job, view, hrefFor }: { c: CandidateEvent; job: JobChoice; view: string; hrefFor: HrefFor | null }) {
  const step = c.suggestedStep;
  return (
    <form action={assignEventAction} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5">
      <input type="hidden" name="uid" value={c.uid} />
      <input type="hidden" name="view" value={view} />
      <input type="hidden" name="roleId" value={job.roleId} />
      <input type="hidden" name="stepId" value={step?.id ?? ""} />
      <input type="hidden" name="roundName" value={c.roundName} />
      <input type="hidden" name="interviewers" value={c.interviewers.join(", ")} />
      <CompanyBadge look={job.look} size="xs" />
      <span className="min-w-0 flex-1 text-[13px]">
        <span className="font-bold text-ink">{job.company ?? job.label}</span>
        <span className="text-muted"> · {step ? step.label : `new round: ${c.roundName}`}</span>
      </span>
      <SubmitButton title={`Add this invite to ${job.label}, ${step ? step.label : `as a new round named ${c.roundName}`}`} icon={<CalendarCheck />} pending="Adding…">
        Add
      </SubmitButton>
      {hrefFor ? (
        <Link href={hrefFor({ uid: c.uid })} title="Open the full form to change the job, round or interviewers first" className={buttonClass("ghost")}>
          Review
        </Link>
      ) : null}
    </form>
  );
}

export function InviteRow({ c, selected, jobs, view, hrefFor }: { c: CandidateEvent; selected: boolean; jobs: readonly JobChoice[]; view: string; hrefFor: HrefFor }) {
  const job = c.suggestion ? jobs.find((j) => j.roleId === c.suggestion?.roleId) : undefined;
  return (
    <li className={`flex gap-3 border-t border-line px-4 py-3 ${selected ? "bg-accent/10 shadow-[inset_3px_0_0_var(--accent)]" : ""}`}>
      <DateTile date={c.date} />
      <div className="min-w-0 flex-1">
        <Link href={hrefFor({ uid: c.uid })} title="Show this invite's details and the full form" className="font-bold text-ink hover:underline">
          {c.summary || "Untitled event"}
        </Link>
        <p className="text-[13px]">
          <span className="font-bold text-ink">{timeLabel(c)}</span>
          {c.theirTime ? <span className="text-muted"> · {c.theirTime} their time</span> : null}
          <span className="text-muted"> · {c.invited.slice(0, 2).join(", ") || c.feedName}</span>
          {c.meetingUrl ? <Video className="ml-1.5 inline size-3.5 text-muted" aria-label="Meeting link included" /> : null}
        </p>
        {c.dismissed ? (
          <form action={hideInviteAction} className="mt-1.5 flex items-center gap-2">
            <input type="hidden" name="uid" value={c.uid} />
            <input type="hidden" name="view" value={view} />
            <input type="hidden" name="hide" value="0" />
            <Chip>Not an interview</Chip>
            <SubmitButton title="List this invite again" variant="ghost" pending="Saving…">
              Show again
            </SubmitButton>
          </form>
        ) : job ? (
          <QuickAdd c={c} job={job} view={view} hrefFor={hrefFor} />
        ) : c.likely ? (
          <div className="mt-1.5">
            <Chip tone="product">No job match · pick one in the details</Chip>
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** The selected invite: what it is, why it is listed, and the full form. */
export function InviteDetail({ c, jobs, view }: { c: CandidateEvent; jobs: readonly JobChoice[]; view: string }) {
  const job = c.suggestion ? jobs.find((j) => j.roleId === c.suggestion?.roleId) : undefined;
  const end = c.time && c.minutes ? endTime(c.time, c.minutes) : null;
  return (
    <div>
      <div className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          {job ? <CompanyBadge look={job.look} size="sm" /> : null}
          {c.dismissed ? <Chip>Not an interview</Chip> : job ? (
            <Chip tone="people">
              <Sparkles className="mr-1 inline size-3" aria-hidden />
              Suggested match
            </Chip>
          ) : (
            <Chip tone="product">No job match</Chip>
          )}
          {c.past ? <Chip>Earlier</Chip> : null}
        </div>
        <h2 className="mt-3 text-lg font-bold text-ink">{c.summary || "Untitled event"}</h2>
        <p className="text-sm font-semibold text-ink">
          {formatDate(c.date, true)} · {c.allDay ? "All day" : `${formatTime(c.time)}${end ? `–${formatTime(end)}` : ""}`}
          {c.theirTime ? <span className="font-normal text-muted"> · {c.theirTime} their time</span> : null}
        </p>
        <div className="mt-2 flex flex-col gap-1 text-[13px] text-muted">
          {c.invited.length ? (
            <span className="inline-flex items-center gap-1.5">
              <Users className="size-3.5 shrink-0" aria-hidden />
              {c.invited.join(", ")}
            </span>
          ) : null}
          {c.meetingUrl ? (
            <span className="inline-flex items-center gap-1.5">
              <Video className="size-3.5 shrink-0" aria-hidden />
              Meeting link included
            </span>
          ) : c.location ? (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              {c.location}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="size-3.5 shrink-0" aria-hidden />
            {c.feedName}
          </span>
        </div>
        {c.reasons.length ? (
          <p className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[13px]">
            <span className="font-bold text-ink">Why it is listed:</span> {c.reasons.join("; ")}.
          </p>
        ) : null}
        {job && !c.dismissed ? (
          <div className="mt-3">
            <QuickAdd c={c} job={job} view={view} hrefFor={null} />
          </div>
        ) : null}
      </div>
      <div id="invite-form" className="px-5 py-4">
        {job && !c.dismissed ? <p className="mb-3 text-sm font-bold text-muted">Or change it before adding</p> : null}
        <AssignForm
          key={c.uid}
          action={assignEventAction}
          uid={c.uid}
          jobs={jobs}
          suggestedRoleId={c.suggestion?.roleId ?? null}
          suggestedStepId={c.suggestedStep?.id ?? null}
          roundName={c.roundName}
          interviewers={c.interviewers}
          view={view}
        />
        {c.dismissed ? null : (
          <form action={hideInviteAction} className="mt-3">
            <input type="hidden" name="uid" value={c.uid} />
            <input type="hidden" name="view" value={view} />
            <input type="hidden" name="hide" value="1" />
            <SubmitButton title="Hide this event from the invites list, Home and the pickers; Show other events brings it back" variant="ghost" icon={<EyeOff />} pending="Hiding…">
              Not an interview
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}

// ── Dates ───────────────────────────────────────────────────────────────────

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** The Sunday on or before a date. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return addDays(date, -new Date(Date.UTC(y, m - 1, d)).getUTCDay());
}

function endTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

// ── Small month picker (List view) ──────────────────────────────────────────

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

export function MonthPicker({
  month,
  today,
  invites,
  booked,
  selectedDay,
  hrefFor,
}: {
  month: MonthRef;
  today: string;
  /** Dates with invites to add. */
  invites: ReadonlySet<string>;
  /** Dates with interviews already on a job. */
  booked: ReadonlySet<string>;
  selectedDay: string | null;
  hrefFor: HrefFor;
}) {
  const nav = "grid size-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-ink";
  return (
    <div className="px-4 pb-4">
      <div className="mb-2 flex items-center justify-between">
        <Link href={hrefFor({ month: monthParam(shiftMonth(month, -1)) })} title="Show the previous month" className={nav}>
          <ChevronLeft className="size-4" aria-hidden />
        </Link>
        <span className="font-bold text-ink">{monthLabel(month)}</span>
        <Link href={hrefFor({ month: monthParam(shiftMonth(month, 1)) })} title="Show the next month" className={nav}>
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      <table className="w-full table-fixed border-collapse text-center text-[13px]">
        <thead>
          <tr>
            {WEEKDAYS.map((d, i) => (
              <th key={i} className="pb-1 text-[11px] font-bold text-muted">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week, wi) => (
            <tr key={wi}>
              {week.map((d) => {
                const has = invites.has(d.date);
                const on = booked.has(d.date);
                const cls = [
                  "mx-auto grid size-8 place-items-center rounded-full font-semibold",
                  d.date === selectedDay ? "bg-accent text-on-accent" : d.date === today ? "bg-ink text-bg" : on ? "bg-people-soft text-people" : !d.inMonth ? "text-line-2" : "text-ink",
                  has && d.date !== selectedDay ? "outline-2 outline-dashed -outline-offset-2 outline-accent" : "",
                ].join(" ");
                const label = `${formatDate(d.date)}${has ? ", invites to add" : ""}${on ? ", interview on a job" : ""}`;
                return (
                  <td key={d.date} className="py-0.5">
                    {has || on ? (
                      <Link href={hrefFor({ day: d.date === selectedDay ? null : d.date, uid: null })} title={d.date === selectedDay ? "Show every day again" : `Show only ${label}`} className={cls}>
                        {d.day}
                      </Link>
                    ) : (
                      <span className={cls}>{d.day}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <CalendarLegend />
    </div>
  );
}

export function CalendarLegend({ other = false }: { other?: boolean }) {
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-full outline-2 outline-dashed -outline-offset-2 outline-accent" aria-hidden />
        Invite to add
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-full border border-people bg-people-soft" aria-hidden />
        On a job
      </span>
      {other ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-full bg-chip" aria-hidden />
          Other event
        </span>
      ) : null}
    </div>
  );
}

// ── Full calendar (Calendar view) ───────────────────────────────────────────

interface GridItem {
  key: string;
  date: string;
  time: string | null;
  minutes: number | null;
  title: string;
  sub: string;
  href: string;
  hover: string;
  kind: "invite" | "booked" | "other";
  selected: boolean;
  /** One-click Add on a suggested invite, as a small form. */
  quick?: { c: CandidateEvent; job: JobChoice };
}

export function gridItems(candidates: readonly CandidateEvent[], booked: readonly CalendarEvent[], jobs: readonly JobChoice[], selectedUid: string | null, hrefFor: HrefFor): GridItem[] {
  const items: GridItem[] = [];
  for (const c of candidates) {
    const job = c.suggestion ? jobs.find((j) => j.roleId === c.suggestion?.roleId) : undefined;
    items.push({
      key: c.uid,
      date: c.date,
      time: c.allDay ? null : c.time,
      minutes: c.minutes,
      title: c.summary || "Untitled event",
      sub: job ? (job.company ?? job.label) : c.likely ? "No job match" : "Other event",
      href: hrefFor({ uid: c.uid, at: c.date }),
      hover: `${c.summary}, ${timeLabel(c)}. Show its details`,
      kind: c.likely ? "invite" : "other",
      selected: c.uid === selectedUid,
      quick: job && c.likely ? { c, job } : undefined,
    });
  }
  for (const r of booked) {
    items.push({
      key: r.id,
      date: r.date,
      time: r.time,
      minutes: r.durationMinutes,
      title: r.name,
      sub: `${r.company ?? r.title} · ${r.paused ? "paused" : "on the job"}`,
      href: `/jobs/${encodeURIComponent(r.roleId)}#interviews`,
      hover: `${r.name}, ${r.company ?? r.title}${r.paused ? " (paused)" : ""}. Open the job`,
      kind: "booked",
      selected: false,
    });
  }
  return items;
}

const BLOCK: Record<GridItem["kind"], string> = {
  invite: "border-2 border-dashed border-accent bg-surface text-ink",
  booked: "border-l-4 border-people bg-people-soft text-ink",
  other: "bg-chip text-muted",
};

const HOUR_PX = 56;

export function WeekGrid({ start, today, items, view }: { start: string; today: string; items: readonly GridItem[]; view: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const end = addDays(start, 6);
  const inWeek = items.filter((i) => i.date >= start && i.date <= end);
  const timed = inWeek.flatMap((i) => (i.time ? [{ ...i, at: toMinutes(i.time) }] : []));
  const allDay = inWeek.filter((i) => !i.time);
  const first = Math.min(8, ...timed.map((i) => Math.floor(i.at / 60)));
  const last = Math.max(18, ...timed.map((i) => Math.ceil((i.at + (i.minutes ?? 45)) / 60)));
  const hours = Array.from({ length: Math.min(last, 24) - first }, (_, i) => first + i);
  const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`;

  return (
    <div className="relative overflow-x-auto">
      <div className="grid min-w-[760px] grid-cols-[56px_repeat(7,minmax(0,1fr))]">
        <div className="border-b border-line" />
        {days.map((d) => (
          <div key={d} className="border-b border-line px-1 py-2 text-center text-xs font-bold text-muted">
            {formatDate(d).slice(0, 3)}
            <span className={`mx-auto mt-0.5 grid size-8 place-items-center rounded-full text-lg ${d === today ? "bg-ink text-bg" : "text-ink"}`}>{Number(d.slice(8))}</span>
          </div>
        ))}
        {allDay.length ? (
          <>
            <div className="border-b border-line pt-1 pr-2 text-right text-[10px] text-muted">All day</div>
            {days.map((d) => (
              <div key={d} className="flex flex-col gap-1 border-b border-l border-line p-1">
                {allDay
                  .filter((i) => i.date === d)
                  .map((i) => (
                    <Block key={i.key} item={i} view={view} />
                  ))}
              </div>
            ))}
          </>
        ) : null}
        <div>
          {hours.map((h) => (
            <div key={h} style={{ height: HOUR_PX }} className="pt-0.5 pr-2 text-right text-[10px] text-muted">
              {hourLabel(h)}
            </div>
          ))}
        </div>
        {days.map((d) => (
          <div key={d} className="relative border-l border-line">
            {hours.map((h) => (
              <div key={h} style={{ height: HOUR_PX }} className="border-b border-line" />
            ))}
            {timed
              .filter((i) => i.date === d)
              .map((i) => {
                const top = ((i.at - first * 60) / 60) * HOUR_PX;
                const height = Math.max(((i.minutes ?? 45) / 60) * HOUR_PX, i.quick ? 70 : 40);
                return (
                  <div key={i.key} className="absolute right-1 left-1" style={{ top: top + 1, height: height - 2 }}>
                    <Block item={i} view={view} />
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

function Block({ item, view }: { item: GridItem; view: string }) {
  return (
    <div className={`relative h-full overflow-hidden rounded-md px-1.5 py-1 text-[11.5px] leading-tight ${BLOCK[item.kind]} ${item.selected ? "ring-2 ring-accent ring-offset-1 ring-offset-surface" : ""}`}>
      <Link href={item.href} title={item.hover} className="block hover:underline">
        <span className="block truncate font-bold">{item.title}</span>
        <span className="block truncate">
          {item.time ? `${formatTime(item.time)} · ` : ""}
          {item.sub}
        </span>
      </Link>
      {item.quick ? (
        <form action={assignEventAction} className="absolute right-1 bottom-1">
          <input type="hidden" name="uid" value={item.quick.c.uid} />
          <input type="hidden" name="view" value={view} />
          <input type="hidden" name="roleId" value={item.quick.job.roleId} />
          <input type="hidden" name="stepId" value={item.quick.c.suggestedStep?.id ?? ""} />
          <input type="hidden" name="roundName" value={item.quick.c.roundName} />
          <input type="hidden" name="interviewers" value={item.quick.c.interviewers.join(", ")} />
          <button
            type="submit"
            title={`Add this invite to ${item.quick.job.label}, ${item.quick.c.suggestedStep?.label ?? `as a new round named ${item.quick.c.roundName}`}`}
            className="rounded bg-accent px-1.5 py-0.5 text-[11px] font-extrabold text-on-accent hover:opacity-90"
          >
            + Add
          </button>
        </form>
      ) : null}
    </div>
  );
}

export function MonthGrid({ month, today, items, view }: { month: MonthRef; today: string; items: readonly GridItem[]; view: string }) {
  const byDate = new Map<string, GridItem[]>();
  for (const i of [...items].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""))) byDate.set(i.date, [...(byDate.get(i.date) ?? []), i]);
  return (
    <div className="relative overflow-x-auto">
      <div className="grid min-w-[760px] grid-cols-7">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="border-b border-line py-2 text-center text-xs font-bold text-muted">
            {d}
          </div>
        ))}
        {monthGrid(month)
          .flat()
          .map((d) => {
            const list = byDate.get(d.date) ?? [];
            return (
              <div key={d.date} className={`min-h-28 border-b border-l border-line p-1.5 ${d.inMonth ? "" : "bg-surface-2"}`}>
                <div className={`mb-1 grid size-6 place-items-center rounded-full text-xs font-bold ${d.date === today ? "bg-ink text-bg" : d.inMonth ? "text-ink" : "text-muted"}`}>{d.day}</div>
                <div className="flex flex-col gap-1">
                  {list.slice(0, 3).map((i) => (
                    <div key={i.key} className="h-10">
                      <Block item={{ ...i, quick: undefined }} view={view} />
                    </div>
                  ))}
                  {list.length > 3 ? <span className="text-[11px] font-bold text-muted">+{list.length - 3} more</span> : null}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}
