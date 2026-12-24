import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";
import { openDatabase } from "../db/client";
import { runMigrations } from "../db/migrate";
import { wipe } from "../vault/crypto";
import { VaultError } from "../vault/errors";
import { KEYFILE_NAME } from "../vault/keyfile";
import { tempDir } from "../vault/temp";
import { clearSearchIndex } from "../search/search-index";
import { deriveKeys, unlockWithPassphrase, unlockWithRecoveryKey } from "../vault/vault";
import { BACKUP_EXTENSION } from "./constants";
import { readTar, TarError, TarWriter, type EntrySink, type WrittenEntry } from "./tar";

/*
 * Full backup and restore.
 *
 * A backup is a tar file holding the install's data exactly as it sits on disk,
 * so nothing in it is ever decrypted:
 *
 *   callbackiq-backup.json  format marker (plain JSON, no personal data)
 *   keyfile.json            the master key, wrapped by the passphrase and by the recovery key
 *   callbackiq.db           a consistent SQLCipher snapshot (VACUUM INTO), still encrypted
 *   settings/*.json         sealed settings: Claude API key and model, calendar links
 *   files/<uuid>.enc        encrypted documents and recordings
 *   manifest.json           sizes and SHA-256 of every entry above, written last
 *
 * Whoever has the backup file still needs the passphrase that was set when it
 * was made, or the recovery key, to read anything. The whole database is copied,
 * so tables added by future migrations are covered without code changes.
 * Speech models (<dataDir>/models) and temp files are not included.
 */

export { BACKUP_EXTENSION, RESTORE_CONFIRM_WORD } from "./constants";
export const BACKUP_FORMAT = "callbackiq-backup";
export const BACKUP_FORMAT_VERSION = 1;
export const HEADER_ENTRY = "callbackiq-backup.json";
export const MANIFEST_ENTRY = "manifest.json";
export const DATABASE_ENTRY = "callbackiq.db";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FILE_ENTRY = new RegExp(`^files/${UUID}\\.enc$`);
const SETTINGS_ENTRY = /^settings\/[a-z0-9][a-z0-9-]{0,40}\.json$/;
const STAGING_ID = new RegExp(`^${UUID}$`);
const STAGING_PREFIX = "restore-";
/** Staged uploads older than this are removed the next time a restore starts. */
const STAGING_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_JSON_ENTRY_BYTES = 1024 * 1024;

export type BackupErrorCode =
  | "NOT_A_BACKUP"
  | "UNSUPPORTED_FORMAT"
  | "INCOMPLETE"
  | "DAMAGED"
  | "NEWER_VERSION"
  | "NOT_FOUND"
  | "HAS_DATA"
  | "LOCKED";

const MESSAGES: Record<BackupErrorCode, string> = {
  NOT_A_BACKUP: "This is not a CallbackIQ backup file.",
  UNSUPPORTED_FORMAT: "This backup was made in a format this version of CallbackIQ does not read. Update the app and try again.",
  INCOMPLETE: "The backup file is incomplete. It may have been cut off while downloading or copying.",
  DAMAGED: "The backup file is damaged: its contents do not match its checksums.",
  NEWER_VERSION: "This backup was made by a newer version of CallbackIQ. Update the app on this computer, then restore.",
  NOT_FOUND: "The uploaded backup has expired. Choose the file again.",
  HAS_DATA: "This install already has data. Confirm that you want to replace it.",
  LOCKED: "This install has data and is locked. Unlock it first, then restore from Settings, Backup and export.",
};

export class BackupError extends Error {
  readonly code: BackupErrorCode;
  constructor(code: BackupErrorCode, options?: { cause?: unknown }) {
    super(MESSAGES[code], options);
    this.name = "BackupError";
    this.code = code;
  }
}

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const backupHeaderSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.number().int().positive(),
  appVersion: z.string().max(40),
  createdAt: z.iso.datetime(),
});
export type BackupHeader = z.infer<typeof backupHeaderSchema>;

export const backupManifestSchema = backupHeaderSchema.extend({
  /** Database migrations applied when the backup was made (drizzle "created_at" values). */
  migrations: z.array(z.number().int().nonnegative()).max(10_000),
  entries: z
    .array(z.object({ path: z.string().max(100), size: z.number().int().nonnegative(), sha256: sha256Hex }))
    .max(1_000_000),
});
export type BackupManifest = z.infer<typeof backupManifestSchema>;

