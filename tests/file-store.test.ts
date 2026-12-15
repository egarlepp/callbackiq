import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VaultError } from "@/lib/vault/errors";
import { EncryptedFileStore } from "@/lib/vault/file-store";
import { sweepTemp, tempDir, withPlaintextFile } from "@/lib/vault/temp";
import { makeTempDir } from "./helpers";

describe("encrypted file store", () => {
  let dir: string;
  let cleanup: () => void;
  let store: EncryptedFileStore;
  const key = randomBytes(32);

  beforeEach(() => {
    ({ dir, cleanup } = makeTempDir());
    store = new EncryptedFileStore(dir, key);
  });
  afterEach(() => cleanup());

  it.each([
    ["empty", 0],
    ["small", 100],
    ["exactly one chunk", 64 * 1024],
    ["several chunks", 64 * 1024 * 3 + 17],
  ])("round-trips %s files", async (_label, size) => {
    const data = randomBytes(size);
    const stored = await store.put(data);
    expect(stored.sizeBytes).toBe(size);
    expect((await store.read(stored.id)).equals(data)).toBe(true);
  });

  it("encrypts files from disk and leaves no plaintext in the store", async () => {
    const marker = "CONFIDENTIAL-TRANSCRIPT-MARKER ".repeat(5000);
    const src = path.join(dir, "input.md");
    writeFileSync(src, marker);
    const stored = await store.put({ path: src });
    const onDisk = readFileSync(store.pathFor(stored.id));
    expect(onDisk.includes(Buffer.from("CONFIDENTIAL-TRANSCRIPT-MARKER"))).toBe(false);
    expect((await store.read(stored.id)).toString()).toBe(marker);
  });

  it("fails with the wrong key", async () => {
    const stored = await store.put(Buffer.from("hello"));
    const other = new EncryptedFileStore(dir, randomBytes(32));
    await expect(other.read(stored.id)).rejects.toBeInstanceOf(VaultError);
  });

  it("detects a flipped bit", async () => {
    const stored = await store.put(randomBytes(1000));
    const file = store.pathFor(stored.id);
    const bytes = readFileSync(file);
    bytes[100] = (bytes[100] ?? 0) ^ 1;
    writeFileSync(file, bytes);
    await expect(store.read(stored.id)).rejects.toBeInstanceOf(VaultError);
  });

  it("detects truncation at a chunk boundary", async () => {
    const stored = await store.put(randomBytes(64 * 1024 * 2 + 10));
    const file = store.pathFor(stored.id);
    const bytes = readFileSync(file);
    // header (17) + one full sealed chunk (64 KiB + 16-byte tag): drop everything after it
    writeFileSync(file, bytes.subarray(0, 17 + 64 * 1024 + 16));
    await expect(store.read(stored.id)).rejects.toBeInstanceOf(VaultError);
  });

  it("rejects ids that could escape the store folder", () => {
    expect(() => store.pathFor("../keyfile")).toThrow(VaultError);
  });
});

describe("temporary plaintext", () => {
  let dir: string;
  let cleanup: () => void;
  const key = randomBytes(32);
  beforeEach(() => ({ dir, cleanup } = makeTempDir()));
  afterEach(() => cleanup());

  it("deletes the plaintext copy after the callback, even when it throws", async () => {
    const store = new EncryptedFileStore(dir, key);
    const stored = await store.put(Buffer.from("audio bytes"));
    let seenPath = "";
    await expect(
      withPlaintextFile(store, dir, stored.id, ".wav", async (p) => {
        seenPath = p;
        expect(readFileSync(p, "utf8")).toBe("audio bytes");
        throw new Error("transcriber crashed");
      }),
    ).rejects.toThrow("transcriber crashed");
    expect(seenPath).not.toBe("");
    expect(existsSync(seenPath)).toBe(false);
  });

  it("sweeps leftovers from a crash", async () => {
    const store = new EncryptedFileStore(dir, key);
    const stored = await store.put(Buffer.from("x"));
    await withPlaintextFile(store, dir, stored.id, ".wav", async () => undefined);
    writeFileSync(path.join(tempDir(dir), "leftover.wav"), "plaintext");
    expect(await sweepTemp(dir)).toBe(1);
    expect(readdirSync(tempDir(dir))).toHaveLength(0);
  });
});
