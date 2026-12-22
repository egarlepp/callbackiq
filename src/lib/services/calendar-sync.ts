import { and, asc, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import { calendarLinks, companies, hiringSteps, interviewers, interviewRounds, roles, type CalendarLinkState } from "../db/schema";
import { MAX_FEEDS, type StoredFeed } from "../calendar/feed-store";
import { defaultFeedFetcher, FeedError, normalizeFeedUrl, type FeedFetcher } from "../calendar/fetch-feed";
import { interviewSignal, personName, suggestedInterviewers, suggestJob, type JobMatchInfo } from "../calendar/match";
import { FeedParseError, parseFeed, type FeedEvent } from "../calendar/parse";
import { formatInstant, formatInZone, localDateTime, localTimeZone } from "../calendar/zoned-time";
import { bookStep } from "./hiring-process";
import { logRoundActivity } from "./job-activity";
import { CALL_MINUTES } from "../jobs/call-length";
import { companyLook, type CompanyLook } from "../jobs/company-look";
import { insertRound, roundInputSchema } from "./jobs";
import { upsertCompany, upsertRole } from "./sources";

/*
 * Calendar feed sync. The user pastes a read-only feed link per calendar
 * (Google's secret iCal address, Outlook's published ICS link). The app reads
 * each feed on unlock and on Refresh, lists upcoming events that look like
 * interviews, and suggests a job for each. Nothing is assigned until the user
 * picks the job. An assigned event becomes an interview round plus a
 * calendar_links row; everything else read from the feed stays in memory and
 * is dropped at the next fetch or when the vault locks. Nothing from a
 * calendar is sent to Claude.
 *
 * When a linked event moves, the round's date and time follow it and the
 * round is flagged until the user acknowledges the change. A cancelled event,
 * or one that disappears from the feed before it happens, is flagged but its
 * round is kept: the user decides whether to delete it.
 */

/** Upcoming events are listed this far ahead. */
export const LOOKAHEAD_DAYS = 180;
/** Past events are listed this far back, so interviews that already happened can be added too. */
export const LOOKBACK_DAYS = 28;
const DAY_MS = 86_400_000;

export interface CalendarDeps {
  fetch?: FeedFetcher;
  now?: Date;
  /** IANA zone rounds are stored in. Defaults to this computer's zone. */
  timeZone?: string;
}

export type CalendarErrorCode =
  | "FEED_NOT_FOUND"
  | "TOO_MANY_FEEDS"
  | "DUPLICATE_FEED"
  | "EVENT_GONE"
  | "ALREADY_ASSIGNED"
  | "JOB_NOT_FOUND"
  | "NOT_LINKED"
  | "STEP_NOT_FOUND"
  | "UNDO_EXPIRED";

const MESSAGES: Record<CalendarErrorCode, string> = {
  FEED_NOT_FOUND: "That calendar is no longer connected.",
  TOO_MANY_FEEDS: `You can connect up to ${MAX_FEEDS} calendars.`,
  DUPLICATE_FEED: "That calendar is already connected.",
  EVENT_GONE: "That event is no longer in your calendar. Refresh and try again.",
  ALREADY_ASSIGNED: "That event is already assigned to a job.",
  JOB_NOT_FOUND: "That job no longer exists.",
  NOT_LINKED: "That interview did not come from your calendar.",
  STEP_NOT_FOUND: "That round is no longer open on the job. Pick another round.",
  UNDO_EXPIRED: "That interview can no longer be undone here. Delete it on the job page if it should not be there.",
};

export class CalendarError extends Error {
  constructor(readonly code: CalendarErrorCode) {
    super(MESSAGES[code]);
    this.name = "CalendarError";
  }
}

// ── Feeds ───────────────────────────────────────────────────────────────────

export interface FeedView {
  id: string;
  name: string;
  /** Google Calendar, Outlook, or the link's host name. Never the link itself. */
  service: string;
  addedAt: Date;
  lastFetchedAt: Date | null;
  lastError: string | null;
  lastEventCount: number | null;
  linked: number;
}

/**
 * True when host is domain itself or a subdomain of it. Compares whole labels,
 * so "evil-outlook.com" and "office365.com.example" never match "office365.com".
 */
export function hostIsOrUnder(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}

const SERVICE_DOMAINS: ReadonlyArray<readonly [label: string, domains: readonly string[]]> = [
  ["Google Calendar", ["google.com"]],
  ["Outlook", ["outlook.com", "office365.com", "office.com", "live.com"]],
  ["iCloud", ["icloud.com"]],
];

/** A display name for the service behind a link, safe to show (no path or token). */
export function feedService(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "Calendar";
  }
  for (const [label, domains] of SERVICE_DOMAINS) {
    if (domains.some((d) => hostIsOrUnder(host, d))) return label;
  }
  return host;
}

/**
 * Addresses that belong to the calendar's owner: the calendar id in a Google
 * feed link, and a calendar name that is an email address.
 */
export function ownerEmailsFor(url: URL, calendarName: string | null): string[] {
  const out = new Set<string>();
  const google = /^\/calendar\/ical\/([^/]+)\//.exec(url.pathname);
  if (google?.[1]) {
    try {
      const id = decodeURIComponent(google[1]).toLowerCase();
      const at = id.lastIndexOf("@");
      // Google's own shared calendars (…@group.calendar.google.com) are not a person.
      if (at > 0 && !hostIsOrUnder(id.slice(at + 1), "calendar.google.com")) out.add(id);
    } catch {
      // ignore a malformed segment
    }
  }
  if (calendarName && /^[^\s@]+@[^\s@]+$/.test(calendarName)) out.add(calendarName.toLowerCase());
  return [...out].slice(0, 10);
}