function isDataEntry(name: string): boolean {
  return name === KEYFILE_NAME || name === DATABASE_ENTRY || SETTINGS_ENTRY.test(name) || FILE_ENTRY.test(name);
}

/** "2026-12-13-0905" style date for file names, in local time. */
export function fileDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

function appliedMigrations(sqlite: Database.Database): number[] {
  const exists = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  if (!exists) return [];
  return (sqlite.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at").all() as { created_at: number | string }[]).map(
    (r) => Number(r.created_at),
  );
}

export interface CreatedBackup {
  /** The finished backup: under <dataDir>/tmp unless a target was given. The caller owns it. */
  path: string;
  /** Suggested download name. */
  fileName: string;
  manifest: BackupManifest;
}

/**
 * Writes a full backup of an unlocked install to a temp file. The database is
 * copied with VACUUM INTO, which reads one consistent snapshot (WAL included)
 * and writes it encrypted with the same key, while the app keeps running.
 */
export async function createBackup(opts: {
  sqlite: Database.Database;
  dataDir: string;
  appVersion: string;
  now?: Date;
  /** Where to write the backup instead of <dataDir>/tmp. Must not exist yet. */
  target?: string;
}): Promise<CreatedBackup> {
  const now = opts.now ?? new Date();
  const work = tempDir(opts.dataDir);
  await fs.mkdir(work, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const snapshot = path.join(work, `backup-${id}.db`);
  const target = opts.target ?? path.join(work, `backup-${id}${BACKUP_EXTENSION}`);

  // The file list is read after the snapshot: a file added in between is an
  // orphan (harmless); a file the snapshot refers to cannot have been removed
  // yet, because removals delete the row first.
  //
  // The search index repeats text that is already in the other tables, so it is
  // emptied first to keep the backup small. The next search builds it again.
  let migrations: number[];
  try {
    clearSearchIndex(opts.sqlite);
    opts.sqlite.prepare("VACUUM INTO ?").run(snapshot);
    migrations = appliedMigrations(opts.sqlite);
  } catch (err) {
    await fs.rm(snapshot, { force: true });
    throw err;
  }
  const header: BackupHeader = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: opts.appVersion,
    createdAt: now.toISOString(),
  };

  let writer: TarWriter;
  try {
    writer = await TarWriter.create(target);
  } catch (err) {
    await fs.rm(snapshot, { force: true });
    throw err;
  }
  try {
    await writer.addBuffer(HEADER_ENTRY, Buffer.from(JSON.stringify(header, null, 2)), now);
    const entries: WrittenEntry[] = [];
    entries.push(await writer.addFile(KEYFILE_NAME, path.join(opts.dataDir, KEYFILE_NAME)));
    entries.push(await writer.addFile(DATABASE_ENTRY, snapshot));
    for (const name of await listDir(path.join(opts.dataDir, "settings"))) {
      const entry = `settings/${name}`;
      if (SETTINGS_ENTRY.test(entry)) entries.push(await writer.addFile(entry, path.join(opts.dataDir, "settings", name)));
    }
    for (const name of await listDir(path.join(opts.dataDir, "files"))) {
      const entry = `files/${name}`;
      if (!FILE_ENTRY.test(entry)) continue; // skips *.partial writes in progress
      try {
        entries.push(await writer.addFile(entry, path.join(opts.dataDir, "files", name)));
      } catch (err) {
        // Deleted between listing and copying: its row is already gone.
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
    }
    const manifest: BackupManifest = {
      ...header,
      migrations,
      entries: entries.map((e) => ({ path: e.name, size: e.size, sha256: e.sha256 })),
    };
    await writer.addBuffer(MANIFEST_ENTRY, Buffer.from(JSON.stringify(manifest, null, 2)), now);
    await writer.finish();
    return { path: target, fileName: `callbackiq-backup-${fileDate(now)}${BACKUP_EXTENSION}`, manifest };
  } catch (err) {
    await writer.abort();
    await fs.rm(target, { force: true });
    throw err;
  } finally {
    await fs.rm(snapshot, { force: true });
  }
}

/** Roughly how big a backup made now would be: the database, every stored file and the settings. */
export async function estimateBackupBytes(dataDir: string): Promise<number> {
  const size = async (p: string) => (await fs.stat(p).catch(() => null))?.size ?? 0;
  let total = (await size(path.join(dataDir, DATABASE_ENTRY))) + (await size(path.join(dataDir, `${DATABASE_ENTRY}-wal`)));
  for (const dir of ["files", "settings"]) {
    for (const name of await listDir(path.join(/*turbopackIgnore: true*/ dataDir, dir))) total += await size(path.join(/*turbopackIgnore: true*/ dataDir, dir, name));
  }
  return total;
}

/**
 * Reads a finished backup back from disk and checks every entry against its
 * manifest. Nothing is written or decrypted. Throws a BackupError when the
 * file is not whole.
 */
export async function verifyBackupFile(file: string): Promise<BackupManifest> {
  const seen = new Map<string, { size: number; sha256: string }>();
  const last: { manifest: Buffer | null } = { manifest: null };
  try {
    await readTar(createReadStream(file), async (name, size) => {
      if (name === MANIFEST_ENTRY) return memorySink(64 * MAX_JSON_ENTRY_BYTES, (data) => void (last.manifest = data));
      const hash = createHash("sha256");
      return {
        async write(chunk) {
          hash.update(chunk);
        },
        async end() {
          if (name !== HEADER_ENTRY) seen.set(name, { size, sha256: hash.digest("hex") });
        },
      };
    });
  } catch (err) {
    if (err instanceof TarError) throw new BackupError("INCOMPLETE", { cause: err });
    throw err;
  }
  if (!last.manifest) throw new BackupError("INCOMPLETE");
  let manifest: BackupManifest;
  try {
    manifest = backupManifestSchema.parse(JSON.parse(last.manifest.toString("utf8")));
  } catch (cause) {
    throw new BackupError("DAMAGED", { cause });
  }
  const whole =
    manifest.entries.length === seen.size &&
    manifest.entries.every((e) => seen.get(e.path)?.size === e.size && seen.get(e.path)?.sha256 === e.sha256);
  if (!whole) throw new BackupError("DAMAGED");
  return manifest;
}

// ── Restore: stage, verify, then swap (the swap lives in AppRuntime) ───────

export interface StagedBackup {
  id: string;
  dir: string;
  manifest: BackupManifest;
}

export function stagingDir(dataDir: string, id: string): string {
  if (!STAGING_ID.test(id)) throw new BackupError("NOT_FOUND");
  return path.join(tempDir(dataDir), `${STAGING_PREFIX}${id}`);
}

async function removeStaleStaging(dataDir: string, now: number): Promise<void> {
  let names: string[];
  try {
    names = await fs.readdir(tempDir(dataDir));
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.startsWith(STAGING_PREFIX))) {
    const full = path.join(tempDir(dataDir), name);
    const stat = await fs.stat(full).catch(() => null);
    if (stat && now - stat.mtimeMs > STAGING_MAX_AGE_MS) await fs.rm(full, { recursive: true, force: true });
  }
}

