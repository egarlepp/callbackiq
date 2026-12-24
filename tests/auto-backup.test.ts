import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import {
  backupDue,
  backupReminder,
  getAutoBackup,
  getBackupState,
  hasDataToBackUp,
  prepareFolder,
  recordDownload,
  saveAutoBackup,
  snoozeReminder,
  suggestedFolders,
  turnOffAutoBackup,
  type AutoBackupConfig,
  type BackupState,
} from "@/lib/backup/auto";
import { saveStagedManifest, stageBackup, verifyBackupFile } from "@/lib/backup/backup";
import { loadConfig } from "@/lib/config";
import { questions } from "@/lib/db/schema";
import { setSetting } from "@/lib/services/settings";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const at = (day: number, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute);
const CONFIG: AutoBackupConfig = { folder: "/x", everyDays: 1, keep: 7, separateDrive: true };
const STATE: BackupState = { lastAutoAt: null, lastAutoBytes: null, files: [], lastDownloadAt: null, error: null, errorAt: null, snoozedUntil: null };

describe("backupDue", () => {
  it("is never due while off, and due at once when no copy exists", () => {
    expect(backupDue(null, STATE, at(24))).toBe(false);
    expect(backupDue(CONFIG, STATE, at(24))).toBe(true);
  });

  it("counts calendar days, so an earlier start than yesterday still backs up", () => {
    const state = { ...STATE, lastAutoAt: at(23, 9).toISOString() };
    expect(backupDue(CONFIG, state, at(23, 23))).toBe(false);
    expect(backupDue(CONFIG, state, at(24, 8))).toBe(true);
    expect(backupDue({ ...CONFIG, everyDays: 3 }, state, at(25))).toBe(false);
    expect(backupDue({ ...CONFIG, everyDays: 3 }, state, at(26))).toBe(true);
  });

  it("backs up when the clock was moved back", () => {
    expect(backupDue(CONFIG, { ...STATE, lastAutoAt: at(28).toISOString() }, at(24))).toBe(true);
  });

  it("waits an hour after a failure, but looks for a missing drive every time", () => {
    const failed = { ...STATE, errorAt: at(24, 9).toISOString() };
    expect(backupDue(CONFIG, { ...failed, error: "NO_SPACE" }, at(24, 9, 30))).toBe(false);
    expect(backupDue(CONFIG, { ...failed, error: "NO_SPACE" }, at(24, 10))).toBe(true);
    expect(backupDue(CONFIG, { ...failed, error: "FOLDER_MISSING" }, at(24, 9, 10))).toBe(true);
  });
});

describe("backupReminder", () => {
  const base = { config: null, state: STATE, now: at(24), createdAt: at(1), hasData: true };

  it("says nothing for an empty or brand-new vault", () => {
    expect(backupReminder({ ...base, hasData: false })).toBeNull();
    expect(backupReminder({ ...base, createdAt: at(22) })).toBeNull();
    expect(backupReminder(base)).toEqual({ kind: "never" });
  });

  it("reminds a week after the last download", () => {
    expect(backupReminder({ ...base, state: { ...STATE, lastDownloadAt: at(18).toISOString() } })).toBeNull();
    expect(backupReminder({ ...base, state: { ...STATE, lastDownloadAt: at(17).toISOString() } })).toEqual({ kind: "old", days: 7 });
  });

  it("with automatic backups on, speaks up only for a failure that left the newest copy overdue", () => {
    const old = { ...STATE, lastAutoAt: at(10).toISOString() };
    expect(backupReminder({ ...base, config: CONFIG, state: old })).toBeNull();
    const failing = { ...old, error: "FOLDER_MISSING" as const, errorAt: at(24).toISOString() };
    expect(backupReminder({ ...base, config: CONFIG, state: failing })).toEqual({ kind: "failing", days: 14, error: "FOLDER_MISSING" });
    expect(backupReminder({ ...base, config: CONFIG, state: { ...failing, lastAutoAt: at(22).toISOString() } })).toBeNull();
    // A recent download counts too.
    expect(backupReminder({ ...base, config: CONFIG, state: { ...failing, lastDownloadAt: at(23).toISOString() } })).toBeNull();
    expect(backupReminder({ ...base, config: CONFIG, state: { ...failing, lastAutoAt: null } })).toMatchObject({ kind: "failing", days: null });
  });

  it("stays quiet while snoozed", () => {
    const snoozed = { ...STATE, snoozedUntil: at(27).toISOString() };
    expect(backupReminder({ ...base, state: snoozed })).toBeNull();
    expect(backupReminder({ ...base, state: snoozed, now: at(28) })).toEqual({ kind: "never" });
  });
});

