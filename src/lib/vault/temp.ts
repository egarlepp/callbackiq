import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { EncryptedFileStore } from "./file-store";

/*
 * Some tools (whisper.cpp, ffmpeg) can only read plaintext files. Plaintext
 * copies live only in <dataDir>/tmp (owner-only), only for the duration of one
 * callback, and the folder is emptied at every unlock in case of a crash.
 */

export function tempDir(dataDir: string): string {
  return path.join(dataDir, "tmp");
}

async function ensureTempDir(dataDir: string): Promise<string> {
  const dir = tempDir(dataDir);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  return dir;
}

/** Deletes every leftover plaintext file. Returns how many were removed. */
export async function sweepTemp(dataDir: string): Promise<number> {
  const dir = tempDir(dataDir);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
  await Promise.all(entries.map((name) => fs.rm(path.join(dir, name), { recursive: true, force: true })));
  return entries.length;
}

/**
 * Decrypts a stored file to a private temp path, runs `fn` on it, and deletes
 * the plaintext afterwards, including when `fn` throws.
 */
export async function withPlaintextFile<T>(
  store: EncryptedFileStore,
  dataDir: string,
  fileId: string,
  extension: string,
  fn: (plaintextPath: string) => Promise<T>,
): Promise<T> {
  if (!/^\.[a-z0-9]{1,8}$/i.test(extension)) throw new RangeError("extension must look like .wav");
  const dir = await ensureTempDir(dataDir);
  const plaintextPath = path.join(dir, `${randomUUID()}${extension}`);
  try {
    await store.decryptTo(fileId, plaintextPath);
    return await fn(plaintextPath);
  } finally {
    await fs.rm(plaintextPath, { force: true });
  }
}

/**
 * Runs `fn` with a fresh private folder under <dataDir>/tmp for a tool's
 * intermediate files (ffmpeg's WAV, whisper's JSON), and deletes the folder
 * and everything in it afterwards, including when `fn` throws.
 */
export async function withTempDir<T>(dataDir: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const parent = await ensureTempDir(dataDir);
  const dir = await fs.mkdtemp(path.join(parent, "work-"));
  await fs.chmod(dir, 0o700);
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
