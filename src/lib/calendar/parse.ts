import ICAL from "ical.js";
import { resolveZone, zonedWallTimeToUtc } from "./zoned-time";

/*
 * Reads an iCalendar (.ics) feed into plain events. The feed is untrusted
 * input: the fetcher caps its size before it gets here, this module caps how
 * many events it looks at, and every text field is trimmed and length-capped.
 *
 * Recurring meetings (a series, or one changed instance of a series) are
 * skipped: interviews are one-off events, and expanding series would mostly
 * add stand-ups and one-on-ones to the list.
 */

export const MAX_FEED_EVENTS = 20_000;
const MAX_TEXT = 500;
const MAX_HAYSTACK = 4_000;
const MAX_ATTENDEES = 40;

export interface FeedPerson {
  name: string | null;
  email: string | null;
}

export interface FeedEvent {
  uid: string;
  sequence: number;
  status: "confirmed" | "tentative" | "cancelled";
  start: Date;
  end: Date | null;
  allDay: boolean;
  /** The IANA zone the event was written in, when it named one. */
  zone: string | null;
  summary: string;
  location: string | null;
  meetingUrl: string | null;
  organizer: FeedPerson | null;
  /** People invited, without rooms and other resources. */
  attendees: FeedPerson[];
  /**
   * Lowercased summary, location, description, organizer and attendees, used
   * only to suggest a job and spot interviews. Held in memory; for kept
   * invites (see feed-store.ts) also sealed on disk, capped at 4,000 characters.
   */
  haystack: string;
}

export interface ParsedFeed {
  /** X-WR-CALNAME, when present. */
  calendarName: string | null;
  events: FeedEvent[];
  /** Recurring series and their instances, left out. */
  skippedRecurring: number;
  /** True when the feed had more events than MAX_FEED_EVENTS. */
  truncated: boolean;
}

export class FeedParseError extends Error {
  constructor(readonly code: "NOT_A_CALENDAR" | "PARSE_FAILED") {
    super(code === "NOT_A_CALENDAR" ? "That link did not return a calendar." : "The calendar could not be read.");
    this.name = "FeedParseError";
  }
}

/** Video-meeting hosts whose links are attached to a round. Anything else is ignored. */
const MEETING_HOSTS = [
  "zoom.us",
  "zoomgov.com",
  "teams.microsoft.com",
  "teams.live.com",
  "meet.google.com",
  "webex.com",
  "chime.aws",
  "whereby.com",
  "gotomeeting.com",
  "bluejeans.com",
  "around.co",
];

const clean = (v: unknown, max = MAX_TEXT): string | null => {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};

/** The first https link to a known video-meeting host in the text, or null. */
export function findMeetingUrl(...texts: (string | null | undefined)[]): string | null {
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(/https:\/\/[^\s<>"'()]+/gi)) {
      let url: URL;
      try {
        url = new URL(match[0].replace(/[.,;:!?\]]+$/, ""));
      } catch {
        continue;
      }
      const host = url.hostname.toLowerCase();
      if (url.username || url.password) continue;
      if (MEETING_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return url.toString().slice(0, 1000);
    }
  }
  return null;
}

function person(prop: ICAL.Property | null): FeedPerson | null {
  if (!prop) return null;
  const value = prop.getFirstValue();
  const raw = typeof value === "string" ? value : "";
  const email = /^mailto:/i.test(raw) ? raw.slice(7).trim().toLowerCase() : raw.includes("@") ? raw.trim().toLowerCase() : "";
  const cn = prop.getParameter("cn");
  const name = clean(Array.isArray(cn) ? cn[0] : cn, 120);
  const validEmail = /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) ? email : null;
  if (!name && !validEmail) return null;
  return { name: name && name.toLowerCase() !== validEmail ? name.replace(/^"|"$/g, "") : null, email: validEmail };
}

/**
 * The instant an ICAL.Time stands for. Times with a zone the file defines (or
 * UTC) convert directly. A TZID the file does not define is resolved by name,
 * including Windows names. A floating time, or a zone that cannot be resolved,
 * is read in `fallbackZone`, the local zone.
 */
