import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { RELEASES } from "../app/release-notes";
import type { AppDatabase, OpenDatabase } from "../db/client";
import { facts, questions, roles, sourceDocuments } from "../db/schema";
import { getSetting, setSetting } from "../services/settings";
import { freeSpace } from "../services/storage";
import { createBackup, estimateBackupBytes, fileDate, verifyBackupFile } from "./backup";
import { AUTO_EVERY_DAYS, AUTO_KEEP, BACKUP_EXTENSION } from "./constants";

/*
 * Automatic backups: while the vault is unlocked, a full backup is written to
 * a folder the user picked (another drive, or one a cloud service syncs) once
 * the newest one is old enough. The copy is the same encrypted file as
 * Download backup, is read back and checked before it counts, and only copies
 * this install wrote are ever removed.
 *
 * Nothing runs while the vault is locked, because the database can't be read.
 * Reading and writing the state here goes through peek(), so a backup never
 * counts as activity and never keeps the vault from auto-locking.
 */

const CONFIG_KEY = "backup.auto";
const STATE_KEY = "backup.state";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Wait after unlocking, so the first pages load before the disk is busy. */
const FIRST_CHECK_MS = 20_000;
const CHECK_EVERY_MS = 10 * 60_000;
/** After a failure other than a missing folder, wait this long before trying again. */
const RETRY_MS = 60 * 60_000;
/** Without automatic backups, a reminder shows once the newest backup is this old. */
export const REMIND_AFTER_DAYS = 7;
/** A new vault with something in it gets this long before the first reminder. */
export const FIRST_REMINDER_DAYS = 3;
export const SNOOZE_DAYS = 7;

export const AUTO_ERRORS = {
  FOLDER_MISSING: "The backup folder can't be found. If it is on a USB or network drive, connect it; if you moved it, pick the new folder.",
  DRIVE_CHANGED: "The backup folder used to be on another drive, but now it is on the same drive as your data. The other drive is probably not connected.",
  NOT_WRITABLE: "CallbackIQ isn't allowed to write to the backup folder. Check its permissions, or pick another folder.",
  NO_SPACE: "There isn't enough free space in the backup folder for another copy.",
  CHECK_FAILED: "The copy didn't match your data when it was read back, so it was thrown away. The drive may be failing.",
  FAILED: "The automatic backup didn't finish.",
} as const;
export type AutoErrorCode = keyof typeof AUTO_ERRORS;
const ERROR_CODES = Object.keys(AUTO_ERRORS) as [AutoErrorCode, ...AutoErrorCode[]];

export class AutoBackupError extends Error {
  constructor(
    readonly code: AutoErrorCode,
    options?: ErrorOptions,
  ) {
    super(AUTO_ERRORS[code], options);
    this.name = "AutoBackupError";
  }
}

const configSchema = z.object({
  folder: z.string().min(1).max(1000),
  everyDays: z.number().refine((n) => (AUTO_EVERY_DAYS as readonly number[]).includes(n)),
  keep: z.number().refine((n) => (AUTO_KEEP as readonly number[]).includes(n)),
  /** True when the folder was on another drive than the data when it was picked. */
  separateDrive: z.boolean(),
});
export type AutoBackupConfig = z.infer<typeof configSchema>;

const stateSchema = z.object({
  lastAutoAt: z.iso.datetime().nullable().default(null),
  lastAutoBytes: z.number().nonnegative().nullable().default(null),
  /** Copies this install wrote to the current folder, oldest first. Only these are ever removed. */
  files: z.array(z.string().max(200)).default([]),
  lastDownloadAt: z.iso.datetime().nullable().default(null),
  error: z.enum(ERROR_CODES).nullable().default(null),
  errorAt: z.iso.datetime().nullable().default(null),
  snoozedUntil: z.iso.datetime().nullable().default(null),
});
export type BackupState = z.infer<typeof stateSchema>;