describe("automatic backups", () => {
  let data: { dir: string; cleanup: () => void };
  let out: { dir: string; cleanup: () => void };
  let runtime: AppRuntime;
  let folder: string;

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    data = makeTempDir();
    out = makeTempDir();
    folder = path.join(out.dir, "copies");
    mkdirSync(folder);
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: data.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    const { db } = runtime.require().database;
    db.insert(questions).values({ text: "Tell me about a fictional launch.", category: "behavioral" }).run();
    await runtime.require().files.put(Buffer.from("fictional transcript"));
  });
  afterEach(async () => {
    await runtime.backups.settled();
    runtime.lock();
    data.cleanup();
    out.cleanup();
    vi.restoreAllMocks();
  });

  const db = () => runtime.require().database.db;
  const turnOn = (change: Partial<AutoBackupConfig> = {}) => saveAutoBackup(db(), { folder, everyDays: 1, keep: 7, separateDrive: false, ...change });

  it("does nothing while off", async () => {
    await runtime.backups.runIfDue(at(24));
    expect(readdirSync(folder)).toEqual([]);
  });

  it("writes a whole copy that restores on another install", async () => {
    turnOn();
    expect(await runtime.backups.runNow(at(24))).toBeNull();
    const [name] = readdirSync(folder);
    expect(name).toBe("callbackiq-auto-2026-12-24-090000.ciqbackup");
    expect(getBackupState(db())).toMatchObject({ files: [name], lastAutoAt: at(24).toISOString(), error: null });

    const file = path.join(folder, name!);
    expect(readFileSync(file).includes(Buffer.from("fictional launch"))).toBe(false);
    const target = makeTempDir();
    const other = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: target.dir }));
    try {
      const staged = await stageBackup(target.dir, createReadStream(file));
      await saveStagedManifest(staged);
      await other.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false });
      expect(other.require().database.db.select().from(questions).all().map((q) => q.text)).toEqual(["Tell me about a fictional launch."]);
      // The restored install still knows its folder.
      expect(getAutoBackup(other.require().database.db)?.folder).toBe(folder);
    } finally {
      other.lock();
      target.cleanup();
    }
  });

  it("copies once a day, and joins a copy already being made", async () => {
    turnOn();
    await Promise.all([runtime.backups.runNow(at(23)), runtime.backups.runNow(at(23))]);
    await runtime.backups.runIfDue(at(23, 20));
    expect(readdirSync(folder)).toHaveLength(1);
    await runtime.backups.runIfDue(at(24, 8));
    expect(readdirSync(folder)).toHaveLength(2);
  });

  it("keeps the newest copies and never removes a file it did not write", async () => {
    turnOn();
    writeFileSync(path.join(folder, "callbackiq-auto-2020-01-01-000000.ciqbackup"), "someone else's");
    writeFileSync(path.join(folder, "notes.txt"), "mine");
    for (let d = 1; d <= 9; d++) expect(await runtime.backups.runNow(at(d))).toBeNull();
    const names = readdirSync(folder).sort();
    expect(names).toHaveLength(9);
    expect(names).toContain("notes.txt");
    expect(names).toContain("callbackiq-auto-2020-01-01-000000.ciqbackup");
    expect(names).not.toContain("callbackiq-auto-2026-12-02-090000.ciqbackup");
    expect(names).toContain("callbackiq-auto-2026-12-03-090000.ciqbackup");
    expect(getBackupState(db()).files).toHaveLength(7);
  });

  it("never recreates a missing folder, keeps older copies listed, and recovers when it is back", async () => {
    turnOn();
    await runtime.backups.runNow(at(23));
    saveAutoBackup(db(), { folder: path.join(out.dir, "gone"), everyDays: 1, keep: 7, separateDrive: false });
    expect(await runtime.backups.runNow(at(24))).toBe("FOLDER_MISSING");
    expect(existsSync(path.join(out.dir, "gone"))).toBe(false);
    expect(getBackupState(db())).toMatchObject({ error: "FOLDER_MISSING", lastAutoAt: null });
    mkdirSync(path.join(out.dir, "gone"));
    await runtime.backups.runIfDue(at(24, 9, 10));
    expect(getBackupState(db())).toMatchObject({ error: null });
  });

  it("refuses a folder that was on another drive and is now on the data's own", async () => {
    turnOn({ separateDrive: true });
    expect(await runtime.backups.runNow(at(24))).toBe("DRIVE_CHANGED");
    expect(readdirSync(folder)).toEqual([]);
  });

  it("a failed copy leaves nothing behind and does not count as a copy", async () => {
    turnOn();
    await runtime.backups.runNow(at(23));
    const { sqlite } = runtime.require().database;
    vi.spyOn(sqlite, "prepare").mockImplementationOnce(() => {
      throw new Error("disk trouble");
    });
    // The first prepare() of a copy that isn't a drizzle query is VACUUM INTO; either way the run must fail cleanly.
    const result = await runtime.backups.runNow(at(24));
    vi.mocked(sqlite.prepare).mockRestore();
    expect(result).toBe("FAILED");
    expect(readdirSync(folder)).toHaveLength(1);
    expect(readdirSync(path.join(data.dir, "tmp"))).toEqual([]);
  });

  it("finishes a copy when the vault locks meanwhile, and knows it after the next unlock", async () => {
    turnOn();
    const copying = runtime.backups.runNow(at(24));
    while (!readdirSync(folder).some((n) => n.endsWith(".partial"))) await new Promise((r) => setTimeout(r, 1));
    runtime.lock();
    await copying;
    await runtime.unlock(PASSPHRASE);
    expect(readdirSync(folder)).toEqual(["callbackiq-auto-2026-12-24-090000.ciqbackup"]);
    await verifyBackupFile(path.join(folder, "callbackiq-auto-2026-12-24-090000.ciqbackup"));
    expect(getBackupState(db()).files).toHaveLength(1);
  });

  it("does not keep the vault from locking", async () => {
    turnOn();
    const touch = vi.spyOn(runtime.session, "touch");
    await runtime.backups.runNow(at(24));
    await runtime.backups.runIfDue(at(25));
    expect(touch).not.toHaveBeenCalled();
  });

  it("runs by itself after unlocking and stops when locked", async () => {
    turnOn();
    const due = vi.spyOn(runtime.backups, "runIfDue").mockResolvedValue();
    vi.useFakeTimers();
    try {
      runtime.backups.start();
      vi.advanceTimersByTime(20_000);
      expect(due).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(10 * 60_000);
      expect(due).toHaveBeenCalledTimes(2);
      runtime.lock();
      vi.advanceTimersByTime(60 * 60_000);
      expect(due).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turning off or moving the folder forgets the old copies instead of removing them", async () => {
    turnOn();
    await runtime.backups.runNow(at(24));
    turnOffAutoBackup(db());
    expect(getAutoBackup(db())).toBeNull();
    expect(getBackupState(db()).files).toEqual([]);
    expect(readdirSync(folder)).toHaveLength(1);
  });

  it("reads unreadable settings as off, and records downloads and snoozes", () => {
    setSetting(db(), "backup.auto", "{nope");
    setSetting(db(), "backup.state", '{"files":3}');
    expect(getAutoBackup(db())).toBeNull();
    expect(getBackupState(db())).toEqual(STATE);
    recordDownload(db(), at(24));
    snoozeReminder(db(), at(24));
    expect(getBackupState(db())).toMatchObject({ lastDownloadAt: at(24).toISOString(), snoozedUntil: at(31).toISOString() });
    expect(hasDataToBackUp(db())).toBe(true);
  });

  it("spots a damaged copy", async () => {
    turnOn();
    await runtime.backups.runNow(at(24));
    const file = path.join(folder, readdirSync(folder)[0]!);
    const raw = readFileSync(file);
    const at600k = Math.floor(raw.length / 2);
    raw[at600k] = raw[at600k]! ^ 0xff;
    writeFileSync(file, raw);
    await expect(verifyBackupFile(file)).rejects.toMatchObject({ code: "DAMAGED" });
    writeFileSync(file, raw.subarray(0, raw.length - 2000));
    await expect(verifyBackupFile(file)).rejects.toMatchObject({ code: "INCOMPLETE" });
  });

  describe("picking the folder", () => {
    const appDir = () => path.join(out.dir, "app");
    beforeEach(() => mkdirSync(appDir()));

    it("creates only the last part, and takes a quoted path", async () => {
      const wanted = path.join(out.dir, "new");
      expect((await prepareFolder(`"${wanted}"`, data.dir, appDir())).separateDrive).toBe(false);
      expect(readdirSync(wanted)).toEqual([]);
      await expect(prepareFolder(path.join(out.dir, "a", "b"), data.dir, appDir())).rejects.toThrow(/can't be found/);
    });

    it("refuses relative paths, files, and anything inside the app or data folder", async () => {
      await expect(prepareFolder("  ", data.dir, appDir())).rejects.toThrow(/Enter the folder/);
      await expect(prepareFolder("backups", data.dir, appDir())).rejects.toThrow(/full path/);
      await expect(prepareFolder(path.join(data.dir, "b"), data.dir, appDir())).rejects.toThrow(/outside/);
      expect(existsSync(path.join(data.dir, "b"))).toBe(false);
      await expect(prepareFolder(appDir(), data.dir, appDir())).rejects.toThrow(/outside/);
      writeFileSync(path.join(out.dir, "f"), "");
      await expect(prepareFolder(path.join(out.dir, "f"), data.dir, appDir())).rejects.toThrow(/not a folder/);
      symlinkSync(data.dir, path.join(out.dir, "link"));
      await expect(prepareFolder(path.join(out.dir, "link"), data.dir, appDir())).rejects.toThrow(/outside/);
    });

    it("suggests the cloud folders that exist", async () => {
      mkdirSync(path.join(out.dir, "Dropbox"));
      expect(await suggestedFolders({}, out.dir)).toEqual([{ name: "Dropbox", folder: path.join(out.dir, "Dropbox", "CallbackIQ backups") }]);
      expect((await suggestedFolders({ OneDrive: folder }, out.dir)).map((s) => s.name)).toEqual(["OneDrive", "Dropbox"]);
    });
  });
});
