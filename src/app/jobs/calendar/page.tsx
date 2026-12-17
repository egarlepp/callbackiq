import { CalendarDays, CircleAlert, Eye, EyeOff, Inbox, List, RefreshCw, Settings, Undo2, Unlink } from "lucide-react";
import Link from "next/link";
import { RefreshBanner } from "@/components/calendar-refresh-banner";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, buttonClass, Card, Chip, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { formatDate, gridRange, isValidIsoDate, localIsoDate, monthLabel, monthParam, parseMonth, shiftMonth } from "@/lib/jobs/calendar";
import { ROUND_SUGGESTIONS } from "@/lib/jobs/labels";
import { addedInvite, calendarInbox, LOOKBACK_DAYS, type AttentionItem, type CandidateEvent } from "@/lib/services/calendar-sync";
import { calendarEvents } from "@/lib/services/jobs";
import { refreshFeedsAction } from "../../settings/calendars/actions";
import { acknowledgeChangeAction, undoAssignAction, unlinkEventAction } from "./actions";
import { addDays, CalendarLegend, gridItems, InviteDetail, InviteRow, MonthGrid, MonthPicker, WeekGrid, weekStart, type HrefFor } from "./parts";

export const dynamic = "force-dynamic";

/*
 * Calendar invites: events from the connected calendars that look like
 * interviews, to add to a job. Two views share one details panel on the right:
 * List (a month picker, then the invites with a one-click Add on suggested
 * ones) and Calendar (the full week or month). The view, tab, day and selected
 * invite live in the query string, so every state can be linked and refreshed.
 */

const timeFmt = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });

const STATE_LABELS: Record<AttentionItem["state"], string> = { ok: "Changed", cancelled: "Cancelled", missing: "Gone from calendar" };

const TABS = { all: "All", suggested: "Suggested", upcoming: "Coming up", earlier: "Earlier" } as const;
type Tab = keyof typeof TABS;
const TAB_FILTERS: Record<Tab, (c: CandidateEvent) => boolean> = {
  all: () => true,
  suggested: (c) => c.suggestion !== null && !c.dismissed,
  upcoming: (c) => !c.past,
  earlier: (c) => c.past,
};

type Search = {
  view?: string;
  span?: string;
  at?: string;
  tab?: string;
  day?: string;
  month?: string;
  uid?: string;
  all?: string;
  added?: string;
  hidden?: string;
  error?: string;
  refreshed?: string;
  failed?: string;
  changed?: string;
};

/** The query keys that describe how the page looks, kept on every link. */
const KEPT = ["view", "span", "at", "tab", "day", "month", "all"] as const;

