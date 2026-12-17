import { randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { deriveSubkey, open, seal, sealedBoxSchema, wipe } from "../vault/crypto";
import { VaultError } from "../vault/errors";
import type { FeedErrorCode } from "./fetch-feed";
import type { FeedEvent } from "./parse";

/*
 * The calendar feeds added in Settings. A feed link works like a password, so
 * the whole list is sealed with AES-256-GCM under a subkey of the vault's
 * file key in <dataDir>/settings/calendars.json, the same way as the Claude
 * API key. Nothing is readable while the vault is locked, and links never
 * reach the database, logs or error messages.
 *
 * Events read from the feeds are held in memory on this object. The ones that
 * look like interviews or meetings about a job (chosen by the calendar sync
 * service) are also kept, sealed the same way, in
 * <dataDir>/settings/calendar-events.json, so Home and the pickers can show
 * them right after unlock, before the feeds are read again. That file is
 * replaced on every successful read, so an invite that is cancelled or gone
 * from the feed drops out of it. Events the user assigns to a job are written
 * to the database (as an interview round and its calendar link).
 *
 * Events the user marks "Not an interview" are remembered by their invite id
 * alone, sealed the same way in <dataDir>/settings/calendar-hidden.json, so
 * they stay out of the invite list, Home and the pickers across unlocks.
 */

const SETTINGS_INFO = "callbackiq/settings/v1/calendars";
const EVENTS_INFO = "callbackiq/settings/v1/calendar-events";
const EVENTS_AAD = "callbackiq/settings/v1/calendar-events";
const HIDDEN_INFO = "callbackiq/settings/v1/calendar-hidden";
const HIDDEN_AAD = "callbackiq/settings/v1/calendar-hidden";
/** Most events the user can mark "Not an interview"; the oldest marks drop off first. */
export const MAX_HIDDEN_EVENTS = 1000;
/** Most events kept per feed between reads. */
export const MAX_KEPT_EVENTS = 300;
/** Longest matching text kept per event. */
const MAX_KEPT_HAYSTACK = 4000;
const AAD = "callbackiq/settings/v1/calendars";
const FILE_VERSION = 1;
export const MAX_FEEDS = 10;

const FEED_ERROR_CODES = [
  "INVALID_URL",
  "NOT_HTTPS",
  "PRIVATE_ADDRESS",
  "NOT_FOUND",
  "FORBIDDEN",
  "HTTP_ERROR",
  "TOO_LARGE",
  "TIMEOUT",
  "NETWORK",
  "TOO_MANY_REDIRECTS",
  "NOT_A_CALENDAR",
  "PARSE_FAILED",
] as const satisfies readonly FeedErrorCode[];

export const storedFeedSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  url: z.string().url().max(2048),
  addedAt: z.number().int(),
  lastFetchedAt: z.number().int().nullable(),
  lastError: z.enum(FEED_ERROR_CODES).nullable(),
  /** Events in the feed at the last successful fetch. */
  lastEventCount: z.number().int().nullable(),
  /** Calendar owner addresses, so the user is not offered as their own interviewer. */
  ownerEmails: z.array(z.string().max(254)).max(10),
});
export type StoredFeed = z.infer<typeof storedFeedSchema>;

const recordSchema = z.object({ feeds: z.array(storedFeedSchema).max(MAX_FEEDS) });
type FeedRecord = z.infer<typeof recordSchema>;
const fileSchema = z.object({ v: z.literal(FILE_VERSION), box: sealedBoxSchema });

export interface FeedSnapshot {
  fetchedAt: Date;
  events: FeedEvent[];
}

const keptPersonSchema = z.object({ name: z.string().max(200).nullable(), email: z.string().max(254).nullable() });
const keptEventSchema = z.object({
  uid: z.string().max(1000),
  sequence: z.number().int(),
  status: z.enum(["confirmed", "tentative", "cancelled"]),
  start: z.number(),
  end: z.number().nullable(),
  allDay: z.boolean(),
  zone: z.string().max(100).nullable(),
  summary: z.string().max(1000),
  location: z.string().max(1000).nullable(),
  meetingUrl: z.string().max(2048).nullable(),
  organizer: keptPersonSchema.nullable(),
  attendees: z.array(keptPersonSchema).max(200),
  haystack: z.string().max(MAX_KEPT_HAYSTACK),
});
const keptRecordSchema = z.object({
  feeds: z.record(z.string(), z.object({ fetchedAt: z.number(), events: z.array(keptEventSchema).max(MAX_KEPT_EVENTS) })),
});
type KeptRecord = z.infer<typeof keptRecordSchema>;
const hiddenRecordSchema = z.object({ uids: z.array(z.string().max(1000)).max(MAX_HIDDEN_EVENTS) });

