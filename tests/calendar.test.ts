import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { FeedError, isPublicAddress, normalizeFeedUrl, publicOnlyLookup } from "@/lib/calendar/fetch-feed";
import { domainLabel, interviewSignal, nameFromEmail, normalizeCompany, suggestedInterviewers, suggestJob } from "@/lib/calendar/match";
import { findMeetingUrl, parseFeed } from "@/lib/calendar/parse";
import { localDateTime, resolveZone, zonedWallTimeToUtc } from "@/lib/calendar/zoned-time";
import { loadConfig } from "@/lib/config";
import { calendarLinks, interviewRounds } from "@/lib/db/schema";
import {
  acknowledgeCalendarChange,
  addFeed,
  assignEvent,
  bookStepFromInvite,
  calendarAttentionCount,
  calendarInbox,
  CalendarError,
  feedService,
  hostIsOrUnder,
  guessRoundName,
  invitesForJob,
  listFeeds,
  possibleInterviewDays,
  calendarsStale,
  ownerEmailsFor,
  refreshFeeds,
  removeFeed,
  pickStep,
  roundCalendarInfo,
  setInviteHidden,
  undoAssign,
  unlinkCalendarEvent,
} from "@/lib/services/calendar-sync";
import { addPerson } from "@/lib/services/companies";
import { addStep, listProcess } from "@/lib/services/hiring-process";
import { createJob, getJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic calendars only: invented companies, people and links.

const TZ = "America/Chicago";
const NOW = new Date("2026-12-11T15:00:00Z");

const VTZ_PACIFIC = `BEGIN:VTIMEZONE
TZID:Pacific Standard Time
BEGIN:STANDARD
DTSTART:16010101T020000
TZOFFSETFROM:-0700
TZOFFSETTO:-0800
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:-0800
TZOFFSETTO:-0700
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE`;

interface EventSpec {
  uid: string;
  start: string;
  end?: string;
  summary: string;
  extra?: string;
}

function ics(events: EventSpec[], name = "evan.sample@example.com"): string {
  const body = events
    .map(
      (e) => `BEGIN:VEVENT
UID:${e.uid}
DTSTAMP:20261201T000000Z
${e.start}
${e.end ?? ""}
SUMMARY:${e.summary}
${e.extra ?? ""}
END:VEVENT`,
    )
    .join("\n");
  return `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Synthetic//EN\nX-WR-CALNAME:${name}\n${VTZ_PACIFIC}\n${body}\nEND:VCALENDAR\n`.replace(/\n\n+/g, "\n").replace(/\n/g, "\r\n");
}

const PANEL: EventSpec = {
  uid: "panel-1@larkspur.example",
  start: "DTSTART;TZID=Pacific Standard Time:20261215T090000",
  end: "DTEND;TZID=Pacific Standard Time:20261215T100000",
  summary: "Interview: Panel with Larkspur Data",
  extra: [
    "ORGANIZER;CN=Rae Recruiter:mailto:rae@larkspurdata.example",
    "ATTENDEE;CN=Cara Lin;CUTYPE=INDIVIDUAL:mailto:cara@larkspurdata.example",
    "ATTENDEE;CN=Evan Sample:mailto:evan.sample@example.com",
    "ATTENDEE;CN=Board Room 4;CUTYPE=ROOM:mailto:room4@larkspurdata.example",
    "LOCATION:https://zoom.us/j/123456789?pwd=synthetic",
    "DESCRIPTION:Join at https://zoom.us/j/123456789?pwd=synthetic\\nSee you then.",
  ].join("\n"),
};
const DENTIST: EventSpec = { uid: "dentist-1", start: "DTSTART:20261216T150000Z", summary: "Dentist" };
const STANDUP: EventSpec = { uid: "standup-1", start: "DTSTART:20261216T150000Z", summary: "Interview prep standup", extra: "RRULE:FREQ=DAILY" };
const ALL_DAY: EventSpec = { uid: "allday-1", start: "DTSTART;VALUE=DATE:20261220", summary: "Recruiter screen (hold the day)" };

describe("time zones", () => {
  it("converts wall times in a named zone to UTC, across daylight saving", () => {
    expect(zonedWallTimeToUtc({ year: 2026, month: 12, day: 15, hour: 9, minute: 0, second: 0 }, "America/Los_Angeles").toISOString()).toBe("2026-12-15T17:00:00.000Z");
    expect(zonedWallTimeToUtc({ year: 2026, month: 7, day: 15, hour: 9, minute: 0, second: 0 }, "America/Los_Angeles").toISOString()).toBe("2026-07-15T16:00:00.000Z");
    expect(localDateTime(new Date("2026-12-15T17:00:00Z"), TZ)).toEqual({ date: "2026-12-15", time: "11:00" });
    expect(localDateTime(new Date("2026-12-16T05:30:00Z"), TZ)).toEqual({ date: "2026-12-15", time: "23:30" });
  });

  it("resolves IANA and common Windows zone names", () => {
    expect(resolveZone("Europe/London")).toBe("Europe/London");
    expect(resolveZone("Eastern Standard Time")).toBe("America/New_York");
    expect(resolveZone("Not A Zone")).toBeNull();
  });
});

describe("feed parsing", () => {
  it("reads events with their own zones, attendees, meeting links and status", () => {
    const feed = parseFeed(ics([PANEL, DENTIST, STANDUP, ALL_DAY]), TZ);
    expect(feed.calendarName).toBe("evan.sample@example.com");
    expect(feed.skippedRecurring).toBe(1);
    const panel = feed.events.find((e) => e.uid === PANEL.uid)!;
    expect(panel.start.toISOString()).toBe("2026-12-15T17:00:00.000Z");
    expect(panel.zone).toBe("America/Los_Angeles");
    expect(panel.attendees.map((a) => a.name)).toEqual(["Cara Lin", "Evan Sample"]);
    expect(panel.organizer).toEqual({ name: "Rae Recruiter", email: "rae@larkspurdata.example" });
    expect(panel.meetingUrl).toBe("https://zoom.us/j/123456789?pwd=synthetic");
    const allDay = feed.events.find((e) => e.uid === ALL_DAY.uid)!;
    expect(allDay.allDay).toBe(true);
    expect(allDay.start.toISOString()).toBe("2026-12-20T00:00:00.000Z");
  });

  it("reads a TZID with no VTIMEZONE block by name, and a floating time as local", () => {
    const feed = parseFeed(
      ics([
        { uid: "a", start: "DTSTART;TZID=America/New_York:20261215T100000", summary: "Interview" },
        { uid: "b", start: "DTSTART:20261215T100000", summary: "Interview" },
      ]),
      TZ,
    );
    expect(feed.events[0]!.start.toISOString()).toBe("2026-12-15T15:00:00.000Z");
    expect(feed.events[1]!.start.toISOString()).toBe("2026-12-15T16:00:00.000Z");
  });

  it("refuses something that is not a calendar, and skips a broken event without failing the feed", () => {
    expect(() => parseFeed("<!doctype html><title>Sign in</title>", TZ)).toThrow(/not return a calendar/);
    const feed = parseFeed(ics([{ uid: "bad", start: "DTSTART:notadate", summary: "Broken" }, DENTIST]), TZ);
    expect(feed.events.map((e) => e.uid)).toEqual(["dentist-1"]);
  });

  it("keeps only meeting links on known video hosts", () => {
    expect(findMeetingUrl("call https://evil.example/zoom.us/j/1 or https://teams.microsoft.com/l/meetup-join/abc.")).toBe("https://teams.microsoft.com/l/meetup-join/abc");
    expect(findMeetingUrl("https://zoom.us.evil.example/j/1")).toBeNull();
  });
});

describe("feed links and fetching", () => {
  it("accepts https and webcal links, refuses http, credentials, ports and local hosts", () => {
    expect(normalizeFeedUrl("webcal://calendar.example.com/a.ics").toString()).toBe("https://calendar.example.com/a.ics");
    const code = (raw: string) => {
      try {
        normalizeFeedUrl(raw);
        return "ok";
      } catch (err) {
        return (err as FeedError).code;
      }
    };
    expect(code("http://calendar.example.com/a.ics")).toBe("NOT_HTTPS");
    expect(code("https://user:pw@calendar.example.com/a.ics")).toBe("INVALID_URL");
    expect(code("https://calendar.example.com:8443/a.ics")).toBe("INVALID_URL");
    expect(code("https://localhost/a.ics")).toBe("PRIVATE_ADDRESS");
    expect(code("https://127.0.0.1/a.ics")).toBe("PRIVATE_ADDRESS");
    expect(code("https://[::1]/a.ics")).toBe("PRIVATE_ADDRESS");
    expect(code("https://192.168.1.10/a.ics")).toBe("PRIVATE_ADDRESS");
    expect(code("file:///etc/passwd")).toBe("INVALID_URL");
    expect(code("not a link")).toBe("INVALID_URL");
  });

  it("tells public addresses from private and reserved ones", () => {
    for (const ip of ["10.1.2.3", "172.20.0.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ["8.8.8.8", "142.250.80.46", "2606:4700:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it("refuses, at connect time, a host name that resolves to this computer", async () => {
    const code = await new Promise<string | undefined>((resolve) => publicOnlyLookup("localhost", { all: true }, (err) => resolve(err?.code)));
    expect(code).toBe("EPRIVATE");
  });

  it("never puts the link in an error message", () => {
    for (const code of ["NOT_FOUND", "FORBIDDEN", "TIMEOUT", "NETWORK"] as const) {
      expect(new FeedError(code).message).not.toMatch(/https?:|private-/);
    }
  });

  it("names the service and finds the owner's address without exposing the link", () => {
    const google = new URL("https://calendar.google.com/calendar/ical/evan.sample%40example.com/private-0123abcd/basic.ics");
    expect(feedService(google.toString())).toBe("Google Calendar");
    expect(feedService("https://outlook.office365.com/owa/calendar/x/y/calendar.ics")).toBe("Outlook");
    expect(ownerEmailsFor(google, null)).toEqual(["evan.sample@example.com"]);
  });

  it("matches a service by whole host labels, not by substring", () => {
    expect(hostIsOrUnder("outlook.office365.com", "office365.com")).toBe(true);
    expect(hostIsOrUnder("office365.com", "office365.com")).toBe(true);
    expect(hostIsOrUnder("Outlook.Live.com.", "live.com")).toBe(true);
    expect(hostIsOrUnder("evil-office365.com", "office365.com")).toBe(false);
    expect(hostIsOrUnder("office365.com.example.net", "office365.com")).toBe(false);

    expect(feedService("https://outlook.live.com/owa/calendar/a/b/calendar.ics")).toBe("Outlook");
    expect(feedService("https://p01-caldav.icloud.com/published/2/abc")).toBe("iCloud");
    // Look-alike hosts get their own name, never a trusted service's label.
    expect(feedService("https://outlook-calendar.example.net/feed.ics")).toBe("outlook-calendar.example.net");
    expect(feedService("https://notoffice365.com/feed.ics")).toBe("notoffice365.com");
    expect(feedService("https://calendar.google.com.example.net/feed.ics")).toBe("calendar.google.com.example.net");
    expect(feedService("https://myicloud.com/feed.ics")).toBe("myicloud.com");
  });

  it("skips Google's shared calendar ids but keeps look-alike addresses", () => {
    const group = new URL("https://calendar.google.com/calendar/ical/team%40group.calendar.google.com/private-0123abcd/basic.ics");
    expect(ownerEmailsFor(group, null)).toEqual([]);
    const lookalike = new URL("https://calendar.google.com/calendar/ical/sam%40notcalendar.google.com/private-0123abcd/basic.ics");
    expect(ownerEmailsFor(lookalike, null)).toEqual(["sam@notcalendar.google.com"]);
  });
});

describe("matching", () => {
  const feed = parseFeed(ics([PANEL, DENTIST]), TZ);
  const panel = feed.events.find((e) => e.uid === PANEL.uid)!;
  const dentist = feed.events.find((e) => e.uid === DENTIST.uid)!;

  it("spots interviews and leaves other events out", () => {
    expect(interviewSignal(panel).likely).toBe(true);
    expect(interviewSignal(dentist).likely).toBe(false);
    expect(interviewSignal({ ...dentist, haystack: "sync\ninvite from scheduling@greenhouse.io" }).reasons[0]).toMatch(/greenhouse/);
  });

  it("suggests a job by interviewer, email domain or company name, never a closed one", () => {
    const jobs = [
      { roleId: "r1", title: "Director", company: "Larkspur Data, Inc.", interviewers: [], open: true },
      { roleId: "r2", title: "VP", company: "Juniper Labs", interviewers: ["Cara Lin"], open: false },
    ];
    expect(suggestJob(panel, jobs)).toMatchObject({ roleId: "r1" });
    expect(suggestJob(panel, jobs)!.reason).toMatch(/larkspurdata/);
    expect(suggestJob(dentist, jobs)).toBeNull();
    expect(normalizeCompany("Larkspur Data, Inc.")).toBe("larkspur data");
    expect(domainLabel("a@mail.larkspurdata.co.uk")).toBe("larkspurdata");
    expect(domainLabel("a@gmail.com")).toBeNull();
  });

  it("makes names from addresses when the invite has none, as Google feeds often do, and skips machine addresses", () => {
    const google = parseFeed(
      ics([
        {
          uid: "g1",
          start: "DTSTART:20261215T170000Z",
          summary: "Interview",
          extra: [
            "ORGANIZER;CN=scheduling@greenhouse.io:mailto:no-reply@greenhouse.io",
            "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=cara.lin@larkspurdata.example;X-NUM-GUESTS=0:mailto:cara.lin@larkspurdata.example",
            "ATTENDEE;CUTYPE=INDIVIDUAL;CN=evan.sample@example.com:mailto:evan.sample@example.com",
            "ATTENDEE;CUTYPE=INDIVIDUAL;CN=Board Room:mailto:c_123@resource.calendar.google.com",
          ].join("\n"),
        },
      ]),
      TZ,
    ).events[0]!;
    expect(suggestedInterviewers(google, new Set(["evan.sample@example.com"]))).toEqual(["Cara Lin"]);
    expect(nameFromEmail("dev_patel+jobs@larkspurdata.example")).toBe("Dev Patel");
    expect(nameFromEmail("no-reply@greenhouse.io")).toBeNull();
  });

  it("pre-fills interviewers without the calendar's owner", () => {
    expect(suggestedInterviewers(panel, new Set(["evan.sample@example.com"]))).toEqual(["Cara Lin"]);
    expect(guessRoundName("Interview: Panel with Larkspur Data")).toBe("Panel");
    expect(guessRoundName("Chat with Dana")).toBe("Chat with Dana");
  });
});

describe("calendar sync service", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let feedText: string;
  const LINK = "https://calendar.google.com/calendar/ical/evan.sample%40example.com/private-SECRET0123/basic.ics";
  const deps = () => ({ fetch: async () => feedText, now: NOW, timeZone: TZ });

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    feedText = ics([PANEL, DENTIST, ALL_DAY]);
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const newJob = () =>
    createJob(ctx, {
      company: "Larkspur Data",
      role: "Director of Solutions Engineering",
      pay: null,
      round: { name: "Recruiter screen", date: "2026-12-01", time: null, interviewers: [], notes: null },
    });

  it("stores the link sealed, never in the database or on disk in plain text", async () => {
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const [feed] = await listFeeds(ctx);
    expect(feed).toMatchObject({ name: "Gmail", service: "Google Calendar", lastError: null, lastEventCount: 3 });
    expect(JSON.stringify(feed)).not.toContain("SECRET0123");
    const onDisk = readFileSync(ctx.calendars.file, "utf8");
    expect(onDisk).not.toContain("SECRET0123");
    expect(onDisk).not.toContain("calendar.google.com");
    await expect(addFeed(ctx, { name: "Again", url: LINK }, deps())).rejects.toMatchObject({ code: "DUPLICATE_FEED" });
  });

  it("does not save a link that cannot be read", async () => {
    await expect(addFeed(ctx, { name: "Bad", url: LINK }, { ...deps(), fetch: async () => "<html>login</html>" })).rejects.toMatchObject({ code: "NOT_A_CALENDAR" });
    expect(await listFeeds(ctx)).toEqual([]);
  });

  it("lists likely interviews with a suggestion, and assigns one only when asked", async () => {
    const roleId = await newJob();
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const inbox = await calendarInbox(ctx, deps());
    expect(inbox.candidates.map((c) => c.uid)).toEqual([PANEL.uid, ALL_DAY.uid]);
    expect(inbox.hidden).toBe(1);
    const panel = inbox.candidates[0]!;
    expect(panel).toMatchObject({ when: "Tue, Dec 15, 11:00 AM", theirTime: "9:00 AM PST", roundName: "Panel", interviewers: ["Cara Lin"] });
    expect(panel.suggestion?.roleId).toBe(roleId);
    expect(panel.invited).not.toContain("Evan Sample");
    // Suggesting is not assigning.
    expect(getJob(ctx.database.db, roleId)!.rounds).toHaveLength(1);
    expect((await calendarInbox(ctx, { ...deps(), all: true })).candidates).toHaveLength(3);

    const { roundId } = assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: ["Cara Lin"] }, deps());
    const job = getJob(ctx.database.db, roleId)!;
    expect(job.rounds.find((r) => r.id === roundId)).toMatchObject({ date: "2026-12-15", time: "11:00", interviewers: ["Cara Lin"] });
    expect(roundCalendarInfo(ctx.database.db, [roundId]).get(roundId)).toMatchObject({ meetingUrl: "https://zoom.us/j/123456789?pwd=synthetic", state: "ok", note: null });
    const after = await calendarInbox(ctx, deps());
    expect(after.candidates.map((c) => c.uid)).toEqual([ALL_DAY.uid]);
    expect(after.assigned).toBe(1);
    expect(() => assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps())).toThrow(CalendarError);
  });

  it("also lists interviews from the past four weeks, most recent first, after the upcoming ones", async () => {
    feedText = ics([
      PANEL,
      { uid: "past-recent", start: "DTSTART:20261209T150000Z", end: "DTEND:20261209T160000Z", summary: "Recruiter screen: Larkspur Data" },
      { uid: "past-older", start: "DTSTART:20261120T150000Z", end: "DTEND:20261120T160000Z", summary: "Interview with Juniper Labs" },
      { uid: "past-too-old", start: "DTSTART:20261101T150000Z", end: "DTEND:20261101T160000Z", summary: "Interview with Old Co" },
    ]);
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const inbox = await calendarInbox(ctx, deps());
    expect(inbox.candidates.map((c) => [c.uid, c.past])).toEqual([
      [PANEL.uid, false],
      ["past-recent", true],
      ["past-older", true],
    ]);
    const roleId = await newJob();
    const { roundId } = assignEvent(ctx, { uid: "past-recent", roleId, company: null, role: null, roundName: "Recruiter screen", interviewers: [] }, deps());
    expect(getJob(ctx.database.db, roleId)!.rounds.find((r) => r.id === roundId)).toMatchObject({ date: "2026-12-09", time: "09:00" });
  });

  it("makes a new job from an event, and keeps all-day events as date only", async () => {
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const { roleId } = assignEvent(ctx, { uid: ALL_DAY.uid, roleId: null, company: "Juniper Labs", role: "VP Sales Engineering", roundName: "Recruiter screen", interviewers: [] }, deps());
    const job = getJob(ctx.database.db, roleId)!;
    expect(job).toMatchObject({ company: "Juniper Labs", title: "VP Sales Engineering" });
    expect(job.rounds[0]).toMatchObject({ date: "2026-12-20", time: null });
  });

  it("moves a rescheduled interview and flags it until acknowledged", async () => {
    const roleId = await newJob();
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const { roundId } = assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps());

    feedText = ics([{ ...PANEL, start: "DTSTART;TZID=Pacific Standard Time:20261217T130000", extra: `${PANEL.extra}\nSEQUENCE:2` }, DENTIST]);
    const result = await refreshFeeds(ctx, deps());
    expect(result).toEqual({ feeds: 1, failed: 0, changed: 1 });
    const round = ctx.database.db.select().from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()!;
    expect(round).toMatchObject({ date: "2026-12-17", time: "15:00" });
    const info = roundCalendarInfo(ctx.database.db, [roundId]).get(roundId)!;
    expect(info.note).toBe("Moved from Tue, Dec 15, 11:00 AM to Thu, Dec 17, 3:00 PM.");
    expect(calendarAttentionCount(ctx.database.db)).toBe(1);

    // Refreshing again with no change adds nothing.
    expect((await refreshFeeds(ctx, deps())).changed).toBe(0);
    acknowledgeCalendarChange(ctx.database.db, roundId);
    expect(calendarAttentionCount(ctx.database.db)).toBe(0);
  });

  it("flags a cancelled or vanished interview but keeps the round", async () => {
    const roleId = await newJob();
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const { roundId } = assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps());

    feedText = ics([{ ...PANEL, extra: `${PANEL.extra}\nSTATUS:CANCELLED` }]);
    await refreshFeeds(ctx, deps());
    expect(roundCalendarInfo(ctx.database.db, [roundId]).get(roundId)).toMatchObject({ state: "cancelled", note: "Cancelled in your calendar." });

    feedText = ics([DENTIST]);
    await refreshFeeds(ctx, deps());
    expect(roundCalendarInfo(ctx.database.db, [roundId]).get(roundId)!.state).toBe("missing");
    acknowledgeCalendarChange(ctx.database.db, roundId);
    // The state stays visible until the user deletes or unlinks the interview.
    expect(calendarAttentionCount(ctx.database.db)).toBe(1);
    unlinkCalendarEvent(ctx.database.db, roundId);
    expect(calendarAttentionCount(ctx.database.db)).toBe(0);
    expect(getJob(ctx.database.db, roleId)!.rounds.some((r) => r.id === roundId)).toBe(true);
  });

  it("does not flag a past interview that dropped out of the feed", async () => {
    const roleId = await newJob();
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps());
    feedText = ics([DENTIST]);
    await refreshFeeds(ctx, { ...deps(), now: new Date("2027-01-10T00:00:00Z") });
    expect(calendarAttentionCount(ctx.database.db)).toBe(0);
  });

  it("records a failing feed's error without the link, and keeps going", async () => {
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const result = await refreshFeeds(ctx, { ...deps(), fetch: async () => Promise.reject(new FeedError("FORBIDDEN")) });
    expect(result.failed).toBe(1);
    const [feed] = await listFeeds(ctx);
    expect(feed!.lastError).toMatch(/refused the link/);
    expect(feed!.lastError).not.toContain("SECRET");
  });

  it("forgets fetched events when the vault locks except the kept invites, and removing a feed unlinks its interviews", async () => {
    const roleId = await newJob();
    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const { roundId } = assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps());
    const [feed] = await listFeeds(ctx);
    await removeFeed(ctx, feed!.id);
    expect(ctx.database.db.select().from(calendarLinks).all()).toEqual([]);
    expect(getJob(ctx.database.db, roleId)!.rounds.some((r) => r.id === roundId)).toBe(true);

    await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
    const store = ctx.calendars;
    expect(store.snapshots.size).toBe(1);
    runtime.lock();
    expect(store.snapshots.size).toBe(0);
    await runtime.unlock(PASSPHRASE);
    ctx = runtime.require();
    expect(await listFeeds(ctx)).toHaveLength(1);
    // Only the invites that look like interviews come back from the sealed copy; the rest are read again from the feed.
    expect((await calendarInbox(ctx, { ...deps(), all: true })).candidates.map((c) => c.uid).sort()).toEqual([ALL_DAY.uid, PANEL.uid].sort());
  });
  describe("booking a planned round from an invite", () => {
    const OTHER: EventSpec = { uid: "juniper-1", start: "DTSTART:20261217T160000Z", end: "DTEND:20261217T170000Z", summary: "Interview with Juniper Labs" };

    it("says when no calendar is connected or none has been read yet", async () => {
      const roleId = await newJob();
      expect(await invitesForJob(ctx, roleId, deps())).toEqual({ connected: false, fetchedAt: null, failing: [], invites: [] });
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      ctx.calendars.snapshots.clear();
      expect(await invitesForJob(ctx, roleId, deps())).toMatchObject({ connected: true, fetchedAt: null, invites: [] });
    });

    it("lists this job's invites first, then other interviews, then other events, with known people's roles", async () => {
      feedText = ics([OTHER, PANEL, DENTIST, ALL_DAY]);
      const roleId = await newJob();
      const companyId = getJob(ctx.database.db, roleId)!.companyId!;
      addPerson(ctx.database.db, companyId, { name: "cara lin", interviewRole: "Hiring manager" });
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const { invites } = await invitesForJob(ctx, roleId, deps());
      expect(invites.map((i) => [i.uid, i.likely, i.match !== null])).toEqual([
        [PANEL.uid, true, true],
        [OTHER.uid, true, false],
        [ALL_DAY.uid, true, false],
        [DENTIST.uid, false, false],
      ]);
      const panel = invites[0]!;
      expect(panel.match).toContain("cara lin is invited");
      expect(panel.minutes).toBe(60);
      expect(panel.interviewers).toContainEqual({ name: "Cara Lin", role: "Hiring manager", known: true });
      expect(panel.interviewers.map((p) => p.name)).not.toContain("Evan Sample");
    });

    it("books the round at the invite's time, links the invite, and drops it from the pickers", async () => {
      const roleId = await newJob();
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const stepId = addStep(ctx.database.db, roleId, { name: "Panel interview" });
      const roundId = bookStepFromInvite(ctx, stepId, { uid: PANEL.uid, interviewers: [{ name: "Cara Lin", role: "Peer" }], notes: "Bring the demo" }, deps());
      const round = getJob(ctx.database.db, roleId)!.rounds.find((r) => r.id === roundId)!;
      expect(round).toMatchObject({ name: "Panel interview", date: "2026-12-15", time: "11:00", durationMinutes: 60, interviewers: ["Cara Lin"], notes: "Bring the demo" });
      expect(roundCalendarInfo(ctx.database.db, [roundId]).get(roundId)).toMatchObject({ state: "ok", meetingUrl: "https://zoom.us/j/123456789?pwd=synthetic" });
      const step = listProcess(ctx.database.db, roleId, "2026-12-11").find((s) => s.id === stepId)!;
      expect(step.interview?.id).toBe(roundId);
      expect((await invitesForJob(ctx, roleId, deps())).invites.map((i) => i.uid)).not.toContain(PANEL.uid);
      expect((await calendarInbox(ctx, deps())).candidates.map((c) => c.uid)).not.toContain(PANEL.uid);

      // The invite moves: the booked round follows it and is flagged.
      feedText = ics([{ ...PANEL, start: "DTSTART;TZID=Pacific Standard Time:20261216T090000", end: "DTEND;TZID=Pacific Standard Time:20261216T100000", extra: `${PANEL.extra}\nSEQUENCE:2` }]);
      await refreshFeeds(ctx, deps());
      expect(getJob(ctx.database.db, roleId)!.rounds.find((r) => r.id === roundId)).toMatchObject({ date: "2026-12-16", durationMinutes: 60 });
      expect(calendarAttentionCount(ctx.database.db)).toBe(1);

      // The invite is shortened: the call length follows it and the change is noted.
      feedText = ics([{ ...PANEL, start: "DTSTART;TZID=Pacific Standard Time:20261216T090000", end: "DTEND;TZID=Pacific Standard Time:20261216T094500", extra: `${PANEL.extra}\nSEQUENCE:3` }]);
      await refreshFeeds(ctx, deps());
      expect(getJob(ctx.database.db, roleId)!.rounds.find((r) => r.id === roundId)).toMatchObject({ date: "2026-12-16", durationMinutes: 45 });
      expect(roundCalendarInfo(ctx.database.db, [roundId]).get(roundId)?.note).toContain("Now 45 minutes long.");
    });

    it("gives an all-day invite no call length", async () => {
      const roleId = await newJob();
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const stepId = addStep(ctx.database.db, roleId, { name: "Onsite" });
      const roundId = bookStepFromInvite(ctx, stepId, { uid: ALL_DAY.uid, interviewers: [], notes: null }, deps());
      expect(getJob(ctx.database.db, roleId)!.rounds.find((r) => r.id === roundId)?.durationMinutes).toBeNull();
    });

    it("refuses an invite already on a job, a gone one, and a round already booked, without leaving a half booking", async () => {
      const roleId = await newJob();
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps());
      const stepId = addStep(ctx.database.db, roleId, { name: "Onsite" });
      expect(() => bookStepFromInvite(ctx, stepId, { uid: PANEL.uid, interviewers: [], notes: null }, deps())).toThrow(CalendarError);
      expect(() => bookStepFromInvite(ctx, stepId, { uid: "no-such-event", interviewers: [], notes: null }, deps())).toThrow(CalendarError);
      const before = ctx.database.db.select().from(interviewRounds).all().length;
      bookStepFromInvite(ctx, stepId, { uid: ALL_DAY.uid, interviewers: [], notes: null }, deps());
      expect(() => bookStepFromInvite(ctx, stepId, { uid: ALL_DAY.uid, interviewers: [], notes: null }, deps())).toThrow();
      expect(ctx.database.db.select().from(interviewRounds).all().length).toBe(before + 1);
      expect(ctx.database.db.select().from(calendarLinks).all()).toHaveLength(2);
    });
  });
  describe("possible interviews on the Home calendar", () => {
    it("marks days with likely invites not on a job, by local date, and drops them once booked", async () => {
      const roleId = await newJob();
      expect((await possibleInterviewDays(ctx, "2026-12-01", "2026-12-31", deps())).size).toBe(0);
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const days = await possibleInterviewDays(ctx, "2026-12-01", "2026-12-31", deps());
      expect([...days.keys()].sort()).toEqual(["2026-12-15", "2026-12-20"]);
      expect(days.get("2026-12-15")).toEqual([{ uid: PANEL.uid, summary: PANEL.summary, time: "11:00", job: "Larkspur Data: Director of Solutions Engineering" }]);
      expect(days.get("2026-12-20")![0]).toMatchObject({ time: null, job: null });
      expect((await possibleInterviewDays(ctx, "2026-12-16", "2026-12-31", deps())).has("2026-12-15")).toBe(false);
      assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "Panel", interviewers: [] }, deps());
      expect((await possibleInterviewDays(ctx, "2026-12-01", "2026-12-31", deps())).has("2026-12-15")).toBe(false);
    });
  });
  describe("invites kept between reads", () => {
    it("keeps only likely or job-matching invites, sealed, and shows them right after unlock", async () => {
      await newJob();
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const onDisk = readFileSync(ctx.calendars.eventsFile, "utf8");
      expect(onDisk).not.toContain("Larkspur");
      expect(onDisk).not.toContain("Dentist");

      runtime.lock();
      await runtime.unlock(PASSPHRASE);
      ctx = runtime.require();
      const kept = [...ctx.calendars.snapshots.values()].flatMap((s) => s.events.map((e) => e.uid));
      expect(kept.sort()).toEqual([ALL_DAY.uid, PANEL.uid].sort());
      expect(kept).not.toContain(DENTIST.uid);
      const days = await possibleInterviewDays(ctx, "2026-12-01", "2026-12-31", deps());
      expect([...days.keys()].sort()).toEqual(["2026-12-15", "2026-12-20"]);
      // Kept from an earlier read: Home reads the calendars again.
      expect(await calendarsStale(ctx, new Date(NOW.getTime() + 11 * 60_000))).toBe(true);
      expect(await calendarsStale(ctx, NOW)).toBe(false);
    });

    it("drops an invite from the kept copy once it is gone from the feed, and forgets a removed calendar", async () => {
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      feedText = ics([PANEL]);
      await refreshFeeds(ctx, deps());
      runtime.lock();
      await runtime.unlock(PASSPHRASE);
      ctx = runtime.require();
      expect([...ctx.calendars.snapshots.values()].flatMap((s) => s.events.map((e) => e.uid))).toEqual([PANEL.uid]);

      const [feed] = await listFeeds(ctx);
      await removeFeed(ctx, feed!.id);
      runtime.lock();
      await runtime.unlock(PASSPHRASE);
      ctx = runtime.require();
      expect(ctx.calendars.snapshots.size).toBe(0);
      expect(await calendarsStale(ctx)).toBe(false);
    });
  });

  describe("adding from the redesigned invites page", () => {
    it("suggests the job's open round that fits the invite, and books it in one step", async () => {
      const roleId = await newJob();
      const db = ctx.database.db;
      const screen = addStep(db, roleId, { name: "Hiring manager" });
      const panel = addStep(db, roleId, { name: "Panel" });
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const inbox = await calendarInbox(ctx, deps());
      const c = inbox.candidates.find((x) => x.uid === PANEL.uid)!;
      expect(c).toMatchObject({ date: "2026-12-15", time: "11:00", minutes: 60, dismissed: false });
      expect(c.suggestedStep?.id).toBe(panel);
      const job = inbox.jobs.find((j) => j.roleId === roleId)!;
      expect(job.steps.map((s) => s.id)).toEqual([screen, panel]);
      expect(job.steps[1]!.label).toMatch(/^Round \d+ · Panel$/);

      const { roundId } = assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "ignored", interviewers: ["Cara Lin"], stepId: panel }, deps());
      const step = listProcess(db, roleId, "2026-12-11").find((s) => s.id === panel)!;
      expect(step.interview?.id).toBe(roundId);
      expect(getJob(db, roleId)!.rounds.find((r) => r.id === roundId)).toMatchObject({ name: "Panel", date: "2026-12-15", time: "11:00" });
      expect((await calendarInbox(ctx, deps())).jobs.find((j) => j.roleId === roleId)!.steps.map((s) => s.id)).toEqual([screen]);
      // A booked round, or one from another job, can't be booked again.
      expect(() => assignEvent(ctx, { uid: ALL_DAY.uid, roleId, company: null, role: null, roundName: "x", interviewers: [], stepId: panel }, deps())).toThrow(CalendarError);
    });

    it("picks a round by name, else the first open one", () => {
      const steps = [
        { id: "a", name: "Recruiter screen", label: "Round 1 · Recruiter screen" },
        { id: "b", name: "Panel", label: "Round 2 · Panel" },
      ];
      expect(pickStep(steps, "Interview: Panel with Larkspur Data")?.id).toBe("b");
      expect(pickStep(steps, "Chat with Larkspur")?.id).toBe("a");
      expect(pickStep([], "Panel")).toBeNull();
    });

    it("undoes an add: the booked round opens again and the invite comes back, but not after the undo window", async () => {
      const roleId = await newJob();
      const db = ctx.database.db;
      const panel = addStep(db, roleId, { name: "Panel" });
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      const booked = assignEvent(ctx, { uid: PANEL.uid, roleId, company: null, role: null, roundName: "x", interviewers: [], stepId: panel }, deps());
      expect(undoAssign(db, booked.roundId)).toBe(PANEL.uid);
      expect(listProcess(db, roleId, "2026-12-11").find((s) => s.id === panel)?.interview).toBeNull();
      expect((await calendarInbox(ctx, deps())).candidates.map((c) => c.uid)).toContain(PANEL.uid);

      // A new round made for the invite goes away with it, leaving no empty round behind.
      const before = listProcess(db, roleId, "2026-12-11").length;
      const plain = assignEvent(ctx, { uid: ALL_DAY.uid, roleId, company: null, role: null, roundName: "Recruiter screen", interviewers: [] }, deps());
      expect(listProcess(db, roleId, "2026-12-11").length).toBe(before + 1);
      expect(() => undoAssign(db, plain.roundId, new Date(Date.now() + 16 * 60_000))).toThrow(CalendarError);
      undoAssign(db, plain.roundId);
      expect(listProcess(db, roleId, "2026-12-11").length).toBe(before);
      expect(() => undoAssign(db, plain.roundId)).toThrow(CalendarError);
    });

    it("keeps an invite marked Not an interview out of the list, Home and the pickers, sealed, until shown again", async () => {
      const roleId = await newJob();
      await addFeed(ctx, { name: "Gmail", url: LINK }, deps());
      await setInviteHidden(ctx, PANEL.uid, true);
      expect(readFileSync(ctx.calendars.hiddenFile, "utf8")).not.toContain("panel-1");
      runtime.lock();
      await runtime.unlock(PASSPHRASE);
      ctx = runtime.require();
      const inbox = await calendarInbox(ctx, deps());
      expect(inbox.candidates.map((c) => c.uid)).not.toContain(PANEL.uid);
      expect(inbox.dismissed).toBe(1);
      expect((await calendarInbox(ctx, { ...deps(), all: true })).candidates.find((c) => c.uid === PANEL.uid)).toMatchObject({ dismissed: true, likely: false });
      expect([...(await possibleInterviewDays(ctx, "2026-12-01", "2026-12-31", deps())).keys()]).not.toContain("2026-12-15");
      expect((await invitesForJob(ctx, roleId, deps())).invites.find((i) => i.uid === PANEL.uid)?.likely).toBe(false);
      await setInviteHidden(ctx, PANEL.uid, false);
      expect((await calendarInbox(ctx, deps())).candidates.map((c) => c.uid)).toContain(PANEL.uid);
    });
  });
});