function memorySink(limit: number, done: (data: Buffer) => void): EntrySink {
  const parts: Buffer[] = [];
  let size = 0;
  return {
    async write(chunk) {
      size += chunk.length;
      if (size > limit) throw new BackupError("NOT_A_BACKUP");
      parts.push(Buffer.from(chunk));
    },
    async end() {
      done(Buffer.concat(parts));
    },
  };
}

/**
 * Reads an uploaded backup into a private staging folder under <dataDir>/tmp,
 * checking every entry name against an allow-list and every byte against the
 * manifest. Nothing is decrypted and the live data is not touched.
 */
export async function stageBackup(dataDir: string, source: AsyncIterable<Uint8Array>, now = Date.now()): Promise<StagedBackup> {
  await removeStaleStaging(dataDir, now);
  const id = randomUUID();
  const dir = stagingDir(dataDir, id);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const seen = new Map<string, { size: number; sha256: string }>();
  let header: BackupHeader | null = null;
  let manifestRaw: Buffer | null = null;
  const openHandles = new Set<fs.FileHandle>();

  try {
    try {
      await readTar(source, async (name, size) => {
        if (!header && name !== HEADER_ENTRY) throw new BackupError("NOT_A_BACKUP");
        if (manifestRaw) throw new BackupError("NOT_A_BACKUP"); // nothing may follow the manifest
        if (name === HEADER_ENTRY) {
          if (header) throw new BackupError("NOT_A_BACKUP");
          return memorySink(MAX_JSON_ENTRY_BYTES, (data) => {
            let json: unknown;
            try {
              json = JSON.parse(data.toString("utf8"));
            } catch {
              throw new BackupError("NOT_A_BACKUP");
            }
            const parsed = backupHeaderSchema.safeParse(json);
            if (!parsed.success) throw new BackupError("NOT_A_BACKUP");
            if (parsed.data.formatVersion > BACKUP_FORMAT_VERSION) throw new BackupError("UNSUPPORTED_FORMAT");
            header = parsed.data;
          });
        }
        if (name === MANIFEST_ENTRY) {
          return memorySink(64 * MAX_JSON_ENTRY_BYTES, (data) => {
            manifestRaw = data;
          });
        }
        if (!isDataEntry(name) || seen.has(name)) throw new BackupError("NOT_A_BACKUP");
        const dest = path.join(dir, ...name.split("/"));
        await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
        const handle = await fs.open(dest, "wx", 0o600);
        openHandles.add(handle);
        const hash = createHash("sha256");
        return {
          async write(chunk) {
            hash.update(chunk);
            await handle.write(chunk);
          },
          async end() {
            await handle.close();
            openHandles.delete(handle);
            seen.set(name, { size, sha256: hash.digest("hex") });
          },
        };
      });
    } catch (err) {
      if (err instanceof TarError) {
        throw new BackupError(err.message.includes("incomplete") ? "INCOMPLETE" : "NOT_A_BACKUP", { cause: err });
      }
      throw err;
    }

    if (!header) throw new BackupError("NOT_A_BACKUP");
    if (!manifestRaw) throw new BackupError("INCOMPLETE");
    let manifestJson: unknown;
    try {
      manifestJson = JSON.parse((manifestRaw as Buffer).toString("utf8"));
    } catch (cause) {
      throw new BackupError("DAMAGED", { cause });
    }
    const manifest = backupManifestSchema.safeParse(manifestJson);
    if (!manifest.success) throw new BackupError("DAMAGED");
    const listed = new Map(manifest.data.entries.map((e) => [e.path, e]));
    if (listed.size !== seen.size || !listed.has(KEYFILE_NAME) || !listed.has(DATABASE_ENTRY)) {
      throw new BackupError(seen.size < listed.size ? "INCOMPLETE" : "DAMAGED");
    }
    for (const [name, got] of seen) {
      const want = listed.get(name);
      if (!want || want.size !== got.size || want.sha256 !== got.sha256) throw new BackupError("DAMAGED");
    }
    return { id, dir, manifest: manifest.data };
  } catch (err) {
    for (const h of openHandles) await h.close().catch(() => undefined);
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
}

/** Reads back a staged backup's manifest, for the confirm step. */
export async function readStagedBackup(dataDir: string, id: string): Promise<StagedBackup> {
  const dir = stagingDir(dataDir, id);
  try {
    await fs.access(path.join(dir, KEYFILE_NAME));
    const manifest = backupManifestSchema.parse(JSON.parse(await fs.readFile(path.join(dir, ".manifest.json"), "utf8")));
    return { id, dir, manifest };
  } catch (cause) {
    throw new BackupError("NOT_FOUND", { cause });
  }
}

/** Keeps the manifest beside the staged data so the confirm step can show it. */
export async function saveStagedManifest(staged: StagedBackup): Promise<void> {
  await fs.writeFile(path.join(staged.dir, ".manifest.json"), JSON.stringify(staged.manifest), { mode: 0o600 });
}

export async function discardStagedBackup(dataDir: string, id: string): Promise<void> {
  await fs.rm(stagingDir(dataDir, id), { recursive: true, force: true });
}

export type RestoreCredential = { kind: "passphrase"; passphrase: string } | { kind: "recovery"; recoveryKey: string };

export type SchemaComparison = { status: "same" } | { status: "older"; pending: number } | { status: "newer" };

/** Compares a backup's applied migrations with the ones this app ships. */
export function compareMigrations(backup: readonly number[], migrationsDir: string): SchemaComparison {
  const known = new Set(readMigrationFiles({ migrationsFolder: migrationsDir }).map((m) => m.folderMillis));
  if (backup.some((m) => !known.has(m))) return { status: "newer" };
  const applied = new Set(backup);
  const pending = [...known].filter((m) => !applied.has(m)).length;
  return pending ? { status: "older", pending } : { status: "same" };
}

/**
 * Proves the credential opens the staged backup, opens its database with the
 * derived key, refuses a backup from a newer app version, and brings an older
 * one up to date by running this app's migrations on the staged copy. Returns
 * the master key: the caller owns it and must wipe it.
 */
export async function verifyStagedBackup(
  dataDir: string,
  id: string,
  credential: RestoreCredential,
  migrationsDir: string,
): Promise<Buffer> {
  const { dir } = await readStagedBackup(dataDir, id);
  const masterKey =
    credential.kind === "passphrase"
      ? await unlockWithPassphrase(dir, credential.passphrase)
      : await unlockWithRecoveryKey(dir, credential.recoveryKey);
  const keys = deriveKeys(masterKey);
  try {
    const database = await openDatabase(path.join(dir, DATABASE_ENTRY), keys.dbKey);
    try {
      const comparison = compareMigrations(appliedMigrations(database.sqlite), migrationsDir);
      if (comparison.status === "newer") throw new BackupError("NEWER_VERSION");
      runMigrations(database.db, migrationsDir);
      const check = database.sqlite.pragma("quick_check", { simple: true });
      if (check !== "ok") throw new BackupError("DAMAGED");
      // Leave a single self-contained file behind, with no -wal or -shm.
      database.sqlite.pragma("wal_checkpoint(TRUNCATE)");
    } finally {
      database.close();
    }
    return masterKey;
  } catch (err) {
    wipe(masterKey);
    if (err instanceof VaultError && err.code === "WRONG_DATABASE_KEY") throw new BackupError("DAMAGED", { cause: err });
    throw err;
  } finally {
    wipe(keys.dbKey, keys.fileKey);
  }
}

/** The data items a restore replaces, relative to the data folder. Speech models and tmp stay. */
export const DATA_ITEMS = [KEYFILE_NAME, DATABASE_ENTRY, `${DATABASE_ENTRY}-wal`, `${DATABASE_ENTRY}-shm`, "files", "settings"] as const;

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}