function toKept(e: FeedEvent): z.infer<typeof keptEventSchema> {
  return {
    uid: e.uid,
    sequence: e.sequence,
    status: e.status,
    start: e.start.getTime(),
    end: e.end ? e.end.getTime() : null,
    allDay: e.allDay,
    zone: e.zone,
    summary: e.summary.slice(0, 1000),
    location: e.location?.slice(0, 1000) ?? null,
    meetingUrl: e.meetingUrl,
    organizer: e.organizer,
    attendees: e.attendees.slice(0, 200),
    haystack: e.haystack.slice(0, MAX_KEPT_HAYSTACK),
  };
}

function fromKept(e: z.infer<typeof keptEventSchema>): FeedEvent {
  return { ...e, start: new Date(e.start), end: e.end === null ? null : new Date(e.end) };
}

export class CalendarFeedStore {
  readonly file: string;
  /** The sealed copy of the events kept between reads. */
  readonly eventsFile: string;
  private readonly key: Buffer;
  private readonly eventsKey: Buffer;
  private kept: KeptRecord = { feeds: {} };
  /** Invite ids marked "Not an interview", read on first use. */
  private hidden: string[] | null = null;
  /** The sealed list of invites marked "Not an interview". */
  readonly hiddenFile: string;
  private readonly hiddenKey: Buffer;
  /** Events from each feed's last fetch, in memory only. */
  readonly snapshots = new Map<string, FeedSnapshot>();
  /** The refresh in flight, so two refreshes never run at once. */
  refreshing: Promise<unknown> | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, fileKey: Uint8Array) {
    this.file = path.join(dataDir, "settings", "calendars.json");
    this.eventsFile = path.join(dataDir, "settings", "calendar-events.json");
    this.key = deriveSubkey(fileKey, SETTINGS_INFO);
    this.eventsKey = deriveSubkey(fileKey, EVENTS_INFO);
    this.hiddenFile = path.join(dataDir, "settings", "calendar-hidden.json");
    this.hiddenKey = deriveSubkey(fileKey, HIDDEN_INFO);
  }

  /** Wipes the keys and forgets every fetched event. Called when the vault locks. */
  dispose(): void {
    wipe(this.key);
    wipe(this.eventsKey);
    wipe(this.hiddenKey);
    this.snapshots.clear();
    this.kept = { feeds: {} };
    this.hidden = null;
  }

  /** Invite ids the user marked "Not an interview". An unreadable file counts as none. */
  async hiddenUids(): Promise<Set<string>> {
    if (!this.hidden) {
      try {
        this.hidden = (await this.readSealed(this.hiddenFile, this.hiddenKey, HIDDEN_AAD, hiddenRecordSchema, { uids: [] })).uids;
      } catch {
        this.hidden = [];
      }
    }
    return new Set(this.hidden);
  }

  /** Marks an invite "Not an interview", or shows it again. */
  async setHidden(uid: string, hidden: boolean): Promise<void> {
    const current = [...(await this.hiddenUids())].filter((u) => u !== uid);
    const next = hidden ? [...current, uid].slice(-MAX_HIDDEN_EVENTS) : current;
    await this.serial(async () => {
      await this.writeSealed(this.hiddenFile, this.hiddenKey, HIDDEN_AAD, hiddenRecordSchema.parse({ uids: next }));
      this.hidden = next;
    });
  }

  /**
   * Loads the events kept from the last read into memory, for feeds still
   * connected, without replacing a newer read. A missing or unreadable file
   * just means nothing is shown until the next read.
   */
  async loadKept(): Promise<void> {
    let record: KeptRecord;
    try {
      record = await this.readSealed(this.eventsFile, this.eventsKey, EVENTS_AAD, keptRecordSchema, { feeds: {} });
    } catch {
      return;
    }
    const ids = new Set((await this.list()).map((f) => f.id));
    const live = Object.entries(record.feeds).filter(([id]) => ids.has(id));
    for (const [id, snap] of live) {
      if (!this.snapshots.has(id)) this.snapshots.set(id, { fetchedAt: new Date(snap.fetchedAt), events: snap.events.map(fromKept) });
    }
    this.kept = { feeds: Object.fromEntries(live) };
  }

  /** Keeps a feed's chosen events from this read, replacing what was kept before. */
  async keepEvents(feedId: string, fetchedAt: Date, events: readonly FeedEvent[]): Promise<void> {
    await this.serial(async () => {
      this.kept = { feeds: { ...this.kept.feeds, [feedId]: { fetchedAt: fetchedAt.getTime(), events: events.slice(0, MAX_KEPT_EVENTS).map(toKept) } } };
      await this.writeSealed(this.eventsFile, this.eventsKey, EVENTS_AAD, keptRecordSchema.parse(this.kept));
    });
  }

  private async forgetKept(feedId: string): Promise<void> {
    if (!(feedId in this.kept.feeds)) return;
    await this.serial(async () => {
      this.kept = { feeds: Object.fromEntries(Object.entries(this.kept.feeds).filter(([id]) => id !== feedId)) };
      await this.writeSealed(this.eventsFile, this.eventsKey, EVENTS_AAD, this.kept);
    });
  }

  async list(): Promise<StoredFeed[]> {
    return (await this.read()).feeds;
  }

  async add(feed: Omit<StoredFeed, "id" | "addedAt">): Promise<StoredFeed> {
    const stored = storedFeedSchema.parse({ ...feed, id: randomUUID(), addedAt: Date.now() });
    await this.mutate((r) => ({ feeds: [...r.feeds, stored] }));
    return stored;
  }

  async update(id: string, patch: Partial<Omit<StoredFeed, "id" | "url" | "addedAt">>): Promise<void> {
    await this.mutate((r) => ({ feeds: r.feeds.map((f) => (f.id === id ? storedFeedSchema.parse({ ...f, ...patch }) : f)) }));
  }

  async remove(id: string): Promise<boolean> {
    let removed = false;
    await this.mutate((r) => {
      const feeds = r.feeds.filter((f) => f.id !== id);
      removed = feeds.length !== r.feeds.length;
      return { feeds };
    });
    this.snapshots.delete(id);
    await this.forgetKept(id);
    return removed;
  }

  /** Read-modify-write, one at a time, so a refresh and an edit never overwrite each other. */
  private mutate(change: (record: FeedRecord) => FeedRecord): Promise<void> {
    return this.serial(async () => this.write(change(await this.read())));
  }

  /** Runs file writes one at a time. */
  private serial(work: () => Promise<void>): Promise<void> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private read(): Promise<FeedRecord> {
    return this.readSealed(this.file, this.key, AAD, recordSchema, { feeds: [] });
  }

  private write(record: FeedRecord): Promise<void> {
    return this.writeSealed(this.file, this.key, AAD, recordSchema.parse(record));
  }

  private async readSealed<T>(file: string, key: Buffer, aad: string, schema: z.ZodType<T>, empty: T): Promise<T> {
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return empty;
      throw err;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch (cause) {
      throw new VaultError("CORRUPT", "Calendar settings file is not valid JSON", { cause });
    }
    const parsed = fileSchema.safeParse(parsedJson);
    if (!parsed.success) throw new VaultError("CORRUPT", "Calendar settings file does not match the expected format");
    const plain = open(key, parsed.data.box, aad);
    try {
      const record = schema.safeParse(JSON.parse(plain.toString("utf8")));
      if (!record.success) throw new VaultError("CORRUPT", "Calendar settings record does not match the expected format");
      return record.data;
    } finally {
      wipe(plain);
    }
  }

  /** Writes atomically with owner-only permissions. */
  private async writeSealed(file: string, key: Buffer, aad: string, record: unknown): Promise<void> {
    const plain = Buffer.from(JSON.stringify(record), "utf8");
    const box = seal(key, plain, aad);
    wipe(plain);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    const handle = await fs.open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify({ v: FILE_VERSION, box }));
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.rename(tmp, file);
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }
}
