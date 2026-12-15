import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { RELEASES } from "@/lib/app/release-notes";
import {
  BackupError,
  compareMigrations,
  createBackup,
  HEADER_ENTRY,
  MANIFEST_ENTRY,
  readStagedBackup,
  saveStagedManifest,
  stageBackup,
} from "@/lib/backup/backup";
import { readTar, TarWriter } from "@/lib/backup/tar";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, encryptedFiles, questions } from "@/lib/db/schema";
import { VaultError } from "@/lib/vault/errors";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const MIGRATIONS = path.resolve("drizzle");

function runtimeFor(dir: string): AppRuntime {
  return new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir, CALLBACKIQ_IDLE_LOCK_MINUTES: "5" }));
}

async function stageFile(dataDir: string, file: string) {
  const staged = await stageBackup(dataDir, createReadStream(file));
  await saveStagedManifest(staged);
  return staged;
}

async function* chunks(buf: Buffer, size: number): AsyncIterable<Uint8Array> {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size);
}

describe("tar", () => {
  let dir: string;
  let cleanup: () => void;
  beforeEach(() => ({ dir, cleanup } = makeTempDir()));
  afterEach(() => cleanup());

  it("round-trips entries of awkward sizes through small chunks", async () => {
    const src = path.join(dir, "big.bin");
    const big = Buffer.alloc(70_001, 7);
    writeFileSync(src, big);
    const file = path.join(dir, "a.tar");
    const w = await TarWriter.create(file);
    await w.addBuffer("empty.txt", Buffer.alloc(0));
    await w.addBuffer("a/one.txt", Buffer.from("x"));
    const entry = await w.addFile("files/big.bin", src);
    await w.finish();
    expect(entry.size).toBe(70_001);

    const got = new Map<string, Buffer>();
    const names = await readTar(chunks(readFileSync(file), 333), async (name) => {
      const parts: Buffer[] = [];
      return {
        write: async (c) => void parts.push(Buffer.from(c)),
        end: async () => void got.set(name, Buffer.concat(parts)),
      };
    });
    expect(names).toEqual(["empty.txt", "a/one.txt", "files/big.bin"]);
    expect(got.get("files/big.bin")!.equals(big)).toBe(true);
    expect(got.get("empty.txt")!.length).toBe(0);
  });

  it("refuses unsafe entry names when writing", async () => {
    const w = await TarWriter.create(path.join(dir, "b.tar"));
    await expect(w.addBuffer("../evil", Buffer.from("x"))).rejects.toThrow();
    await w.abort();
  });
});

