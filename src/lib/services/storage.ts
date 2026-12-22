import { promises as fs } from "node:fs";
import path from "node:path";
import type { AppDatabase } from "@/lib/db/client";
import { attempts, encryptedFiles } from "@/lib/db/schema";
import type { SpeechModelFile } from "@/lib/speech/catalog";
import { audioExtension } from "./practice";

/*
 * How much disk space the app uses and where. Sizes are the files' lengths as
 * they sit on disk (encrypted), so they match what the file manager shows.
 * Only names and sizes are read here, never contents.
 */

export interface FileOnDisk {
  /** Path under the folder that was walked, as its parts. */
  parts: string[];
  bytes: number;
}

/** File system calls in flight at once. */
const BATCH = 32;

/** True when both paths are the same folder. path.relative ignores case on Windows, as the file system does. */
function samePath(a: string, b: string): boolean {
  return path.relative(a, b) === "";
}

/** True when `child` is `parent` or anywhere below it. */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Runs `fn` over `items`, at most BATCH at a time. */
async function inBatches<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += BATCH) out.push(...(await Promise.all(items.slice(i, i + BATCH).map(fn))));
  return out;
}

/**
 * Every file under `root`. Links are not followed, so nothing outside the
 * folder is counted. Files that vanish or can't be read while walking (a
 * finished temporary file, a build in progress) are left out.
 */
export async function walkFiles(root: string, skipDir?: string): Promise<FileOnDisk[]> {
  const out: FileOnDisk[] = [];
  // One folder level at a time: all of a level's folders are read, then its files are measured.
  for (let level: string[][] = [[]]; level.length; ) {
    const next: string[][] = [];
    const files: string[][] = [];
    await inBatches(level, async (parts) => {
      const entries = await fs.readdir(path.join(root, ...parts), { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const child = [...parts, e.name];
        if (e.isFile()) files.push(child);
        else if (e.isDirectory() && !(skipDir && samePath(path.join(root, ...child), skipDir))) next.push(child);
      }
    });
    await inBatches(files, async (parts) => {
      const st = await fs.stat(path.join(root, ...parts)).catch(() => null);
      if (st) out.push({ parts, bytes: st.size });
    });
    level = next;
  }
  return out;
}

export const STORAGE_KINDS = [
  "database",
  "documents",
  "pictures",
  "interviewAudio",
  "practiceAudio",
  "unlinked",
  "settings",
  "models",
  "aside",
  "temporary",
  "other",
] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];

export interface StorageTotal {
  bytes: number;
  files: number;
}

export interface DataUsage {
  total: StorageTotal;
  kinds: Record<StorageKind, StorageTotal>;
}

type StoredKind = Extract<StorageKind, "documents" | "pictures" | "interviewAudio" | "practiceAudio">;

/** What each stored file is, by its id: only the encrypted database knows. */
function storedKinds(db: AppDatabase): Map<string, StoredKind> {
  const practice = new Set(db.select({ id: attempts.audioFileId }).from(attempts).all().map((r) => r.id));
  const rows = db.select({ id: encryptedFiles.id, name: encryptedFiles.originalName, mime: encryptedFiles.mimeType }).from(encryptedFiles).all();
  return new Map(
    rows.map((r): [string, StoredKind] => {
      if (practice.has(r.id)) return [r.id, "practiceAudio"];
      if (audioExtension(r.mime, r.name)) return [r.id, "interviewAudio"];
      return [r.id, r.mime.startsWith("image/") ? "pictures" : "documents"];
    }),
  );
}

function kindOf(parts: readonly string[], stored: ReadonlyMap<string, StoredKind>): StorageKind {
  const top = parts[0] ?? "";
  if (top === "files") return stored.get((parts[1] ?? "").replace(/\.enc$/, "")) ?? "unlinked";
  if (/^callbackiq\.db(-wal|-shm)?$/.test(top)) return "database";
  if (top === "settings" || top === "keyfile.json") return "settings";
  if (top === "models") return "models";
  if (top === "tmp") return "temporary";
  if (top.startsWith("pre-restore-")) return "aside";
  return "other";
}

/** The data folder's size, split by what the files are. */
export async function dataUsage(db: AppDatabase, dataDir: string): Promise<DataUsage> {
  const stored = storedKinds(db);
  const kinds = Object.fromEntries(STORAGE_KINDS.map((k) => [k, { bytes: 0, files: 0 }])) as Record<StorageKind, StorageTotal>;
  const total: StorageTotal = { bytes: 0, files: 0 };
  for (const f of await walkFiles(dataDir)) {
    for (const t of [kinds[kindOf(f.parts, stored)], total]) {
      t.bytes += f.bytes;
      t.files += 1;
    }
  }
  return { total, kinds };
}

export interface ProgramUsage {
  packages: number;
  buildCache: number;
  rest: number;
  total: number;
}

/** The app's own folder without the data folder: installed packages, the build cache, and the code. */
export async function programUsage(appDir: string, dataDir: string): Promise<ProgramUsage> {
  const usage: ProgramUsage = { packages: 0, buildCache: 0, rest: 0, total: 0 };
  for (const f of await walkFiles(appDir, dataDir)) {
    const top = f.parts[0];
    usage[top === "node_modules" ? "packages" : top === ".next" ? "buildCache" : "rest"] += f.bytes;
    usage.total += f.bytes;
  }
  return usage;
}

const PROGRAM_CACHE_MS = 10 * 60_000;
let programCache: { key: string; at: number; usage: Promise<ProgramUsage> } | null = null;

/** programUsage, measured at most every ten minutes: it reads tens of thousands of file sizes. */
export function recentProgramUsage(appDir: string, dataDir: string, now = Date.now()): Promise<ProgramUsage> {
  const key = `${appDir}\n${dataDir}`;
  if (!programCache || programCache.key !== key || now - programCache.at > PROGRAM_CACHE_MS) {
    programCache = { key, at: now, usage: programUsage(appDir, dataDir) };
  }
  return programCache.usage;
}

/** Speech models the app can use that sit outside the data folder, such as Handy's. */
export function modelsElsewhere(models: readonly SpeechModelFile[], dataDir: string): SpeechModelFile[] {
  return models.filter((m) => !isInside(dataDir, m.path));
}

/** Free space on the drive holding `dir`, or null when the system doesn't say. */
export async function freeSpace(dir: string): Promise<number | null> {
  try {
    const s = await fs.statfs(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}
