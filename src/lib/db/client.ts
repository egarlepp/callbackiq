import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { promises as fs } from "node:fs";
import path from "node:path";
import { VaultError } from "../vault/errors";
import * as schema from "./schema";

export type AppDatabase = BetterSQLite3Database<typeof schema>;
/** The database or an open transaction: anything that can run queries. */
export type DbExecutor = Pick<AppDatabase, "select" | "insert" | "update" | "delete">;

export interface OpenDatabase {
  sqlite: Database.Database;
  db: AppDatabase;
  close: () => void;
}

/** How long a writer waits for the lock before failing with SQLITE_BUSY. */
export const BUSY_TIMEOUT_MS = 5000;

/**
 * Opens the SQLCipher-encrypted database with a raw 256-bit key, then applies
 * WAL mode and busy_timeout. A wrong key fails here, before any query runs.
 *
 * `better-sqlite3` is aliased to `better-sqlite3-multiple-ciphers` in
 * package.json, so Drizzle's driver uses the encrypting build.
 */
export async function openDatabase(databasePath: string, dbKey: Uint8Array): Promise<OpenDatabase> {
  if (dbKey.length !== 32) throw new RangeError("Database key must be 32 bytes");
  await fs.mkdir(path.dirname(databasePath), { recursive: true, mode: 0o700 });

  const sqlite = new Database(databasePath);
  try {
    sqlite.pragma("cipher = 'sqlcipher'");
    sqlite.pragma("legacy = 4");
    sqlite.pragma(`key = "x'${Buffer.from(dbKey).toString("hex")}'"`);
    try {
      sqlite.prepare("SELECT count(*) FROM sqlite_master").get();
    } catch (cause) {
      throw new VaultError("WRONG_DATABASE_KEY", "Database could not be decrypted with this key", { cause });
    }
    const mode = sqlite.pragma("journal_mode = WAL", { simple: true });
    if (String(mode).toLowerCase() !== "wal") throw new Error(`Could not enable WAL mode (got ${String(mode)})`);
    sqlite.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("synchronous = NORMAL");
  } catch (err) {
    sqlite.close();
    throw err;
  }
  await fs.chmod(databasePath, 0o600);

  const db = drizzle({ client: sqlite, schema });
  return {
    sqlite,
    db,
    close: () => {
      if (sqlite.open) sqlite.close();
    },
  };
}