function readJson<T>(db: AppDatabase, key: string, schema: z.ZodType<T>): T | null {
  const raw = getSetting(db, key);
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Where and how often to back up, or null while automatic backups are off. */
export function getAutoBackup(db: AppDatabase): AutoBackupConfig | null {
  return readJson(db, CONFIG_KEY, configSchema);
}

export function getBackupState(db: AppDatabase): BackupState {
  return readJson(db, STATE_KEY, stateSchema) ?? stateSchema.parse({});
}

function saveState(db: AppDatabase, change: Partial<BackupState>): void {
  setSetting(db, STATE_KEY, JSON.stringify({ ...getBackupState(db), ...change }));
}

/** A full backup was downloaded by hand: it counts for the reminder. */
export function recordDownload(db: AppDatabase, now: Date): void {
  saveState(db, { lastDownloadAt: now.toISOString() });
}

export function snoozeReminder(db: AppDatabase, now: Date): void {
  saveState(db, { snoozedUntil: new Date(now.getTime() + SNOOZE_DAYS * DAY_MS).toISOString() });
}

// ── Picking the folder ──────────────────────────────────────────────────────

export class BackupFolderError extends Error {}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

/** Whether two existing folders sit on the same drive (volume). */
async function sameDrive(a: string, b: string): Promise<boolean> {
  return (await fs.stat(a)).dev === (await fs.stat(b)).dev;
}

/**
 * Checks a typed folder and returns its real path. Creates the last part when
 * only that is missing; never more, so a typo or an unplugged drive is an error
 * instead of a new folder in the wrong place.
 */
export async function prepareFolder(typed: string, dataDir: string, appDir: string): Promise<{ folder: string; separateDrive: boolean }> {
  // Windows' "Copy as path" puts quotes around it.
  const wanted = typed.trim().replace(/^"(.*)"$/, "$1").trim();
  if (!wanted) throw new BackupFolderError("Enter the folder to keep backups in.");
  if (!path.isAbsolute(wanted)) {
    throw new BackupFolderError("Enter the full path of the folder, such as E:\\CallbackIQ backups on Windows or /Volumes/Backup on a Mac.");
  }
  const refuseInside = (data: string, app: string, candidate: string) => {
    if (isInside(data, candidate) || isInside(app, candidate)) {
      throw new BackupFolderError("Pick a folder outside the CallbackIQ folder, so losing one doesn't lose both.");
    }
  };
  refuseInside(path.resolve(dataDir), path.resolve(appDir), path.resolve(wanted));
  let folder: string;
  try {
    await fs.mkdir(wanted).catch((err: NodeJS.ErrnoException) => {
      // An existing folder, or a drive's top folder (Windows answers EPERM there), is fine: realpath decides.
      if (err.code === "ENOENT") throw err;
    });
    folder = await fs.realpath(wanted);
  } catch (cause) {
    throw new BackupFolderError("That folder can't be found. Check the path, and that its drive is connected.", { cause });
  }
  // Again with links followed: a shortcut folder may lead back inside.
  refuseInside(await fs.realpath(dataDir), await fs.realpath(appDir), folder);
  if (!(await fs.stat(folder)).isDirectory()) throw new BackupFolderError("That is a file, not a folder.");
  const probe = path.join(folder, `.callbackiq-write-test-${process.pid}`);
  try {
    await fs.writeFile(probe, "", { flag: "w" });
    await fs.rm(probe, { force: true });
  } catch (cause) {
    throw new BackupFolderError(AUTO_ERRORS.NOT_WRITABLE, { cause });
  }
  return { folder, separateDrive: !(await sameDrive(folder, dataDir)) };
}

export function saveAutoBackup(db: AppDatabase, config: AutoBackupConfig): void {
  const before = getAutoBackup(db);
  setSetting(db, CONFIG_KEY, JSON.stringify(configSchema.parse(config)));
  const moved = before?.folder !== config.folder;
  // Copies in a folder no longer used stay there: forget them, so they are never removed.
  saveState(db, { error: null, errorAt: null, snoozedUntil: null, ...(moved ? { files: [], lastAutoAt: null, lastAutoBytes: null } : {}) });
}

/** Turns automatic backups off. The copies already made stay where they are. */
export function turnOffAutoBackup(db: AppDatabase): void {
  setSetting(db, CONFIG_KEY, null);
  saveState(db, { files: [], error: null, errorAt: null });
}

/** Folders on this computer that a cloud service usually syncs, with a CallbackIQ folder inside each. */
export async function suggestedFolders(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = os.homedir(),
): Promise<{ name: string; folder: string }[]> {
  const candidates = [
    { name: "OneDrive", dir: env.OneDriveConsumer || env.OneDrive || path.join(home, "OneDrive") },
    { name: "Google Drive", dir: path.join(home, "Google Drive") },
    { name: "Dropbox", dir: path.join(home, "Dropbox") },
    { name: "iCloud Drive", dir: path.join(home, "Library", "Mobile Documents", "com~apple~CloudDocs") },
  ];
  const found = await Promise.all(candidates.map(async (c) => ((await fs.stat(/*turbopackIgnore: true*/ c.dir).catch(() => null))?.isDirectory() ? c : null)));
  return found.flatMap((c) => (c ? [{ name: c.name, folder: path.join(c.dir, "CallbackIQ backups") }] : []));
}

// ── When to back up, and when to remind ─────────────────────────────────────

const ms = (iso: string | null): number | null => (iso ? new Date(iso).getTime() : null);

/** Whether the vault holds anything worth backing up yet. */
export function hasDataToBackUp(db: AppDatabase): boolean {
  return [roles, sourceDocuments, questions, facts].some((t) => db.select({ one: sql`1` }).from(t).limit(1).get() !== undefined);
}

/** Whether an automatic copy should be made now. */
export function backupDue(config: AutoBackupConfig | null, state: BackupState, now: Date): boolean {
  if (!config) return false;
  const failed = ms(state.errorAt);
  if (state.error && state.error !== "FOLDER_MISSING" && state.error !== "DRIVE_CHANGED" && failed !== null) {
    const since = now.getTime() - failed;
    if (since >= 0 && since < RETRY_MS) return false;
  }
  const last = ms(state.lastAutoAt);
  // A date in the future means the clock was changed: make a copy rather than wait for it.
  if (last === null || last > now.getTime()) return true;
  // Counted in calendar days, so opening the app a little earlier than yesterday still makes today's copy.
  return localDay(now) - localDay(new Date(last)) >= config.everyDays;
}

/** A day number in local time. */
function localDay(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

export type BackupReminder =
  | { kind: "never" }
  | { kind: "old"; days: number }
  /** Automatic backups are on but have been failing. `days` is null when none ever worked. */
  | { kind: "failing"; days: number | null; error: AutoErrorCode };

/**
 * The reminder to show on Home, or null. With automatic backups on, only a
 * failure that has left the newest copy overdue counts, so a USB drive that is
 * unplugged for a day says nothing.
 */
export function backupReminder(opts: {
  config: AutoBackupConfig | null;
  state: BackupState;
  now: Date;
  /** When the vault was set up. */
  createdAt: Date;
  hasData: boolean;
}): BackupReminder | null {
  const { config, state } = opts;
  const now = opts.now.getTime();
  if (!opts.hasData) return null;
  const snoozed = ms(state.snoozedUntil);
  if (snoozed !== null && snoozed > now && snoozed - now <= SNOOZE_DAYS * DAY_MS) return null;
  const newest = Math.max(ms(state.lastAutoAt) ?? 0, ms(state.lastDownloadAt) ?? 0) || null;
  const days = newest === null ? null : Math.floor((now - newest) / DAY_MS);
  if (config) {
    if (!state.error) return null;
    const allowed = config.everyDays + 2;
    return days === null || days >= allowed ? { kind: "failing", days, error: state.error } : null;
  }
  if (days !== null) return days >= REMIND_AFTER_DAYS ? { kind: "old", days } : null;
  return now - opts.createdAt.getTime() >= FIRST_REMINDER_DAYS * DAY_MS ? { kind: "never" } : null;
}

// ── Making a copy ───────────────────────────────────────────────────────────

function errorCode(err: unknown): AutoErrorCode {
  if (err instanceof AutoBackupError) return err.code;
  switch ((err as NodeJS.ErrnoException | null)?.code) {
    case "ENOSPC":
    case "EDQUOT":
      return "NO_SPACE";
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return "NOT_WRITABLE";
    case "INCOMPLETE":
    case "DAMAGED":
      return "CHECK_FAILED";
    default:
      return "FAILED";
  }
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);
const PARTIAL = ".partial";

async function writeCopy(database: OpenDatabase, dataDir: string, config: AutoBackupConfig, now: Date): Promise<void> {
  const { db, sqlite } = database;
  // Never created here: an unplugged drive's folder must not reappear on this one.
  if (!(await fs.stat(config.folder).catch(() => null))?.isDirectory()) throw new AutoBackupError("FOLDER_MISSING");
  if (config.separateDrive && (await sameDrive(config.folder, dataDir))) throw new AutoBackupError("DRIVE_CHANGED");
  const free = await freeSpace(config.folder);
  if (free !== null && free < (await estimateBackupBytes(dataDir)) * 1.05) throw new AutoBackupError("NO_SPACE");

  // Clear what a copy cut short by a restart left behind.
  const earlier = getBackupState(db).files;
  for (const f of earlier) await fs.rm(path.join(config.folder, f + PARTIAL), { force: true });

  const stamp = `${fileDate(now)}${String(now.getSeconds()).padStart(2, "0")}`;
  const name = `callbackiq-auto-${stamp}${BACKUP_EXTENSION}`;
  const file = path.join(config.folder, name);
  const partial = file + PARTIAL;
  // Listed before it is written: if the vault locks meanwhile, the finished copy is still known.
  saveState(db, { files: [...earlier.filter((f) => f !== name), name] });
  let bytes: number;
  try {
    await createBackup({ sqlite, dataDir, appVersion: RELEASES[0]?.version ?? "0.0.0", now, target: partial });
    await verifyBackupFile(partial);
    bytes = (await fs.stat(partial)).size;
    await fs.rename(partial, file);
  } catch (err) {
    await fs.rm(partial, { force: true }).catch(() => undefined);
    try {
      saveState(db, { files: earlier });
    } catch {
      // Locked meanwhile: a name with no file behind it is dropped after the next good copy.
    }
    throw err;
  }

  const present: string[] = [];
  for (const f of getBackupState(db).files) if (await exists(path.join(config.folder, f))) present.push(f);
  saveState(db, { files: present, lastAutoAt: now.toISOString(), lastAutoBytes: bytes, error: null, errorAt: null });
  // Old copies go only once the new one is safe. One that can't be removed stays listed for next time.
  const left = present.slice(-config.keep);
  for (const f of present.slice(0, -config.keep)) {
    await fs.rm(path.join(config.folder, f), { force: true }).catch(() => left.unshift(f));
  }
  saveState(db, { files: left });
}

/** Runs automatic backups while the vault is unlocked. One copy at a time. */
export class AutoBackups {
  private first: NodeJS.Timeout | null = null;
  private every: NodeJS.Timeout | null = null;
  private running: Promise<AutoErrorCode | null> | null = null;

  constructor(
    private readonly dataDir: string,
    /** The open database, or null while locked. Must not count as activity. */
    private readonly database: () => OpenDatabase | null,
  ) {}

  start(): void {
    this.stop();
    this.first = setTimeout(() => void this.runIfDue(), FIRST_CHECK_MS);
    this.every = setInterval(() => void this.runIfDue(), CHECK_EVERY_MS);
    this.first.unref();
    this.every.unref();
  }

  stop(): void {
    if (this.first) clearTimeout(this.first);
    if (this.every) clearInterval(this.every);
    this.first = this.every = null;
  }

  /** Resolves once no copy is being made. */
  async settled(): Promise<void> {
    await this.running;
  }

  async runIfDue(now = new Date()): Promise<void> {
    try {
      const db = this.database()?.db;
      if (db && backupDue(getAutoBackup(db), getBackupState(db), now)) await this.runNow(now);
    } catch (err) {
      console.warn(`[backup] could not check for a due backup: ${err instanceof Error ? err.name : "error"}`);
    }
  }

  /** Makes a copy now and returns null, or why it failed. Joins a copy already being made. Never throws. */
  runNow(now = new Date()): Promise<AutoErrorCode | null> {
    this.running ??= this.run(now).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(now: Date): Promise<AutoErrorCode | null> {
    const database = this.database();
    try {
      const config = database ? getAutoBackup(database.db) : null;
      if (!database || !config) return "FAILED";
      await writeCopy(database, this.dataDir, config, now);
      return null;
    } catch (err) {
      const code = errorCode(err);
      console.warn(`[backup] automatic backup failed: ${code}`);
      try {
        if (database && this.database() === database) saveState(database.db, { error: code, errorAt: now.toISOString() });
      } catch {
        // The vault locked while the copy was being made. It is tried again after the next unlock.
      }
      return code;
    }
  }
}