function Attention({ items }: { items: readonly AttentionItem[] }) {
  if (!items.length) return null;
  return (
    <ul className="divide-y divide-line border-t border-line">
      {items.map((a) => (
        <li key={a.roundId} className="flex flex-wrap items-start gap-3 bg-danger-soft px-4 py-3 text-sm">
          <CircleAlert className={`mt-0.5 size-4 shrink-0 ${a.state === "ok" ? "text-accent-text" : "text-danger"}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <Link href={`/jobs/${a.roleId}#interviews`} className="font-bold text-ink hover:underline">
              {a.round}, {a.job}
            </Link>{" "}
            <Chip tone={a.state === "ok" ? undefined : "danger"}>{STATE_LABELS[a.state]}</Chip>
            {a.note ? <p className="mt-0.5">{a.note}</p> : null}
            {a.state !== "ok" ? <p className="mt-0.5 text-muted">The interview is still on the job. Delete it there if it is not happening, or stop following the invite.</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {a.note ? (
              <form action={acknowledgeChangeAction.bind(null, null, a.roundId)}>
                <SubmitButton title="Accept the change from the calendar invite" variant="secondary" icon={<Eye />} pending="Saving…">
                  Got it
                </SubmitButton>
              </form>
            ) : null}
            {a.state !== "ok" ? (
              <form action={unlinkEventAction.bind(null, null, a.roundId)}>
                <SubmitButton title="Stop updating this interview from its calendar invite" variant="ghost" icon={<Unlink />} pending="Saving…">
                  Stop following
                </SubmitButton>
              </form>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function CalendarInvitesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const all = sp.all === "1";
  const inbox = await calendarInbox(ctx, { all });
  const refresh = refreshFeedsAction.bind(null, "/jobs/calendar");

  if (!inbox.feeds.length) {
    return (
      <>
        <PageHeader title="Calendar invites" eyebrow="Jobs">
          Pick interviews straight from your Google or Outlook calendar instead of typing them in.
        </PageHeader>
        <Card>
          <div className="flex flex-col items-start gap-3 text-sm">
            <p>No calendar connected yet. Connect one in Settings: it takes a minute, and the steps are on that page.</p>
            <ButtonLink title="Add a calendar feed in Settings" href="/settings/calendars" icon={<Settings />}>
              Connect a calendar
            </ButtonLink>
          </div>
        </Card>
      </>
    );
  }

  const today = localIsoDate(new Date());
  const view = sp.view === "calendar" ? "calendar" : "list";
  const span = sp.span === "month" ? "month" : "week";
  const tab: Tab = sp.tab && sp.tab in TABS ? (sp.tab as Tab) : "all";
  const day = sp.day && isValidIsoDate(sp.day) ? sp.day : null;

  const kept = new URLSearchParams();
  for (const k of KEPT) {
    const v = sp[k];
    if (v) kept.set(k, v);
  }
  const hrefFor: HrefFor = (patch) => {
    const q = new URLSearchParams(kept);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) q.delete(k);
      else q.set(k, v);
    }
    const s = q.toString();
    return s ? `/jobs/calendar?${s}` : "/jobs/calendar";
  };
  const viewQuery = kept.toString();

  const candidates = inbox.candidates;
  const listed = candidates.filter((c) => TAB_FILTERS[tab](c) && (!day || c.date === day));
  const selected = candidates.find((c) => c.uid === sp.uid) ?? (view === "list" ? listed[0] : (candidates.find((c) => !c.past && c.likely) ?? candidates[0])) ?? null;
  const added = sp.added ? addedInvite(db, sp.added) : null;

  // The month picker and the calendar both mark interviews already on a job.
  const anchor = sp.at && isValidIsoDate(sp.at) ? sp.at : (selected?.date ?? today);
  const pickerMonth = parseMonth(sp.month, day ?? selected?.date ?? today);
  const calMonth = parseMonth(anchor.slice(0, 7), today);
  const start = weekStart(anchor);
  const range =
    view === "calendar"
      ? span === "month"
        ? gridRange(calMonth)
        : { from: start, to: addDays(start, 6) }
      : gridRange(pickerMonth);
  const booked = calendarEvents(db, range.from, range.to);

  const counts = {
    all: candidates.length,
    suggested: candidates.filter(TAB_FILTERS.suggested).length,
    upcoming: candidates.filter(TAB_FILTERS.upcoming).length,
    earlier: candidates.filter(TAB_FILTERS.earlier).length,
  };

  const switchLink = (to: "list" | "calendar", label: string, icon: React.ReactNode, title: string) => (
    <Link
      href={hrefFor({ view: to === "list" ? null : "calendar" })}
      title={title}
      aria-current={view === to ? "page" : undefined}
      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold [&_svg]:size-4 ${view === to ? "bg-ink text-bg" : "text-muted hover:text-ink"}`}
    >
      {icon}
      {label}
    </Link>
  );

  const detail = (
    <Card padded={false} className="lg:sticky lg:top-32">
      {selected ? (
        <InviteDetail c={selected} jobs={inbox.jobs} view={viewQuery} />
      ) : (
        <p className="p-5 text-sm text-muted">{candidates.length ? "Pick an invite to see its details." : "Nothing to add right now."}</p>
      )}
    </Card>
  );

  const otherEventsLink = all ? (
    <Link href={hrefFor({ all: null })} className="inline-flex items-center gap-1.5 font-bold text-accent-text" title="List only events that look like interviews">
      <EyeOff className="size-4" aria-hidden />
      Show likely interviews only
    </Link>
  ) : inbox.hidden || inbox.dismissed ? (
    <Link href={hrefFor({ all: "1" })} className="inline-flex items-center gap-1.5 font-bold text-accent-text" title="Also list events that do not look like interviews, and ones you marked Not an interview">
      <Eye className="size-4" aria-hidden />
      Show {inbox.hidden + inbox.dismissed} other {inbox.hidden + inbox.dismissed === 1 ? "event" : "events"}
    </Link>
  ) : null;

  return (
    <>
      <datalist id="round-names">
        {ROUND_SUGGESTIONS.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <PageHeader
        title="Calendar invites"
        eyebrow="Jobs"
        actions={
          <>
            <nav aria-label="View" className="inline-flex items-center gap-0.5 rounded-lg border border-line-2 bg-surface p-0.5">
              {switchLink("list", "List", <List />, "Show the invites as a list, with a small month calendar")}
              {switchLink("calendar", "Calendar", <CalendarDays />, "Show the invites on a full week or month calendar")}
            </nav>
            <form action={refresh}>
              <SubmitButton title="Read your calendar feeds again now" variant="secondary" icon={<RefreshCw />} pending="Refreshing…">
                Refresh
              </SubmitButton>
            </form>
            <ButtonLink title="Manage your calendar feeds in Settings" href="/settings/calendars" variant="ghost" icon={<Settings />}>
              Calendars
            </ButtonLink>
          </>
        }
      >
        Events from {inbox.feeds.map((f) => f.name).join(" and ")} that look like interviews, coming up and from the past {LOOKBACK_DAYS / 7} weeks. Nothing is added until you choose a job.
        {inbox.fetchedAt ? ` Last read at ${timeFmt.format(inbox.fetchedAt)}.` : ""}
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <RefreshBanner sp={sp} />
      {inbox.feeds.some((f) => f.lastError) ? (
        <Banner tone="warn">
          {inbox.feeds
            .filter((f) => f.lastError)
            .map((f) => `${f.name}: ${f.lastError}`)
            .join(" ")}
        </Banner>
      ) : null}
      {added ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-people-soft px-4 py-2.5 text-sm font-semibold text-people">
          <span className="min-w-0 flex-1">
            Added to {added.job} as {added.round}. If the invite moves or is cancelled, the interview follows it and is flagged.
          </span>
          <Link href={`/jobs/${encodeURIComponent(added.roleId)}?fromCalendar=1#interviews`} title="Open the job this invite was added to" className="font-bold text-ink underline">
            Open job
          </Link>
          {added.canUndo ? (
            <form action={undoAssignAction}>
              <input type="hidden" name="roundId" value={added.roundId} />
              <input type="hidden" name="view" value={viewQuery} />
              <SubmitButton title="Take this invite off the job again: its interview is deleted and the invite comes back here" variant="secondary" icon={<Undo2 />} pending="Undoing…">
                Undo
              </SubmitButton>
            </form>
          ) : null}
        </div>
      ) : null}
      {sp.hidden ? (
        <Banner tone="ok">Marked as not an interview. It stays out of this list, Home and the pickers; Show other events brings it back.</Banner>
      ) : null}

      {!inbox.fetchedAt ? (
        <Card>
          <p className="text-sm">Your calendars have not been read since you unlocked. Click Refresh to read them now.</p>
        </Card>
      ) : view === "list" ? (
        <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[290px_minmax(0,1fr)_minmax(380px,460px)]">
          <div className="flex flex-col gap-5">
            <Card title="Calendar" icon={<CalendarDays />} padded={false}>
              <div className="pt-3">
                <MonthPicker
                  month={pickerMonth}
                  today={today}
                  invites={new Set(candidates.filter((c) => c.likely).map((c) => c.date))}
                  booked={new Set(booked.map((b) => b.date))}
                  selectedDay={day}
                  hrefFor={hrefFor}
                />
              </div>
            </Card>
            <Card title="Summary" icon={<Inbox />}>
              <dl className="flex flex-col gap-2 text-sm">
                <div className="flex justify-between">
                  <dt className="font-bold text-ink">To add</dt>
                  <dd><Chip tone="process">{candidates.filter((c) => c.likely).length}</Chip></dd>
                </div>
                <div className="flex justify-between">
                  <dt>Changed since added</dt>
                  <dd><Chip tone={inbox.attention.length ? "danger" : undefined}>{inbox.attention.length}</Chip></dd>
                </div>
                <div className="flex justify-between">
                  <dt>Already on a job</dt>
                  <dd><Chip tone="people">{inbox.assigned}</Chip></dd>
                </div>
                <div className="flex justify-between text-muted">
                  <dt>Other events</dt>
                  <dd><Chip>{inbox.hidden}</Chip></dd>
                </div>
                <div className="flex justify-between text-muted">
                  <dt>Not interviews</dt>
                  <dd><Chip>{inbox.dismissed}</Chip></dd>
                </div>
              </dl>
            </Card>
          </div>
          <Card title="Invites" icon={<Inbox />} padded={false}>
            <nav aria-label="Filter invites" className="flex flex-wrap gap-1 px-4 py-3">
              {(Object.keys(TABS) as Tab[]).map((t) => (
                <Link
                  key={t}
                  href={hrefFor({ tab: t === "all" ? null : t, uid: null })}
                  title={`Show ${TABS[t].toLowerCase()} invites`}
                  aria-current={tab === t ? "page" : undefined}
                  className={`rounded-full px-3 py-1 text-[13px] font-bold ${tab === t ? "bg-ink text-bg" : "text-muted hover:text-ink"}`}
                >
                  {TABS[t]} {counts[t]}
                </Link>
              ))}
              {day ? (
                <Link href={hrefFor({ day: null, uid: null })} title="Show every day again" className={`${buttonClass("ghost")} ml-auto`}>
                  {formatDate(day)} only · Clear
                </Link>
              ) : null}
            </nav>
            <Attention items={inbox.attention} />
            {listed.length ? (
              <>
                {(["upcoming", "past"] as const).map((when) => {
                  const rows = listed.filter((c) => (when === "past") === c.past);
                  if (!rows.length) return null;
                  return (
                    <section key={when}>
                      <h3 className="border-t border-line px-4 pt-3 pb-1.5 text-[11px] font-extrabold tracking-widest text-muted uppercase">
                        {when === "upcoming" ? "Coming up" : `Earlier · past ${LOOKBACK_DAYS / 7} weeks`}
                      </h3>
                      <ol>
                        {rows.map((c) => (
                          <InviteRow key={c.uid} c={c} selected={c.uid === selected?.uid} jobs={inbox.jobs} view={viewQuery} hrefFor={hrefFor} />
                        ))}
                      </ol>
                    </section>
                  );
                })}
              </>
            ) : (
              <p className="border-t border-line px-4 py-4 text-sm">
                {day ? `No invites on ${formatDate(day)}.` : `No events ${all ? "" : "that look like interviews "}to add, coming up or from the past ${LOOKBACK_DAYS / 7} weeks.`}
                {inbox.assigned ? ` ${inbox.assigned} ${inbox.assigned === 1 ? "is" : "are"} already on a job.` : ""} A just-booked interview can take a while to reach the feed; add it by
                hand on the job page if you can&apos;t wait.
              </p>
            )}
            <p className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 text-sm text-muted">
              {otherEventsLink} Events you don&apos;t add are not saved, and nothing from your calendar is sent to Claude.
            </p>
          </Card>
          <div className="lg:col-span-2 xl:col-span-1">{detail}</div>
        </div>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]">
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              <Link
                href={hrefFor({ at: span === "month" ? `${monthParam(shiftMonth(calMonth, -1))}-01` : addDays(start, -7), uid: null })}
                title={span === "month" ? "Show the previous month" : "Show the previous week"}
                className={buttonClass("secondary")}
              >
                ‹
              </Link>
              <Link href={hrefFor({ at: today, uid: null })} title="Go back to today" className={buttonClass("secondary")}>
                Today
              </Link>
              <Link
                href={hrefFor({ at: span === "month" ? `${monthParam(shiftMonth(calMonth, 1))}-01` : addDays(start, 7), uid: null })}
                title={span === "month" ? "Show the next month" : "Show the next week"}
                className={buttonClass("secondary")}
              >
                ›
              </Link>
              <h2 className="ml-2 text-base font-bold text-ink">{span === "month" ? monthLabel(calMonth) : `${formatDate(start)} – ${formatDate(addDays(start, 6), true)}`}</h2>
              <span className="flex-1" />
              {(["week", "month"] as const).map((s) => (
                <Link
                  key={s}
                  href={hrefFor({ span: s === "week" ? null : "month" })}
                  title={`Show a ${s} at a time`}
                  aria-current={span === s ? "page" : undefined}
                  className={`rounded-full px-3 py-1 text-[13px] font-bold ${span === s ? "bg-ink text-bg" : "text-muted hover:text-ink"}`}
                >
                  {s === "week" ? "Week" : "Month"}
                </Link>
              ))}
            </div>
            {span === "month" ? (
              <MonthGrid month={calMonth} today={today} items={gridItems(candidates, booked, inbox.jobs, selected?.uid ?? null, hrefFor)} view={viewQuery} />
            ) : (
              <WeekGrid start={start} today={today} items={gridItems(candidates, booked, inbox.jobs, selected?.uid ?? null, hrefFor)} view={viewQuery} />
            )}
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 text-sm">
              <CalendarLegend other={all} />
              <span className="flex-1" />
              {otherEventsLink}
            </div>
          </Card>
          <div className="flex flex-col gap-5">
            {inbox.attention.length ? (
              <Card title="Changed in your calendar" icon={<CircleAlert />} padded={false}>
                <Attention items={inbox.attention} />
              </Card>
            ) : null}
            {detail}
          </div>
        </div>
      )}
    </>
  );
}