export interface SwapResult {
  /** Folder name under the data folder holding the replaced data, or null if there was none. */
  setAside: string | null;
  /** Puts the replaced data back. Only valid until the next restore. */
  rollback: () => Promise<void>;
}

/**
 * Moves the current data into <dataDir>/pre-restore-<date>/ (never deleted
 * here) and the staged backup into its place, using renames within the data
 * folder. If a move fails, everything moved so far is put back.
 */
export async function swapInStagedBackup(dataDir: string, id: string, now = new Date()): Promise<SwapResult> {
  const staged = stagingDir(dataDir, id);
  const present = [];
  for (const item of DATA_ITEMS) if (await exists(path.join(dataDir, item))) present.push(item);
  const setAside = present.length ? `pre-restore-${fileDate(now)}-${randomUUID().slice(0, 8)}` : null;
  const asideDir = setAside ? path.join(dataDir, setAside) : null;
  const movedAside: string[] = [];
  const movedIn: string[] = [];

  const rollback = async () => {
    for (const item of movedIn.splice(0).reverse()) {
      await fs.rm(path.join(dataDir, item), { recursive: true, force: true });
    }
    if (!asideDir) return;
    for (const item of movedAside.splice(0).reverse()) {
      await fs.rename(path.join(asideDir, item), path.join(dataDir, item));
    }
    // rmdir, not rm -r: if anything is still in there, it stays.
    await fs.rmdir(asideDir).catch(() => undefined);
  };

  try {
    if (asideDir) {
      await fs.mkdir(asideDir, { mode: 0o700 });
      for (const item of present) {
        await fs.rename(path.join(dataDir, item), path.join(asideDir, item));
        movedAside.push(item);
      }
    }
    for (const item of DATA_ITEMS) {
      const from = path.join(staged, item);
      if (!(await exists(from))) continue;
      await fs.rename(from, path.join(dataDir, item));
      movedIn.push(item);
    }
  } catch (err) {
    await rollback();
    throw err;
  }
  await fs.rm(staged, { recursive: true, force: true });
  return { setAside, rollback };
}
