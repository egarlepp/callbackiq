import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUSY_TIMEOUT_MS, openDatabase, type OpenDatabase } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { companies, interviewers, questions, questionSources, roles } from "@/lib/db/schema";
import { VaultError } from "@/lib/vault/errors";
import { makeTempDir } from "./helpers";

const MIGRATIONS = path.resolve("drizzle");
const MARKER = "Tell me about a time you UNIQUE-PLAINTEXT-MARKER-7f3a";

describe("encrypted database", () => {
  let dir: string;
  let cleanup: () => void;
  let dbPath: string;
  let handle: OpenDatabase | null = null;
  const key = randomBytes(32);

  beforeEach(() => {
    ({ dir, cleanup } = makeTempDir());
    dbPath = path.join(dir, "callbackiq.db");
  });
  afterEach(() => {
    handle?.close();
    handle = null;
    cleanup();
  });

  it("uses WAL mode, busy_timeout and foreign keys", async () => {
    handle = await openDatabase(dbPath, key);
    expect(handle.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(handle.sqlite.pragma("busy_timeout", { simple: true })).toBe(BUSY_TIMEOUT_MS);
    expect(handle.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("stores questions tagged by role and interviewer", async () => {
    handle = await openDatabase(dbPath, key);
    runMigrations(handle.db, MIGRATIONS);
    const { db } = handle;
    const [company] = db.insert(companies).values({ name: "Fernbrook Logistics" }).returning().all();
    const [role] = db.insert(roles).values({ companyId: company!.id, title: "Head of Product Operations" }).returning().all();
    const [priya] = db.insert(interviewers).values({ name: "Priya Okafor", companyId: company!.id }).returning().all();
    const [question] = db.insert(questions).values({ text: MARKER, category: "behavioral" }).returning().all();
    db.insert(questionSources).values({ questionId: question!.id, roleId: role!.id, interviewerId: priya!.id }).run();

    const askedByPriya = db
      .select({ text: questions.text })
      .from(questionSources)
      .innerJoin(questions, eq(questions.id, questionSources.questionId))
      .where(eq(questionSources.interviewerId, priya!.id))
      .all();
    expect(askedByPriya).toEqual([{ text: MARKER }]);
  });

  it("writes no plaintext to the database or WAL files", async () => {
    handle = await openDatabase(dbPath, key);
    runMigrations(handle.db, MIGRATIONS);
    handle.db.insert(questions).values({ text: MARKER, category: "behavioral" }).run();

    const needle = Buffer.from("UNIQUE-PLAINTEXT-MARKER");
    // While open, the new row sits in the WAL file.
    expect(existsSync(`${dbPath}-wal`)).toBe(true);
    for (const file of [dbPath, `${dbPath}-wal`]) {
      expect(readFileSync(file).includes(needle)).toBe(false);
    }
    handle.close();
    handle = null;
    expect(readFileSync(dbPath).includes(needle)).toBe(false);
    expect(readFileSync(dbPath).includes(Buffer.from("SQLite format 3"))).toBe(false);
  });

  it("refuses to open with the wrong key", async () => {
    handle = await openDatabase(dbPath, key);
    runMigrations(handle.db, MIGRATIONS);
    handle.close();
    handle = null;
    await expect(openDatabase(dbPath, randomBytes(32))).rejects.toSatisfy(
      (e: unknown) => e instanceof VaultError && e.code === "WRONG_DATABASE_KEY",
    );
  });

  it("enforces foreign keys", async () => {
    handle = await openDatabase(dbPath, key);
    runMigrations(handle.db, MIGRATIONS);
    expect(() => handle!.db.insert(questionSources).values({ questionId: "missing" }).run()).toThrow();
  });
});