function feedView(feed: StoredFeed, linked: number): FeedView {
  return {
    id: feed.id,
    name: feed.name,
    service: feedService(feed.url),
    addedAt: new Date(feed.addedAt),
    lastFetchedAt: feed.lastFetchedAt ? new Date(feed.lastFetchedAt) : null,
    lastError: feed.lastError ? new FeedError(feed.lastError).message : null,
    lastEventCount: feed.lastEventCount,
    linked,
  };
}

export async function listFeeds(ctx: UnlockedContext): Promise<FeedView[]> {
  const feeds = await ctx.calendars.list();
  const counts = new Map<string, number>();
  for (const l of ctx.database.db.select({ feedId: calendarLinks.feedId }).from(calendarLinks).all()) {
    counts.set(l.feedId, (counts.get(l.feedId) ?? 0) + 1);
  }
  return feeds.map((f) => feedView(f, counts.get(f.id) ?? 0));
}

export const addFeedSchema = z.object({
  name: z.string().trim().min(1, "Name the calendar, such as Gmail or Outlook").max(80, "Keep the name under 80 characters"),
  url: z.string().trim().min(1, "Paste the calendar link").max(2048, "That link is too long"),
});

async function readFeed(url: URL, deps: CalendarDeps): Promise<ReturnType<typeof parseFeed>> {
  const text = await (deps.fetch ?? defaultFeedFetcher)(url);
  try {
    return parseFeed(text, deps.timeZone ?? localTimeZone());
  } catch (err) {
    if (err instanceof FeedParseError) throw new FeedError(err.code);
    throw new FeedError("PARSE_FAILED");
  }
}

/**
 * Checks a pasted link by reading the feed, then saves it sealed in the vault.
 * A link that cannot be read is not saved.
 */
export async function addFeed(
  ctx: UnlockedContext,
  input: z.input<typeof addFeedSchema>,
  deps: CalendarDeps = {},
): Promise<{ feed: FeedView; events: number; likely: number }> {
  const data = addFeedSchema.parse(input);
  const url = normalizeFeedUrl(data.url);
  const existing = await ctx.calendars.list();
  if (existing.length >= MAX_FEEDS) throw new CalendarError("TOO_MANY_FEEDS");
  if (existing.some((f) => f.url === url.toString())) throw new CalendarError("DUPLICATE_FEED");
  const parsed = await readFeed(url, deps);
  const now = deps.now ?? new Date();
  const stored = await ctx.calendars.add({
    name: data.name,
    url: url.toString(),
    lastFetchedAt: now.getTime(),
    lastError: null,
    lastEventCount: parsed.events.length,
    ownerEmails: ownerEmailsFor(url, parsed.calendarName),
  });
  ctx.calendars.snapshots.set(stored.id, { fetchedAt: now, events: parsed.events });
  await ctx.calendars.keepEvents(stored.id, now, eventsToKeep(ctx.database.db, parsed.events, now)).catch(() => undefined);
  const upcoming = parsed.events.filter((e) => isUpcoming(e, now));
  return { feed: feedView(stored, 0), events: upcoming.length, likely: upcoming.filter((e) => interviewSignal(e).likely).length };
}

/** Disconnects a calendar. Rounds made from its events stay, as ordinary interviews. */
export async function removeFeed(ctx: UnlockedContext, feedId: string): Promise<void> {
  const removed = await ctx.calendars.remove(feedId);
  if (!removed) throw new CalendarError("FEED_NOT_FOUND");
  ctx.database.db.delete(calendarLinks).where(eq(calendarLinks.feedId, feedId)).run();
}

export interface RefreshResult {
  feeds: number;
  failed: number;
  /** Linked interviews that moved, were cancelled or disappeared in this refresh. */
  changed: number;
}

/**
 * Reads every connected feed again and applies changes to linked interviews.
 * One failing feed does not stop the others; its error is kept for Settings.
 * Concurrent calls share one refresh.
 */
export function refreshFeeds(ctx: UnlockedContext, deps: CalendarDeps = {}): Promise<RefreshResult> {
  const store = ctx.calendars;
  if (store.refreshing) return store.refreshing as Promise<RefreshResult>;
  const run = (async (): Promise<RefreshResult> => {
    const feeds = await store.list();
    let failed = 0;
    let changed = 0;
    for (const feed of feeds) {
      const now = deps.now ?? new Date();
      try {
        const parsed = await readFeed(new URL(feed.url), deps);
        store.snapshots.set(feed.id, { fetchedAt: now, events: parsed.events });
        changed += applyFeedChanges(ctx.database.db, feed.id, parsed.events, now, deps.timeZone ?? localTimeZone());
        // Kept between reads so they show right after unlock; failing to keep them only costs that.
        await store.keepEvents(feed.id, now, eventsToKeep(ctx.database.db, parsed.events, now)).catch(() => undefined);
        await store.update(feed.id, {
          lastFetchedAt: now.getTime(),
          lastError: null,
          lastEventCount: parsed.events.length,
          ownerEmails: ownerEmailsFor(new URL(feed.url), parsed.calendarName),
        });
      } catch (err) {
        failed += 1;
        await store.update(feed.id, { lastFetchedAt: now.getTime(), lastError: err instanceof FeedError ? err.code : "NETWORK" });
      }
    }
    return { feeds: feeds.length, failed, changed };
  })();
  store.refreshing = run;
  return run.finally(() => {
    if (store.refreshing === run) store.refreshing = null;
  });
}

/**
 * The events kept between reads: in the list's window, not cancelled, and
 * either already on a job, looking like an interview, or matching a job (a
 * known person, the company's email domain or name). Everything else is
 * read again from the feed and never written anywhere.
 */
