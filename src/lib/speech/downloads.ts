import { createHash } from "node:crypto";
import { createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { SpeechFamily, SpeechModelFile } from "./catalog";

/*
 * Downloading a speech-to-text model from Settings, Speech, for anyone without
 * Handy. The list is a short, curated slice of Handy's own model catalog
 * (src-tauri/src/catalog/catalog.json in cjpais/Handy): the same GGUF files,
 * pinned to a Hugging Face revision and checked against the SHA-256 Handy
 * publishes, so a file is only kept when it is exactly the one listed here.
 * Hugging Face is tried first, then Handy's mirror, which serves the same
 * files under the same path; the hash makes either source equally safe.
 *
 * Files land in <dataDir>/models, which model discovery already reads and
 * backups leave out. Only the file is requested: no account, no token and
 * nothing about the user goes with it.
 */

export interface SpeechDownload {
  /** Stable id used in forms and run keys. */
  id: string;
  label: string;
  family: Exclude<SpeechFamily, "other">;
  /** Hugging Face repository, such as "handy-computer/whisper-small-gguf". */
  repo: string;
  /** The pinned commit, so the file can't change under the hash. */
  revision: string;
  fileName: string;
  bytes: number;
  sha256: string;
  license: string;
  /** One line on when to pick it. */
  note: string;
  recommended?: boolean;
}

export const SPEECH_DOWNLOADS: readonly SpeechDownload[] = [
  {
    id: "parakeet-unified-en",
    label: "Parakeet Unified English 0.6B",
    family: "parakeet",
    repo: "handy-computer/parakeet-unified-en-0.6b-gguf",
    revision: "7e948f21b7bdbac698d3318db9d350f1096f3b6c",
    fileName: "parakeet-unified-en-0.6b-Q8_0.gguf",
    bytes: 731_357_568,
    sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
    license: "NVIDIA Open Model",
    note: "English. Fast on a CPU, with word timings, so pace, fillers and pauses are all measured. The best pick for interview practice.",
    recommended: true,
  },
  {
    id: "parakeet-tdt-v3",
    label: "Parakeet TDT 0.6B v3",
    family: "parakeet",
    repo: "handy-computer/parakeet-tdt-0.6b-v3-gguf",
    revision: "85ac09ea12fc4b1112fa76810059364bc6adc9de",
    fileName: "parakeet-tdt-0.6b-v3-Q8_0.gguf",
    bytes: 739_508_576,
    sha256: "5859f77944efcd8eafa23a6350731960b2b55b2203df51f319665c807d802cc7",
    license: "CC-BY-4.0",
    note: "25 European languages, with word timings. Pick it if you interview in a language other than English.",
  },
  {
    id: "whisper-small",
    label: "Whisper Small",
    family: "whisper",
    repo: "handy-computer/whisper-small-gguf",
    revision: "c0214bd34be9296695486f838e0142f900803159",
    fileName: "whisper-small-Q8_0.gguf",
    bytes: 269_751_136,
    sha256: "9b9c8811bbcc82a7766f0fb0925614bdacb0923b2cc630daeac17108b655b860",
    license: "Apache-2.0",
    note: "The smallest download, 99 languages. Pauses are only measured between sentences.",
  },
  {
    id: "whisper-large-v3-turbo",
    label: "Whisper Large v3 Turbo",
    family: "whisper",
    repo: "handy-computer/whisper-large-v3-turbo-gguf",
    revision: "18ada752005f5fddef499256f9a458d0b37a203a",
    fileName: "whisper-large-v3-turbo-Q8_0.gguf",
    bytes: 886_381_728,
    sha256: "257aa7ec9121c22c167d5e2c49e3e76b4ba0e6e27ebc13074eba0a80f8190220",
    license: "MIT",
    note: "Accurate in many languages, but slow without a graphics card. Better for whole recorded interviews than for practice answers.",
  },
  {
    id: "qwen3-asr",
    label: "Qwen3-ASR 0.6B",
    family: "qwen3-asr",
    repo: "handy-computer/Qwen3-ASR-0.6B-gguf",
    revision: "e4e16599b900eb0cb36e524514756bb92eb092b7",
    fileName: "Qwen3-ASR-0.6B-Q8_0.gguf",
    bytes: 850_423_456,
    sha256: "f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8",
    license: "Apache-2.0",
    note: "30 languages, strongest on Chinese and other Asian languages. Gives no timings, so pauses are not measured.",
  },
];

export const HF_HOST = "https://huggingface.co";
export const HANDY_MIRROR = "https://blob.handy.computer";

/** Free space to leave on the disk beyond the file itself. */
const SPARE_BYTES = 200 * 1024 * 1024;

export class SpeechDownloadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SpeechDownloadError";
  }
}