describe("backup and restore", () => {
  let source: { dir: string; cleanup: () => void };
  let target: { dir: string; cleanup: () => void };
  let a: AppRuntime;
  let b: AppRuntime;
  let recoveryKey: string;
  let backupFile: string;
  let fileId: string;

  beforeEach(async () => {
    source = makeTempDir();
    target = makeTempDir();
    a = runtimeFor(source.dir);
    b = runtimeFor(target.dir);
    ({ recoveryKey } = await a.setup(PASSPHRASE, FAST_KDF));
    const ctx = a.require();
    const db = ctx.database.db;
    const q = db.insert(questions).values({ text: "Tell me about a hard launch.", category: "behavioral" }).returning().get();
    db.insert(answerLibrary)
      .values({ questionId: q.id, answer: [{ text: "I led the fictional Orbit launch.", factIds: [], gap: null, framing: false }] })
      .run();
    db.insert(attempts).values({ questionId: q.id, attemptNo: 1, transcript: "Practice answer text.", status: "answered" }).run();
    const stored = await ctx.files.put(Buffer.from("fictional transcript"));
    fileId = stored.id;
    db.insert(encryptedFiles).values({ id: stored.id, sha256: stored.sha256, sizeBytes: stored.sizeBytes, mimeType: "text/plain", originalName: "t.txt" }).run();
    await ctx.settings.write({ apiKey: "sk-ant-fictional-key", model: null });
    const created = await createBackup({ sqlite: ctx.database.sqlite, dataDir: source.dir, appVersion: RELEASES[0]!.version });
    backupFile = path.join(source.dir, "out.ciqbackup");
    await fs.rename(created.path, backupFile);
  });

  afterEach(() => {
    a.lock();
    b.lock();
    source.cleanup();
    target.cleanup();
  });

  it("writes a backup that holds only ciphertext and a manifest", async () => {
    const raw = readFileSync(backupFile);
    expect(raw.includes(Buffer.from("Tell me about a hard launch"))).toBe(false);
    expect(raw.includes(Buffer.from("fictional transcript"))).toBe(false);
    expect(raw.includes(Buffer.from("sk-ant-fictional-key"))).toBe(false);
    const names: string[] = [];
    await readTar(createReadStream(backupFile), async (name) => {
      names.push(name);
      return { write: async () => undefined, end: async () => undefined };
    });
    expect(names[0]).toBe(HEADER_ENTRY);
    expect(names.at(-1)).toBe(MANIFEST_ENTRY);
    expect(names).toEqual(expect.arrayContaining(["keyfile.json", "callbackiq.db", "settings/claude.json", `files/${fileId}.enc`]));
    // The temp snapshot is gone.
    expect(readdirSync(path.join(source.dir, "tmp")).filter((n) => n.endsWith(".db"))).toEqual([]);
  });

  it("restores onto a fresh install with the passphrase", async () => {
    const staged = await stageFile(target.dir, backupFile);
    expect(await b.status()).toBe("uninitialized");
    const result = await b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false });
    expect(result.setAside).toBeNull();
    expect(await b.status()).toBe("unlocked");
    const ctx = b.require();
    expect(ctx.database.db.select().from(questions).all()).toHaveLength(1);
    expect((await ctx.files.read(fileId)).toString()).toBe("fictional transcript");
    expect((await ctx.settings.read()).apiKey).toBe("sk-ant-fictional-key");
    // Unlocks again later with the same passphrase.
    b.lock();
    await b.unlock(PASSPHRASE);
  });

  it("restores with the recovery key", async () => {
    const staged = await stageFile(target.dir, backupFile);
    await b.restore(staged.id, { kind: "recovery", recoveryKey }, { replaceExisting: false });
    expect(b.require().database.db.select().from(questions).all()).toHaveLength(1);
  });

  it("leaves the install untouched after a wrong passphrase, and the upload can be retried", async () => {
    const staged = await stageFile(target.dir, backupFile);
    await expect(b.restore(staged.id, { kind: "passphrase", passphrase: "not the passphrase!!" }, { replaceExisting: false })).rejects.toMatchObject({
      code: "WRONG_PASSPHRASE",
    });
    expect(await b.status()).toBe("uninitialized");
    await expect(readStagedBackup(target.dir, staged.id)).resolves.toBeTruthy();
    await b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false });
    expect(await b.status()).toBe("unlocked");
  });

  it("will not replace existing data without confirmation, and refuses a locked install", async () => {
    await b.setup("another passphrase 123", FAST_KDF);
    b.require().database.db.insert(questions).values({ text: "Old install question", category: "motivation" }).run();
    const staged = await stageFile(target.dir, backupFile);
    await expect(b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false })).rejects.toMatchObject({
      code: "HAS_DATA",
    });
    b.lock();
    await expect(b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: true })).rejects.toMatchObject({
      code: "LOCKED",
    });
  });

  it("replaces existing data when confirmed, keeping the old data set aside", async () => {
    await b.setup("another passphrase 123", FAST_KDF);
    b.require().database.db.insert(questions).values({ text: "Old install question", category: "motivation" }).run();
    const staged = await stageFile(target.dir, backupFile);
    const { setAside } = await b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: true });
    expect(setAside).toMatch(/^pre-restore-/);
    expect(existsSync(path.join(target.dir, setAside!, "keyfile.json"))).toBe(true);
    expect(existsSync(path.join(target.dir, setAside!, "callbackiq.db"))).toBe(true);
    const texts = b.require().database.db.select().from(questions).all().map((q) => q.text);
    expect(texts).toEqual(["Tell me about a hard launch."]);
    // The restored install now opens with the backup's passphrase, not the old one.
    b.lock();
    await expect(b.unlock("another passphrase 123")).rejects.toBeInstanceOf(VaultError);
    await b.unlock(PASSPHRASE);
  });

  it("puts the old data back if the restored data fails to open", async () => {
    await b.setup("another passphrase 123", FAST_KDF);
    b.require().database.db.insert(questions).values({ text: "Old install question", category: "motivation" }).run();
    const staged = await stageFile(target.dir, backupFile);
    const spy = vi.spyOn(b as unknown as { open: (k: Buffer) => Promise<void> }, "open").mockRejectedValueOnce(new Error("simulated failure"));
    await expect(b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: true })).rejects.toThrow("simulated failure");
    spy.mockRestore();
    expect(readdirSync(target.dir).filter((n) => n.startsWith("pre-restore-"))).toEqual([]);
    await b.unlock("another passphrase 123");
    expect(b.require().database.db.select().from(questions).all().map((q) => q.text)).toEqual(["Old install question"]);
  });

  it("rejects a file that is not a backup", async () => {
    const junk = path.join(target.dir, "junk.bin");
    writeFileSync(junk, Buffer.alloc(4096, 65));
    await expect(stageBackup(target.dir, createReadStream(junk))).rejects.toMatchObject({ code: "NOT_A_BACKUP" });
  });

  it("rejects a truncated backup", async () => {
    const raw = readFileSync(backupFile);
    const cut = path.join(target.dir, "cut.ciqbackup");
    writeFileSync(cut, raw.subarray(0, Math.floor(raw.length / 2)));
    await expect(stageBackup(target.dir, createReadStream(cut))).rejects.toMatchObject({ code: "INCOMPLETE" });
    expect(readdirSync(path.join(target.dir, "tmp"))).toEqual([]);
  });

  it("rejects a backup whose bytes changed", async () => {
    const raw = Buffer.from(readFileSync(backupFile));
    // Flip a byte inside the database entry (after the header and keyfile).
    const at = raw.indexOf(Buffer.from("callbackiq.db\0")) + 512 + 2000;
    raw[at] = raw[at]! ^ 0xff;
    const bad = path.join(target.dir, "bad.ciqbackup");
    writeFileSync(bad, raw);
    await expect(stageBackup(target.dir, createReadStream(bad))).rejects.toMatchObject({ code: "DAMAGED" });
  });

  it("rejects entries outside the allow-list", async () => {
    const evil = path.join(target.dir, "evil.ciqbackup");
    const w = await TarWriter.create(evil);
    await w.addBuffer(HEADER_ENTRY, Buffer.from(JSON.stringify({ format: "callbackiq-backup", formatVersion: 1, appVersion: "0.0.1", createdAt: new Date().toISOString() })));
    await w.addBuffer("files/run-me.sh", Buffer.from("echo hi"));
    await w.finish();
    await expect(stageBackup(target.dir, createReadStream(evil))).rejects.toBeInstanceOf(BackupError);
    expect(existsSync(path.join(target.dir, "files"))).toBe(false);
  });

  it("refuses a backup made by a newer app version", async () => {
    a.require().database.sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('future', 9999999999999)").run();
    const created = await createBackup({ sqlite: a.require().database.sqlite, dataDir: source.dir, appVersion: "9.0.0" });
    const staged = await stageFile(target.dir, created.path);
    expect(staged.manifest.appVersion).toBe("9.0.0");
    await expect(b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false })).rejects.toMatchObject({
      code: "NEWER_VERSION",
    });
    expect(await b.status()).toBe("uninitialized");
  });

  it("brings a backup from an older app version up to date on restore", async () => {
    // An "older app": the same migrations minus the newest one.
    const oldMigrations = path.join(source.dir, "old-drizzle");
    await fs.cp(MIGRATIONS, oldMigrations, { recursive: true });
    const journalPath = path.join(oldMigrations, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string; when: number }[] };
    const newest = journal.entries.pop()!;
    writeFileSync(journalPath, JSON.stringify(journal));
    await fs.rm(path.join(oldMigrations, `${newest.tag}.sql`));

    const oldDir = makeTempDir();
    const old = new AppRuntime({ ...loadConfig({ CALLBACKIQ_DATA_DIR: oldDir.dir }), migrationsDir: oldMigrations });
    try {
      await old.setup(PASSPHRASE, FAST_KDF);
      const sqlite = old.require().database.sqlite;
      const created = await createBackup({ sqlite, dataDir: oldDir.dir, appVersion: "0.0.1" });
      const staged = await stageFile(target.dir, created.path);
      expect(compareMigrations(staged.manifest.migrations, MIGRATIONS)).toEqual({ status: "older", pending: 1 });
      await b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false });
      const applied = b.require().database.sqlite.prepare("SELECT created_at FROM __drizzle_migrations").all() as { created_at: number }[];
      expect(applied.map((r) => Number(r.created_at))).toContain(newest.when);
    } finally {
      old.lock();
      oldDir.cleanup();
    }
  });

  it("compares migrations: same, older and newer", () => {
    const all = readdirSync(path.join(MIGRATIONS)).filter((f) => f.endsWith(".sql")).length;
    const journal = JSON.parse(readFileSync(path.join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as { entries: { when: number }[] };
    const whens = journal.entries.map((e) => e.when);
    expect(whens).toHaveLength(all);
    expect(compareMigrations(whens, MIGRATIONS)).toEqual({ status: "same" });
    expect(compareMigrations(whens.slice(0, -2), MIGRATIONS)).toEqual({ status: "older", pending: 2 });
    expect(compareMigrations([...whens, 1], MIGRATIONS)).toEqual({ status: "newer" });
  });
});