export function eventsToKeep(db: AppDatabase, events: readonly FeedEvent[], now: Date): FeedEvent[] {
  const linked = new Set(db.select({ uid: calendarLinks.uid }).from(calendarLinks).all().map((l) => l.uid));
  const jobs = jobOptions(db);
  return events
    .filter((e) => inWindow(e, now) && (linked.has(e.uid) || interviewSignal(e).likely || suggestJob(e, jobs) !== null))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

// ── Change detection ────────────────────────────────────────────────────────

/** How long an invite books, in whole minutes; null for an all-day event, one with no end, or one outside a call's range. */
export function eventMinutes(event: Pick<FeedEvent, "start" | "end" | "allDay">): number | null {
  if (event.allDay || !event.end) return null;
  const minutes = Math.round((event.end.getTime() - event.start.getTime()) / 60_000);
  return minutes >= CALL_MINUTES.min && minutes <= CALL_MINUTES.max ? minutes : null;
}

function roundWhen(event: Pick<FeedEvent, "start" | "allDay">, timeZone: string): { date: string; time: string | null } {
  if (event.allDay) return { date: event.start.toISOString().slice(0, 10), time: null };
  return localDateTime(event.start, timeZone);
}

/**
 * Compares a feed's events with the interviews linked to it. A moved event
 * moves its round and flags it; a cancelled or vanished one is flagged.
 * Returns how many linked interviews changed.
 */
export function applyFeedChanges(db: AppDatabase, feedId: string, events: readonly FeedEvent[], now: Date, timeZone: string): number {
  const links = db.select().from(calendarLinks).where(eq(calendarLinks.feedId, feedId)).all();
  if (!links.length) return 0;
  const byUid = new Map(events.map((e) => [e.uid, e]));
  let changed = 0;
  db.transaction((tx) => {
    for (const link of links) {
      const event = byUid.get(link.uid);
      if (!event) {
        // Feeds drop old events, so only an interview still ahead counts as missing.
        if (link.state !== "missing" && link.start.getTime() >= now.getTime()) {
          tx.update(calendarLinks)
            .set({ state: "missing", changeNote: "No longer in your calendar. It may have been cancelled or moved to another calendar.", changedAt: now })
            .where(eq(calendarLinks.id, link.id))
            .run();
          changed += 1;
        }
        continue;
      }

      const notes: string[] = [];
      let state: CalendarLinkState = link.state;
      if (event.status === "cancelled") {
        if (link.state !== "cancelled") {
          state = "cancelled";
          notes.push("Cancelled in your calendar.");
          logRoundActivity(tx, link.roundId, "Invite cancelled in your calendar", now);
        }
      } else if (link.state !== "ok") {
        state = "ok";
        notes.push("Back in your calendar.");
      }

      const moved = event.start.getTime() !== link.start.getTime() || event.allDay !== link.allDay;
      const length = eventMinutes(event);
      const resized = length !== null && length !== eventMinutes(link);
      if (moved && event.status !== "cancelled") {
        const when = roundWhen(event, timeZone);
        tx.update(interviewRounds).set({ date: when.date, time: when.time }).where(eq(interviewRounds.id, link.roundId)).run();
        notes.push(`Moved from ${formatInstant(link.start, timeZone, link.allDay)} to ${formatInstant(event.start, timeZone, event.allDay)}.`);
        logRoundActivity(tx, link.roundId, `Moved by your calendar invite to ${formatInstant(event.start, timeZone, event.allDay)}`, now);
      }
      if (resized && event.status !== "cancelled") {
        tx.update(interviewRounds).set({ durationMinutes: length }).where(eq(interviewRounds.id, link.roundId)).run();
        if (!moved) notes.push(`Now ${length} minutes long.`);
        logRoundActivity(tx, link.roundId, `Call length set to ${length} min by your calendar invite`, now);
      }
      const newLink = event.meetingUrl && event.meetingUrl !== link.meetingUrl;
      if (newLink && link.meetingUrl) notes.push("The meeting link changed.");

      tx.update(calendarLinks)
        .set({
          lastSeenAt: now,
          sequence: event.sequence,
          summary: event.summary,
          state,
          ...((moved || resized) && event.status !== "cancelled" ? { start: event.start, end: event.end, allDay: event.allDay } : {}),
          ...(newLink ? { meetingUrl: event.meetingUrl } : {}),
          ...(notes.length ? { changeNote: [link.changeNote, ...notes].filter(Boolean).join(" ").slice(0, 1000), changedAt: now } : {}),
        })
        .where(eq(calendarLinks.id, link.id))
        .run();
      if (notes.length) changed += 1;
    }
  });
  return changed;
}

// ── The list of events to assign ────────────────────────────────────────────

function isUpcoming(event: FeedEvent, now: Date): boolean {
  const end = (event.end ?? event.start).getTime();
  return event.status !== "cancelled" && end >= now.getTime() && event.start.getTime() <= now.getTime() + LOOKAHEAD_DAYS * DAY_MS;
}

/** In the list: upcoming, or ended within the last LOOKBACK_DAYS. */
function inWindow(event: FeedEvent, now: Date): boolean {
  const end = (event.end ?? event.start).getTime();
  return event.status !== "cancelled" && end >= now.getTime() - LOOKBACK_DAYS * DAY_MS && event.start.getTime() <= now.getTime() + LOOKAHEAD_DAYS * DAY_MS;
}

export interface JobOption {
  roleId: string;
  label: string;
}

export interface CandidateEvent {
  uid: string;
  feedName: string;
  summary: string;
  /** Such as "Tue, Dec 15, 10:00 AM", in local time. */
  when: string;
  /** The time in the event's own zone, when it differs from local, such as "9:00 AM CST". */
  theirTime: string | null;
  allDay: boolean;
  location: string | null;
  meetingUrl: string | null;
  likely: boolean;
  reasons: string[];
  suggestion: (JobOption & { reason: string }) | null;
  roundName: string;
  interviewers: string[];
  /** Everyone invited, by name only (no addresses). */
  invited: string[];
  /** Already over: listed under Earlier, most recent first. */
  past: boolean;
  /** Local date (YYYY-MM-DD) and time (HH:MM, null when all day), for the calendar views. */
  date: string;
  time: string | null;
  /** How long the invite books, in minutes, or null when all day or unknown. */
  minutes: number | null;
  /** The open round on the suggested job this invite most likely books, when the job has one. */
  suggestedStep: OpenStep | null;
  /** Marked "Not an interview"; only listed when other events are shown. */
  dismissed: boolean;
}

/** A round on a job's hiring process that has no interview yet. */
export interface OpenStep {
  id: string;
  /** Such as "Round 2 · Hiring manager". */
  label: string;
  name: string;
}

/** A job in the invite form's picker, with its open rounds and company badge. */
export interface JobChoice extends JobOption {
  company: string | null;
  look: CompanyLook;
  steps: OpenStep[];
}

export interface AttentionItem {
  roundId: string;
  roleId: string;
  job: string;
  round: string;
  state: CalendarLinkState;
  note: string | null;
}

export interface CalendarInbox {
  feeds: FeedView[];
  /** When the feeds were last read in this session, or null when not yet. */
  fetchedAt: Date | null;
  candidates: CandidateEvent[];
  /** Events in the list's window hidden because they do not look like interviews. */
  hidden: number;
  /** Events in the list's window already assigned to a job. */
  assigned: number;
  /** Events in the list's window marked "Not an interview". */
  dismissed: number;
  attention: AttentionItem[];
  jobs: JobChoice[];
}

function jobOptions(db: AppDatabase): (JobOption & JobMatchInfo & { look: CompanyLook })[] {
  const rows = db
    .select({ id: roles.id, title: roles.title, company: companies.name, companyId: roles.companyId, stage: roles.stage, icon: companies.icon, color: companies.color })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .all();
  const people = new Map<string, string[]>();
  for (const i of db.select({ name: interviewers.name, companyId: interviewers.companyId }).from(interviewers).where(isNotNull(interviewers.companyId)).all()) {
    if (i.companyId) people.set(i.companyId, [...(people.get(i.companyId) ?? []), i.name]);
  }
  return rows
    .map((r) => ({
      roleId: r.id,
      label: r.company ? `${r.company}: ${r.title}` : r.title,
      title: r.title,
      company: r.company,
      interviewers: r.companyId ? (people.get(r.companyId) ?? []) : [],
      open: r.stage !== "closed",
      look: companyLook(r.company ?? r.title, r.icon, r.color),
    }))
    .sort((a, b) => Number(b.open) - Number(a.open) || a.label.localeCompare(b.label));
}

const ROUND_GUESSES: [RegExp, string][] = [
  [/recruit|talent|phone screen|screening/i, "Recruiter screen"],
  [/hiring manager/i, "Hiring manager"],
  [/technical|coding|system design/i, "Technical"],
  [/panel/i, "Panel"],
  [/on-?site/i, "Onsite"],
  [/final/i, "Final"],
  [/\b(ceo|cfo|cto|coo|vp|executive|president)\b/i, "Executive"],
];

/** A round name from the event title: a familiar one when it fits, else the title. */
export function guessRoundName(summary: string): string {
  return ROUND_GUESSES.find(([re]) => re.test(summary))?.[1] ?? (summary.slice(0, 80) || "Interview");
}

/**
 * Each job's rounds with no interview yet and not skipped or marked done (a paused one counts: booking it resumes it), in
 * process order, numbered as on the job page (skipped rounds still count).
 */
export function openStepsByJob(db: AppDatabase): Map<string, OpenStep[]> {
  const out = new Map<string, OpenStep[]>();
  const count = new Map<string, number>();
  for (const s of db
    .select({ id: hiringSteps.id, roleId: hiringSteps.roleId, name: hiringSteps.name, status: hiringSteps.status, roundId: hiringSteps.interviewRoundId })
    .from(hiringSteps)
    .orderBy(asc(hiringSteps.roleId), asc(hiringSteps.position), asc(hiringSteps.createdAt))
    .all()) {
    const number = (count.get(s.roleId) ?? 0) + 1;
    count.set(s.roleId, number);
    if ((s.status !== "planned" && s.status !== "paused") || s.roundId) continue;
    out.set(s.roleId, [...(out.get(s.roleId) ?? []), { id: s.id, name: s.name, label: `Round ${number} · ${s.name}` }]);
  }
  return out;
}

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The open round an invite most likely books: one whose name matches the
 * invite's title or the round guessed from it, else the first open round.
 */
export function pickStep(steps: readonly OpenStep[], summary: string): OpenStep | null {
  if (!steps.length) return null;
  const title = ` ${words(summary)} `;
  const guess = words(guessRoundName(summary));
  return (
    steps.find((s) => {
      const name = words(s.name);
      return name.length > 2 && (title.includes(` ${name} `) || name.includes(guess) || guess.includes(name));
    }) ?? steps[0] ?? null
  );
}

/** Interviews from a calendar that need a look: moved, cancelled or gone. */
export function calendarAttention(db: AppDatabase): AttentionItem[] {
  return db
    .select({
      roundId: calendarLinks.roundId,
      state: calendarLinks.state,
      note: calendarLinks.changeNote,
      round: interviewRounds.name,
      roleId: roles.id,
      title: roles.title,
      company: companies.name,
    })
    .from(calendarLinks)
    .innerJoin(interviewRounds, eq(calendarLinks.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(or(isNotNull(calendarLinks.changeNote), ne(calendarLinks.state, "ok")))
    .all()
    .map((r) => ({
      roundId: r.roundId,
      roleId: r.roleId,
      job: r.company ? `${r.title} at ${r.company}` : r.title,
      round: r.round,
      state: r.state,
      note: r.note,
    }));
}

/** Upcoming and recent events from the last fetch, ready to assign, plus interviews whose invite changed. */
export async function calendarInbox(ctx: UnlockedContext, opts: { all?: boolean } & CalendarDeps = {}): Promise<CalendarInbox> {
  const { db } = ctx.database;
  const now = opts.now ?? new Date();
  const timeZone = opts.timeZone ?? localTimeZone();
  const stored = await ctx.calendars.list();
  const feeds = await listFeeds(ctx);
  const linkedUids = new Set(db.select({ uid: calendarLinks.uid }).from(calendarLinks).all().map((l) => l.uid));
  const dismissedUids = await ctx.calendars.hiddenUids();
  const jobs = jobOptions(db);
  const labelOf = new Map(jobs.map((j) => [j.roleId, j.label]));
  const stepsOf = openStepsByJob(db);

  const seen = new Set<string>();
  const found: { at: number; view: CandidateEvent }[] = [];
  let hidden = 0;
  let assigned = 0;
  let dismissed = 0;
  let fetchedAt: Date | null = null;
  for (const feed of stored) {
    const snap = ctx.calendars.snapshots.get(feed.id);
    if (!snap) continue;
    if (!fetchedAt || snap.fetchedAt > fetchedAt) fetchedAt = snap.fetchedAt;
    const owners = new Set(feed.ownerEmails);
    for (const event of snap.events) {
      if (!inWindow(event, now) || seen.has(event.uid)) continue;
      seen.add(event.uid);
      if (linkedUids.has(event.uid)) {
        assigned += 1;
        continue;
      }
      const isDismissed = dismissedUids.has(event.uid);
      if (isDismissed) dismissed += 1;
      const signal = interviewSignal(event);
      const suggestion = suggestJob(event, jobs);
      const likely = !isDismissed && (signal.likely || suggestion !== null);
      if (!likely && !opts.all) {
        if (!isDismissed) hidden += 1;
        continue;
      }
      const local = roundWhen(event, timeZone);
      const theirZone = event.zone && event.zone !== "UTC" && !event.allDay ? event.zone : null;
      const theirTime = theirZone && formatInZone(event.start, theirZone) !== formatInZone(event.start, timeZone) ? formatInZone(event.start, theirZone) : null;
      found.push({ at: event.start.getTime(), view: {
        uid: event.uid,
        feedName: feed.name,
        summary: event.summary,
        when: formatInstant(event.start, timeZone, event.allDay),
        theirTime,
        allDay: event.allDay,
        location: event.location,
        meetingUrl: event.meetingUrl,
        likely,
        reasons: [...signal.reasons, ...(suggestion ? [suggestion.reason] : [])],
        suggestion: suggestion ? { roleId: suggestion.roleId, label: labelOf.get(suggestion.roleId) ?? "", reason: suggestion.reason } : null,
        roundName: guessRoundName(event.summary),
        interviewers: suggestedInterviewers(event, owners),
        invited: [event.organizer, ...event.attendees]
          .flatMap((p) => {
            const name = p && !(p.email && owners.has(p.email)) ? personName(p) : null;
            return name ? [name] : [];
          })
          .filter((n, i, all) => n && all.indexOf(n) === i)
          .slice(0, 12),
        past: !isUpcoming(event, now),
        date: local.date,
        time: local.time,
        minutes: eventMinutes(event),
        suggestedStep: suggestion ? pickStep(stepsOf.get(suggestion.roleId) ?? [], event.summary) : null,
        dismissed: isDismissed,
      } });
    }
  }
  // Upcoming soonest first, then past events most recent first.
  const candidates = [
    ...found.filter((f) => !f.view.past).sort((a, b) => a.at - b.at),
    ...found.filter((f) => f.view.past).sort((a, b) => b.at - a.at),
  ].map((f) => f.view);
  return {
    feeds,
    fetchedAt,
    candidates,
    hidden,
    assigned,
    dismissed,
    attention: calendarAttention(db),
    jobs: jobs.map(({ roleId, label, company, look }) => ({ roleId, label, company, look, steps: stepsOf.get(roleId) ?? [] })),
  };
}

// ── Assigning an event to a job ─────────────────────────────────────────────

export const assignSchema = z
  .object({
    uid: z.string().min(1).max(1000),
    roleId: z.string().max(100).nullable(),
    company: z.string().trim().max(120).nullable(),
    role: z.string().trim().max(120).nullable(),
    roundName: roundInputSchema.shape.name,
    interviewers: roundInputSchema.shape.interviewers,
    /** An open round on the picked job to book with this invite, instead of adding a new round named roundName. */
    stepId: z.string().max(100).nullish(),
  })
  .refine((v) => v.roleId || (v.company && v.role), { message: "Pick a job, or enter the company and role for a new one", path: ["roleId"] })
  .refine((v) => !v.stepId || v.roleId, { message: "A round can only be booked on a job you picked", path: ["stepId"] });
export type AssignInput = z.input<typeof assignSchema>;

function findEvent(ctx: UnlockedContext, uid: string): { feedId: string; event: FeedEvent } | null {
  for (const [feedId, snap] of ctx.calendars.snapshots) {
    const event = snap.events.find((e) => e.uid === uid);
    if (event) return { feedId, event };
  }
  return null;
}

/**
 * Adds a calendar event to a job as an interview round, in local time, with
 * its interviewers and meeting link. Makes a new job when no existing one is
 * picked. With a step, books that open round of the job instead of adding a
 * new one. Only data from the last fetch is used, never times from the form.
 */
export function assignEvent(ctx: UnlockedContext, input: AssignInput, deps: CalendarDeps = {}): { roleId: string; roundId: string } {
  const data = assignSchema.parse(input);
  const found = findEvent(ctx, data.uid);
  if (!found || found.event.status === "cancelled") throw new CalendarError("EVENT_GONE");
  const { db } = ctx.database;
  if (db.select({ id: calendarLinks.id }).from(calendarLinks).where(eq(calendarLinks.uid, data.uid)).get()) throw new CalendarError("ALREADY_ASSIGNED");
  const { event, feedId } = found;
  const when = roundWhen(event, deps.timeZone ?? localTimeZone());
  const now = deps.now ?? new Date();

  if (data.stepId && data.roleId) {
    const step = db.select({ roleId: hiringSteps.roleId, roundId: hiringSteps.interviewRoundId, status: hiringSteps.status }).from(hiringSteps).where(eq(hiringSteps.id, data.stepId)).get();
    if (!step || step.roleId !== data.roleId || step.roundId || (step.status !== "planned" && step.status !== "paused")) throw new CalendarError("STEP_NOT_FOUND");
    const roleId = data.roleId;
    const roundId = bookStep(db, data.stepId, { date: when.date, time: when.time, durationMinutes: eventMinutes(event), interviewers: data.interviewers, notes: null }, (tx, id) => {
      logRoundActivity(tx, id, "Added from a calendar invite", now);
      insertLink(tx, id, feedId, event, now);
    });
    return { roleId, roundId };
  }

  return db.transaction((tx) => {
    let roleId: string;
    let companyId: string | null;
    if (data.roleId) {
      const row = tx.select({ id: roles.id, companyId: roles.companyId }).from(roles).where(eq(roles.id, data.roleId)).get();
      if (!row) throw new CalendarError("JOB_NOT_FOUND");
      roleId = row.id;
      companyId = row.companyId;
    } else {
      companyId = upsertCompany(tx, data.company);
      const id = upsertRole(tx, companyId, data.role);
      if (!id) throw new CalendarError("JOB_NOT_FOUND");
      roleId = id;
    }
    const roundId = insertRound(tx, roleId, companyId, roundInputSchema.parse({ name: data.roundName, date: when.date, time: when.time, durationMinutes: eventMinutes(event), interviewers: data.interviewers, notes: null }));
    logRoundActivity(tx, roundId, "Added from a calendar invite", now);
    insertLink(tx, roundId, feedId, event, now);
    return { roleId, roundId };
  });
}

/** Follows an invite from now on: a move, cancellation or removal is flagged on the interview. */
function insertLink(tx: DbExecutor, roundId: string, feedId: string, event: FeedEvent, now: Date): void {
  tx.insert(calendarLinks)
    .values({
      roundId,
      feedId,
      uid: event.uid,
      sequence: event.sequence,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
      summary: event.summary,
      meetingUrl: event.meetingUrl,
      lastSeenAt: now,
    })
    .run();
}

/** How long after adding an invite its Undo still works. */
export const UNDO_WINDOW_MS = 15 * 60_000;

/**
 * Takes back an invite added on the Calendar invites page: deletes the
 * interview it made, so a booked round is open again, and the invite is back
 * in the list. Only within UNDO_WINDOW_MS and before a debrief or live notes
 * are written, so it never removes the user's work. Returns the invite's id.
 */
export function undoAssign(db: AppDatabase, roundId: string, now: Date = new Date()): string {
  const row = db
    .select({ uid: calendarLinks.uid, createdAt: interviewRounds.createdAt, debrief: interviewRounds.debrief, liveNotes: interviewRounds.liveNotes })
    .from(calendarLinks)
    .innerJoin(interviewRounds, eq(calendarLinks.roundId, interviewRounds.id))
    .where(eq(calendarLinks.roundId, roundId))
    .get();
  if (!row) throw new CalendarError("NOT_LINKED");
  if (now.getTime() - row.createdAt.getTime() > UNDO_WINDOW_MS || row.debrief || row.liveNotes) throw new CalendarError("UNDO_EXPIRED");
  db.transaction((tx) => {
    // A round made only to hold this interview goes with it; a round the user planned stays, open again.
    tx.delete(hiringSteps).where(and(eq(hiringSteps.interviewRoundId, roundId), eq(hiringSteps.source, "interview"))).run();
    tx.delete(interviewRounds).where(eq(interviewRounds.id, roundId)).run();
  });
  return row.uid;
}

export interface AddedInvite {
  roundId: string;
  roleId: string;
  round: string;
  job: string;
  /** Undo still works: within UNDO_WINDOW_MS and nothing written on it yet. */
  canUndo: boolean;
}

/** The interview an invite just became, for the "Added" note with its Undo. Null when it is gone or not from a calendar. */
export function addedInvite(db: AppDatabase, roundId: string, now: Date = new Date()): AddedInvite | null {
  const row = db
    .select({ round: interviewRounds, title: roles.title, company: companies.name })
    .from(calendarLinks)
    .innerJoin(interviewRounds, eq(calendarLinks.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(calendarLinks.roundId, roundId))
    .get();
  if (!row) return null;
  const r = row.round;
  return {
    roundId,
    roleId: r.roleId,
    round: r.name,
    job: row.company ? `${row.company}: ${row.title}` : row.title,
    canUndo: now.getTime() - r.createdAt.getTime() <= UNDO_WINDOW_MS && !r.debrief && !r.liveNotes,
  };
}

/** Marks an invite "Not an interview" so it leaves the list, Home and the pickers, or shows it again. */
export async function setInviteHidden(ctx: UnlockedContext, uid: string, hidden: boolean): Promise<void> {
  await ctx.calendars.setHidden(z.string().min(1).max(1000).parse(uid), hidden);
}

// ── Booking a planned round from an invite (job page, Rounds, Book it) ──────

/** Most invites offered in one round's Book it picker. */
export const MAX_JOB_INVITES = 60;

export interface JobInvite {
  uid: string;
  summary: string;
  /** Such as "Tue, Dec 15, 10:00 AM", in local time. */
  when: string;
  /** The time in the event's own zone, when it differs from local. */
  theirTime: string | null;
  allDay: boolean;
  /** How long the invite books, in minutes; it becomes the interview's call length. */
  minutes: number | null;
  feedName: string;
  meetingUrl: string | null;
  location: string | null;
  /** Invitees other than the calendar's owner, with their role when they are already one of the company's people. */
  interviewers: { name: string; role: string | null; known: boolean }[];
  /** Why the invite looks like it belongs to this job (a known person, the company's domain or name), or null. */
  match: string | null;
  /** Looks like an interview, or matches this job. Others are only shown on request. */
  likely: boolean;
  past: boolean;
}

export interface JobInvites {
  /** At least one calendar feed is connected. */
  connected: boolean;
  /** When the feeds were last read since unlock, or null when not yet. */
  fetchedAt: Date | null;
  /** Feeds whose last read failed, by name (never the link). */
  failing: string[];
  /** This job's matches first, then other likely interviews, then the rest; upcoming before past. */
  invites: JobInvite[];
}

const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Invites from the last calendar read that could book one of this job's
 * rounds: not yet on any job, not cancelled, coming up or from the past
 * LOOKBACK_DAYS. Uses only events already in memory; it never fetches.
 */
export async function invitesForJob(ctx: UnlockedContext, roleId: string, opts: CalendarDeps = {}): Promise<JobInvites> {
  const { db } = ctx.database;
  const stored = await ctx.calendars.list();
  if (!stored.length) return { connected: false, fetchedAt: null, failing: [], invites: [] };
  const now = opts.now ?? new Date();
  const timeZone = opts.timeZone ?? localTimeZone();
  const job = jobOptions(db).find((j) => j.roleId === roleId);
  const companyId = db.select({ companyId: roles.companyId }).from(roles).where(eq(roles.id, roleId)).get()?.companyId ?? null;
  const known = new Map<string, string | null>();
  if (companyId) {
    for (const p of db.select({ name: interviewers.name, role: interviewers.interviewRole }).from(interviewers).where(eq(interviewers.companyId, companyId)).all()) {
      known.set(nameKey(p.name), p.role);
    }
  }
  const linkedUids = new Set(db.select({ uid: calendarLinks.uid }).from(calendarLinks).all().map((l) => l.uid));
  const dismissedUids = await ctx.calendars.hiddenUids();
  const seen = new Set<string>();
  const found: { at: number; rank: number; view: JobInvite }[] = [];
  let fetchedAt: Date | null = null;
  for (const feed of stored) {
    const snap = ctx.calendars.snapshots.get(feed.id);
    if (!snap) continue;
    if (!fetchedAt || snap.fetchedAt > fetchedAt) fetchedAt = snap.fetchedAt;
    const owners = new Set(feed.ownerEmails);
    for (const event of snap.events) {
      if (!inWindow(event, now) || seen.has(event.uid) || linkedUids.has(event.uid)) continue;
      seen.add(event.uid);
      // Matched against this job alone, open or not: the user is already on its page.
      const match = job ? suggestJob(event, [{ ...job, open: true }]) : null;
      const signal = interviewSignal(event);
      const likely = !dismissedUids.has(event.uid) && (signal.likely || match !== null);
      const theirZone = event.zone && event.zone !== "UTC" && !event.allDay ? event.zone : null;
      const theirTime = theirZone && formatInZone(event.start, theirZone) !== formatInZone(event.start, timeZone) ? formatInZone(event.start, theirZone) : null;
      found.push({
        at: event.start.getTime(),
        rank: match ? 0 : likely ? 1 : 2,
        view: {
          uid: event.uid,
          summary: event.summary,
          when: formatInstant(event.start, timeZone, event.allDay),
          theirTime,
          allDay: event.allDay,
          minutes: eventMinutes(event),
          feedName: feed.name,
          meetingUrl: event.meetingUrl,
          location: event.location,
          interviewers: suggestedInterviewers(event, owners).map((name) => {
            const k = nameKey(name);
            return { name, role: known.get(k) ?? null, known: known.has(k) };
          }),
          match: match?.reason ?? null,
          likely,
          past: !isUpcoming(event, now),
        },
      });
    }
  }
  const invites = found
    .sort((a, b) => Number(a.view.past) - Number(b.view.past) || a.rank - b.rank || (a.view.past ? b.at - a.at : a.at - b.at))
    .slice(0, MAX_JOB_INVITES)
    .map((f) => f.view);
  const failing = (await listFeeds(ctx)).filter((f) => f.lastError).map((f) => f.name);
  return { connected: true, fetchedAt, failing, invites };
}

export const bookFromInviteSchema = z.object({
  uid: z.string().min(1).max(1000),
  interviewers: roundInputSchema.shape.interviewers,
  notes: roundInputSchema.shape.notes,
});
export type BookFromInviteInput = z.input<typeof bookFromInviteSchema>;

/**
 * Books a planned round from a calendar invite: the interview takes the
 * invite's date, time (local) and length, never times from the form, and follows the
 * invite from then on like one added on the Calendar invites page.
 */
export function bookStepFromInvite(ctx: UnlockedContext, stepId: string, input: BookFromInviteInput, deps: CalendarDeps = {}): string {
  const data = bookFromInviteSchema.parse(input);
  const found = findEvent(ctx, data.uid);
  if (!found || found.event.status === "cancelled") throw new CalendarError("EVENT_GONE");
  const { db } = ctx.database;
  if (db.select({ id: calendarLinks.id }).from(calendarLinks).where(eq(calendarLinks.uid, data.uid)).get()) throw new CalendarError("ALREADY_ASSIGNED");
  const { event, feedId } = found;
  const when = roundWhen(event, deps.timeZone ?? localTimeZone());
  const now = deps.now ?? new Date();
  return bookStep(db, stepId, { date: when.date, time: when.time, durationMinutes: eventMinutes(event), interviewers: data.interviewers, notes: data.notes }, (tx, roundId) => {
    logRoundActivity(tx, roundId, "Booked from a calendar invite", now);
    insertLink(tx, roundId, feedId, event, now);
  });
}

// ── Linked interviews ───────────────────────────────────────────────────────

export interface RoundCalendarInfo {
  meetingUrl: string | null;
  state: CalendarLinkState;
  note: string | null;
  summary: string;
}

export function roundCalendarInfo(db: AppDatabase, roundIds: readonly string[]): Map<string, RoundCalendarInfo> {
  const out = new Map<string, RoundCalendarInfo>();
  if (!roundIds.length) return out;
  for (const l of db.select().from(calendarLinks).where(inArray(calendarLinks.roundId, [...roundIds])).all()) {
    out.set(l.roundId, { meetingUrl: l.meetingUrl, state: l.state, note: l.changeNote, summary: l.summary });
  }
  return out;
}

/** Clears a change flag once the user has seen it. A cancelled or missing state stays visible. */
export function acknowledgeCalendarChange(db: AppDatabase, roundId: string): void {
  const res = db.update(calendarLinks).set({ changeNote: null, changedAt: null }).where(eq(calendarLinks.roundId, roundId)).run();
  if (res.changes === 0) throw new CalendarError("NOT_LINKED");
}

/** Stops following the calendar event; the interview stays as entered. */
export function unlinkCalendarEvent(db: AppDatabase, roundId: string): void {
  const res = db.delete(calendarLinks).where(eq(calendarLinks.roundId, roundId)).run();
  if (res.changes === 0) throw new CalendarError("NOT_LINKED");
}

/** How many linked interviews need a look, for Home and the Jobs page. */
export function calendarAttentionCount(db: AppDatabase): number {
  return db
    .select({ id: calendarLinks.id })
    .from(calendarLinks)
    .where(or(isNotNull(calendarLinks.changeNote), ne(calendarLinks.state, "ok")))
    .all().length;
}

// ── Possible interviews on the Home calendar ────────────────────────────────

export interface PossibleInterview {
  uid: string;
  summary: string;
  /** Local time as HH:MM, or null for an all-day event. */
  time: string | null;
  /** The job it looks like, when one matches. */
  job: string | null;
}

/**
 * Invites from the last calendar read that look like interviews or meetings
 * about a job (interview words, a hiring tool, a known person, the company's
 * domain or name) and are not on any job yet, by local date (YYYY-MM-DD),
 * from `from` to `to` inclusive. Uses only events already in memory, so the
 * map is empty until the calendars are read after unlock.
 */
export async function possibleInterviewDays(ctx: UnlockedContext, from: string, to: string, deps: CalendarDeps = {}): Promise<Map<string, PossibleInterview[]>> {
  const out = new Map<string, PossibleInterview[]>();
  const stored = await ctx.calendars.list();
  if (!stored.length) return out;
  const { db } = ctx.database;
  const timeZone = deps.timeZone ?? localTimeZone();
  const linked = new Set(db.select({ uid: calendarLinks.uid }).from(calendarLinks).all().map((l) => l.uid));
  const dismissedUids = await ctx.calendars.hiddenUids();
  const jobs = jobOptions(db);
  const labelOf = new Map(jobs.map((j) => [j.roleId, j.label]));
  const seen = new Set<string>();
  for (const feed of stored) {
    const snap = ctx.calendars.snapshots.get(feed.id);
    if (!snap) continue;
    for (const event of snap.events) {
      if (event.status === "cancelled" || linked.has(event.uid) || dismissedUids.has(event.uid) || seen.has(event.uid)) continue;
      seen.add(event.uid);
      const when = roundWhen(event, timeZone);
      if (when.date < from || when.date > to) continue;
      const match = suggestJob(event, jobs);
      if (!match && !interviewSignal(event).likely) continue;
      const list = out.get(when.date) ?? [];
      list.push({ uid: event.uid, summary: event.summary || "Untitled event", time: when.time, job: match ? (labelOf.get(match.roleId) ?? null) : null });
      out.set(when.date, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  return out;
}

/** Calendars older than this are read again when Home opens. */
export const STALE_AFTER_MS = 10 * 60_000;

/** Whether Home should read the calendars again: one is connected and none was read in the last STALE_AFTER_MS. */
export async function calendarsStale(ctx: UnlockedContext, now: Date = new Date()): Promise<boolean> {
  const feeds = await ctx.calendars.list();
  if (!feeds.length) return false;
  let newest = 0;
  for (const f of feeds) newest = Math.max(newest, ctx.calendars.snapshots.get(f.id)?.fetchedAt.getTime() ?? 0);
  return now.getTime() - newest > STALE_AFTER_MS;
}