export function findSpeechDownload(id: string): SpeechDownload | undefined {
  return SPEECH_DOWNLOADS.find((d) => d.id === id);
}

/** Where to fetch the file, in order: Hugging Face at the pinned revision, then Handy's mirror of the same path. */
export function downloadUrls(d: SpeechDownload): string[] {
  const tail = `${d.repo}/${d.revision}/${d.fileName}`;
  return [`${HF_HOST}/${d.repo}/resolve/${d.revision}/${d.fileName}`, `${HANDY_MIRROR}/${tail}`];
}

export function speechModelsDir(dataDir: string): string {
  return path.join(dataDir, "models");
}

/** A download in progress, as Settings, Speech shows it. */
export interface DownloadProgress {
  id: string;
  received: number;
  total: number;
}

interface ActiveDownload extends DownloadProgress {
  controller: AbortController;
}

/*
 * Progress lives in memory, on globalThis so the API route the page polls and
 * the server action that started the download see the same map whichever
 * bundle loaded this module. A restart loses it, which is right: the download
 * stopped with the process.
 */
const ACTIVE_KEY = Symbol.for("callbackiq.speechDownloads");
function activeDownloads(): Map<string, ActiveDownload> {
  const g = globalThis as unknown as Record<symbol, Map<string, ActiveDownload> | undefined>;
  g[ACTIVE_KEY] ??= new Map();
  return g[ACTIVE_KEY];
}

export function speechDownloadProgress(): DownloadProgress[] {
  return [...activeDownloads().values()].map(({ id, received, total }) => ({ id, received, total }));
}

export function isSpeechDownloadRunning(id: string): boolean {
  return activeDownloads().has(id);
}

/** Stops a running download. Its partial file is deleted. Returns false when nothing was running. */
export function cancelSpeechDownload(id: string): boolean {
  const active = activeDownloads().get(id);
  if (!active) return false;
  active.controller.abort();
  return true;
}

/** How each listed model stands on this computer: in the CallbackIQ folder, found elsewhere (Handy), or not here. */
export type DownloadState = { kind: "downloaded"; path: string } | { kind: "elsewhere"; source: SpeechModelFile["source"] } | { kind: "missing" };

export function downloadStates(dataDir: string, found: readonly SpeechModelFile[]): Map<string, DownloadState> {
  const ours = speechModelsDir(dataDir);
  const states = new Map<string, DownloadState>();
  for (const d of SPEECH_DOWNLOADS) {
    const match = found.filter((m) => m.fileName.toLowerCase() === d.fileName.toLowerCase());
    const local = match.find((m) => m.source === "callbackiq" && path.dirname(m.path) === ours);
    if (local) states.set(d.id, { kind: "downloaded", path: local.path });
    else if (match[0]) states.set(d.id, { kind: "elsewhere", source: match[0].source });
    else states.set(d.id, { kind: "missing" });
  }
  return states;
}

export interface DownloadOptions {
  fetchImpl?: typeof fetch;
  /** Overrides the free-space check in tests. */
  freeBytes?: (dir: string) => Promise<number | null>;
}