function toInstant(time: ICAL.Time, tzid: string | null, fallbackZone: string): { at: Date; zone: string | null } {
  if (time.isDate) return { at: new Date(Date.UTC(time.year, time.month - 1, time.day)), zone: null };
  const zoneId = time.zone?.tzid;
  if (zoneId && zoneId !== "floating") {
    return { at: time.toJSDate(), zone: zoneId === "UTC" ? "UTC" : resolveZone(zoneId) };
  }
  const zone = resolveZone(tzid) ?? fallbackZone;
  return {
    at: zonedWallTimeToUtc({ year: time.year, month: time.month, day: time.day, hour: time.hour, minute: time.minute, second: time.second }, zone),
    zone: tzid ? resolveZone(tzid) : null,
  };
}

function tzidOf(component: ICAL.Component, name: string): string | null {
  const value = component.getFirstProperty(name)?.getParameter("tzid");
  return typeof value === "string" ? value : null;
}

/** Parses feed text. Throws FeedParseError when it is not a readable calendar. */
export function parseFeed(text: string, fallbackZone: string): ParsedFeed {
  const body = text.replace(/^\uFEFF/, "").trimStart();
  if (!/^BEGIN:VCALENDAR/i.test(body)) throw new FeedParseError("NOT_A_CALENDAR");

  let root: ICAL.Component;
  try {
    root = new ICAL.Component(ICAL.parse(body) as unknown[]);
  } catch {
    throw new FeedParseError("PARSE_FAILED");
  }
  if (root.name !== "vcalendar") throw new FeedParseError("NOT_A_CALENDAR");

  const vevents = root.getAllSubcomponents("vevent");
  const truncated = vevents.length > MAX_FEED_EVENTS;
  const events: FeedEvent[] = [];
  let skippedRecurring = 0;

  for (const vevent of vevents.slice(0, MAX_FEED_EVENTS)) {
    try {
      if (vevent.hasProperty("rrule") || vevent.hasProperty("rdate") || vevent.hasProperty("recurrence-id")) {
        skippedRecurring += 1;
        continue;
      }
      const event = new ICAL.Event(vevent);
      const uid = clean(event.uid, 1000);
      if (!uid || !event.startDate) continue;

      const start = toInstant(event.startDate, tzidOf(vevent, "dtstart"), fallbackZone);
      if (Number.isNaN(start.at.getTime())) continue;
      const endTime = vevent.hasProperty("dtend") || vevent.hasProperty("duration") ? event.endDate : null;
      const end = endTime ? toInstant(endTime, tzidOf(vevent, "dtend"), fallbackZone).at : null;

      const rawStatus = String(vevent.getFirstPropertyValue("status") ?? "").toUpperCase();
      const status = rawStatus === "CANCELLED" ? "cancelled" : rawStatus === "TENTATIVE" ? "tentative" : "confirmed";
      const summary = clean(event.summary) ?? "(No title)";
      const location = clean(event.location);
      const description = typeof event.description === "string" ? event.description.slice(0, 20_000) : "";
      const urlProp = vevent.getFirstPropertyValue("url");
      const conference = vevent.getFirstPropertyValue("x-google-conference");

      const attendees: FeedPerson[] = [];
      for (const prop of vevent.getAllProperties("attendee")) {
        const cutype = String(prop.getParameter("cutype") ?? "INDIVIDUAL").toUpperCase();
        if (cutype === "ROOM" || cutype === "RESOURCE") continue;
        const p = person(prop);
        if (p) attendees.push(p);
        if (attendees.length >= MAX_ATTENDEES) break;
      }
      const organizer = person(vevent.getFirstProperty("organizer"));
      const people = [organizer, ...attendees].flatMap((p) => (p ? [`${p.name ?? ""} ${p.email ?? ""}`] : []));

      events.push({
        uid,
        sequence: Number(vevent.getFirstPropertyValue("sequence") ?? 0) || 0,
        status,
        start: start.at,
        end: end && !Number.isNaN(end.getTime()) ? end : null,
        allDay: event.startDate.isDate,
        zone: start.zone,
        summary,
        location,
        meetingUrl: findMeetingUrl(
          typeof conference === "string" ? conference : null,
          location,
          typeof urlProp === "string" ? urlProp : null,
          description,
        ),
        organizer,
        attendees,
        haystack: [summary, location ?? "", description, ...people].join("\n").toLowerCase().slice(0, MAX_HAYSTACK),
      });
    } catch {
      // One malformed event does not stop the rest of the feed.
      continue;
    }
  }

  const name = root.getFirstPropertyValue("x-wr-calname");
  return { calendarName: clean(typeof name === "string" ? name : null, 200), events, skippedRecurring, truncated };
}
