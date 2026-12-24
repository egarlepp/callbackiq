import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { OpenDatabase } from "../db/client";
import { searchDocuments, type SearchDoc } from "./documents";
import { SEARCH_KINDS } from "./groups";

/*
 * The full-text index behind Search everywhere. It is one SQLite FTS5 table
 * inside the encrypted database, so nothing searchable is ever written outside
 * it, and it is derived: it can be dropped at any time and the next search
 * builds it again. That is why code creates it, not a migration, and why
 * backups leave its contents out.
 *
 * It is brought up to date when someone searches, not on every save: if
 * anything was written since the last search, the records are read again and
 * only the ones that changed are written.
 */

export const INDEX_TABLE = "search_index";

/** Column order matters: highlight() and bm25() count columns, and the small ones come first so checking hashes never reads the long texts. */
const CREATE = `CREATE VIRTUAL TABLE ${INDEX_TABLE} USING fts5(key UNINDEXED, hash UNINDEXED, grp UNINDEXED, kind UNINDEXED, href UNINDEXED, marks UNINDEXED, title, context, body, tokenize='unicode61 remove_diacritics 2')`;
export const TITLE_COLUMN = 6;
export const BODY_COLUMN = 8;

/** What the database looked like when its index was last brought up to date. */
const upToDateAt = new WeakMap<Database.Database, string>();

/** Moves with every row this connection writes (cascades included) and every commit by another one. */
function changeMark(sqlite: Database.Database): string {
  const { n } = sqlite.prepare("SELECT total_changes() AS n").get() as { n: number };
  return `${n}:${String(sqlite.pragma("data_version", { simple: true }))}`;
}

/** Drops the index and creates it empty. */
export function clearSearchIndex(sqlite: Database.Database): void {
  sqlite.transaction(() => {
    sqlite.exec(`DROP TABLE IF EXISTS ${INDEX_TABLE}`);
    sqlite.exec(CREATE);
  })();
  upToDateAt.delete(sqlite);
}

/** Creates the index when it is missing or was made by a version with other columns. */
export function ensureSearchIndex(sqlite: Database.Database): void {
  const row = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(INDEX_TABLE) as { sql: string } | undefined;
  if (row?.sql !== CREATE) clearSearchIndex(sqlite);
}

const hashOf = (d: SearchDoc, marks: string) => createHash("sha256").update([d.kind, d.href, marks, d.title, d.context, d.body].join("\u0000")).digest("base64");

/** Brings the index in line with the records. Does nothing when nothing was written since the last time. */
export function syncSearchIndex({ sqlite, db }: Pick<OpenDatabase, "sqlite" | "db">): void {
  ensureSearchIndex(sqlite);
  if (upToDateAt.get(sqlite) === changeMark(sqlite)) return;
  sqlite.transaction(() => {
    const indexed = new Map(
      (sqlite.prepare(`SELECT rowid, key, hash FROM ${INDEX_TABLE}`).all() as { rowid: number; key: string; hash: string }[]).map((r) => [r.key, r]),
    );
    const remove = sqlite.prepare(`DELETE FROM ${INDEX_TABLE} WHERE rowid = ?`);
    const insert = sqlite.prepare(`INSERT INTO ${INDEX_TABLE} (key, hash, grp, kind, href, marks, title, context, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const doc of searchDocuments(db)) {
      const marks = JSON.stringify(doc.marks);
      const hash = hashOf(doc, marks);
      const old = indexed.get(doc.key);
      indexed.delete(doc.key);
      if (old?.hash === hash) continue;
      if (old) remove.run(old.rowid);
      insert.run(doc.key, hash, SEARCH_KINDS[doc.kind].group, doc.kind, doc.href, marks, doc.title, doc.context, doc.body);
    }
    for (const gone of indexed.values()) remove.run(gone.rowid);
  })();
  upToDateAt.set(sqlite, changeMark(sqlite));
}