async function freeBytesOf(dir: string): Promise<number | null> {
  try {
    const s = await fs.statfs(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline((await fs.open(file)).createReadStream(), hash);
  return hash.digest("hex");
}

/**
 * Downloads one listed model into <dataDir>/models, streaming to a partial
 * file while hashing, and keeps it only when its size and SHA-256 match. A
 * failed or mismatched source is followed by the next one; a cancel stops at
 * once. Returns the model's path. A copy already there with the right hash is
 * kept and nothing is downloaded.
 */
export async function downloadSpeechModel(dataDir: string, id: string, opts: DownloadOptions = {}): Promise<string> {
  const d = findSpeechDownload(id);
  if (!d) throw new SpeechDownloadError("That model isn't in the download list.");
  return downloadSpeechFile(dataDir, d, opts);
}

/** The download itself, for any entry shaped like the list's (tests pass a small one). */
export async function downloadSpeechFile(dataDir: string, d: SpeechDownload, opts: DownloadOptions = {}): Promise<string> {
  const active = activeDownloads();
  if (active.has(d.id)) throw new SpeechDownloadError(`${d.label} is already downloading.`);
  // Registered before the first await, so the page shows it as running as soon as the action redirects.
  const controller = new AbortController();
  const progress: ActiveDownload = { id: d.id, received: 0, total: d.bytes, controller };
  active.set(d.id, progress);
  try {
    return await fetchVerified(dataDir, d, progress, opts);
  } finally {
    active.delete(d.id);
  }
}

async function fetchVerified(dataDir: string, d: SpeechDownload, progress: ActiveDownload, opts: DownloadOptions): Promise<string> {
  const { controller } = progress;
  const dir = speechModelsDir(dataDir);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, d.fileName);
  try {
    const stat = await fs.stat(target);
    if (stat.size === d.bytes && (await sha256OfFile(target)) === d.sha256) return target;
  } catch {
    // Not there yet.
  }

  const free = await (opts.freeBytes ?? freeBytesOf)(dir);
  if (free !== null && free < d.bytes + SPARE_BYTES) {
    throw new SpeechDownloadError(
      `${d.label} needs about ${Math.ceil((d.bytes + SPARE_BYTES) / 1024 ** 3)} GB free on this disk; only ${(free / 1024 ** 3).toFixed(1)} GB is.`,
    );
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const part = path.join(dir, `.download-${d.id}.part`);
  const problems: string[] = [];
  for (const url of downloadUrls(d)) {
    if (controller.signal.aborted) break;
    const host = new URL(url).host;
    progress.received = 0;
    try {
      const res = await fetchImpl(url, { redirect: "follow", signal: controller.signal });
      if (!res.ok || !res.body) {
        problems.push(`${host} answered HTTP ${res.status}`);
        continue;
      }
      const hash = createHash("sha256");
      let received = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _enc, done) {
          received += chunk.length;
          if (received > d.bytes) return done(new SpeechDownloadError(`${host} sent more than the expected ${d.bytes} bytes`));
          progress.received = received;
          hash.update(chunk);
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), counter, createWriteStream(part), {
        signal: controller.signal,
      });
      if (received !== d.bytes) {
        problems.push(`${host} sent ${received} of ${d.bytes} bytes`);
        continue;
      }
      if (hash.digest("hex") !== d.sha256) {
        problems.push(`the file from ${host} didn't match its checksum`);
        continue;
      }
      await fs.rename(part, target);
      return target;
    } catch (err) {
      if (controller.signal.aborted) break;
      problems.push(err instanceof SpeechDownloadError ? err.message : `${host} could not be reached`);
    } finally {
      await fs.rm(part, { force: true });
    }
  }
  if (controller.signal.aborted) throw new SpeechDownloadError(`Download of ${d.label} cancelled. Nothing was kept.`);
  throw new SpeechDownloadError(`${d.label} could not be downloaded: ${problems.join("; ")}. Nothing was kept.`);
}

/** Deletes a model this page downloaded. Files Handy or anything else put elsewhere are never touched. */
export async function removeSpeechModel(dataDir: string, id: string): Promise<void> {
  const d = findSpeechDownload(id);
  if (!d) throw new SpeechDownloadError("That model isn't in the download list.");
  await fs.rm(path.join(speechModelsDir(dataDir), d.fileName), { force: true });
}
