import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/*
 * Finds speech-to-text model files already on this computer, so the user can
 * pick one without a second download. Sources, in order:
 *   1. CallbackIQ's own folder, <dataDir>/models
 *   2. Extra folders from SPEECH_MODEL_DIRS
 *   3. Handy's models folder (Whisper .bin files and older .gguf downloads)
 *   4. The shared Hugging Face cache, where newer Handy versions download
 *      handy-computer/*-gguf repos
 * Only file names and sizes are read here. Whether a file really is a speech
 * model is checked when it is selected (see transcribe-cpp.ts).
 */

export const SPEECH_FAMILIES = ["whisper", "parakeet", "qwen3-asr", "other"] as const;
export type SpeechFamily = (typeof SPEECH_FAMILIES)[number];

export type ModelSource = "callbackiq" | "custom" | "handy" | "hf-cache";

export interface SpeechModelFile {
  /** Absolute path. Also the value stored as the user's choice. */
  path: string;
  fileName: string;
  family: SpeechFamily;
  /** Human label, e.g. "Whisper small (Q8_0)". */
  label: string;
  sizeBytes: number;
  source: ModelSource;
}

export const FAMILY_LABELS: Record<SpeechFamily, string> = {
  whisper: "Whisper",
  parakeet: "Parakeet",
  "qwen3-asr": "Qwen3-ASR",
  other: "Other",
};

export const SOURCE_LABELS: Record<ModelSource, string> = {
  callbackiq: "CallbackIQ models folder",
  custom: "SPEECH_MODEL_DIRS",
  handy: "Handy",
  "hf-cache": "Hugging Face cache (Handy downloads)",
};

/** GGUF files in the shared cache that are not transcription models. */
const NOT_ASR = /(silero|[-_]vad|sortformer|diar|lang-?id|ecapa|smart-turn|(^|[-_])sava([-_.]|$))/i;
const MIN_MODEL_BYTES = 1024 * 1024;

export function classifyModel(fileName: string): SpeechFamily | null {
  const name = fileName.toLowerCase();
  if (!name.endsWith(".bin") && !name.endsWith(".gguf")) return null;
  if (NOT_ASR.test(name)) return null;
  if (name.includes("qwen3-asr") || name.includes("qwen3_asr")) return "qwen3-asr";
  if (name.includes("parakeet") || name.includes("nemotron")) return "parakeet";
  if (name.includes("whisper") || /^ggml-(tiny|base|small|medium|large)/.test(name) || name.includes("breeze-asr")) return "whisper";
  // whisper.cpp's legacy format is the only .bin format the engine reads.
  if (name.endsWith(".bin")) return null;
  return "other";
}

/** "ggml-large-v3-turbo.bin" -> "large-v3-turbo"; "parakeet-unified-en-0.6b-Q8_0.gguf" -> "unified-en-0.6b (Q8_0)". */
export function modelLabel(fileName: string, family: SpeechFamily): string {
  let base = fileName.replace(/\.(bin|gguf)$/i, "");
  let quant = "";
  const q = /[-_.]((?:[QF]\d+(?:_[0-9A-Z]+)*)|BF16|F16|F32|q\d+_\d)$/i.exec(base);
  if (q?.[1]) {
    quant = q[1].toUpperCase();
    base = base.slice(0, q.index);
  }
  const stripped = base
    .replace(/^ggml-/i, "")
    .replace(/^whisper-/i, "")
    .replace(/^parakeet-/i, "")
    .replace(/^qwen3-asr-/i, "");
  const family_ = family === "other" ? "" : `${FAMILY_LABELS[family]} `;
  return `${family_}${stripped || base}${quant ? ` (${quant})` : ""}`.trim();
}

export interface DiscoveryOptions {
  dataDir: string;
  extraDirs?: readonly string[];
  /** Overrides for tests. Defaults come from the OS and environment. */
  handyDirs?: readonly string[];
  hfCacheDirs?: readonly string[];
}

/** Where Handy keeps its models on each OS (see Handy's README, "Manual Model Installation"). */
export function defaultHandyModelDirs(
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = os.homedir(),
): string[] {
  if (platform === "win32") {
    const appData = env.APPDATA ?? path.join(home, "AppData", "Roaming");
    return [path.win32.join(appData, "com.pais.handy", "models")];
  }
  if (platform === "darwin") return [path.join(home, "Library", "Application Support", "com.pais.handy", "models")];
  const config = env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return [path.join(config, "com.pais.handy", "models")];
}

/** The Hugging Face hub cache folders that may exist. */
export function defaultHfCacheDirs(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = os.homedir(),
): string[] {
  const dirs = new Set<string>();
  if (env.HF_HUB_CACHE) dirs.add(path.resolve(env.HF_HUB_CACHE));
  if (env.HF_HOME) dirs.add(path.resolve(env.HF_HOME, "hub"));
  dirs.add(path.join(home, ".cache", "huggingface", "hub"));
  return [...dirs];
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

async function fileSize(file: string): Promise<number | null> {
  try {
    const stat = await fs.stat(file); // follows the cache's snapshot symlinks
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

async function scanFlat(dir: string, source: ModelSource, out: SpeechModelFile[]): Promise<void> {
  for (const fileName of await listDir(dir)) {
    const family = classifyModel(fileName);
    if (!family) continue;
    const file = path.join(dir, fileName);
    const sizeBytes = await fileSize(file);
    if (sizeBytes === null || sizeBytes < MIN_MODEL_BYTES) continue;
    out.push({ path: file, fileName, family, label: modelLabel(fileName, family), sizeBytes, source });
  }
}

/** handy-computer repos in a hub cache: models--handy-computer--<name>-gguf/snapshots/<rev>/<file>.gguf */
async function scanHfCache(hubDir: string, out: SpeechModelFile[]): Promise<void> {
  for (const repo of await listDir(hubDir)) {
    if (!/^models--handy-computer--/i.test(repo)) continue;
    const snapshots = path.join(hubDir, repo, "snapshots");
    for (const rev of await listDir(snapshots)) {
      await scanFlat(path.join(snapshots, rev), "hf-cache", out);
    }
  }
}

/** Every usable model file found, de-duplicated by file name and size (the same download in two places). */
export async function discoverSpeechModels(opts: DiscoveryOptions): Promise<SpeechModelFile[]> {
  const found: SpeechModelFile[] = [];
  await scanFlat(path.join(opts.dataDir, "models"), "callbackiq", found);
  for (const dir of opts.extraDirs ?? []) await scanFlat(dir, "custom", found);
  for (const dir of opts.handyDirs ?? defaultHandyModelDirs()) await scanFlat(dir, "handy", found);
  for (const dir of opts.hfCacheDirs ?? defaultHfCacheDirs()) await scanHfCache(dir, found);

  const seen = new Set<string>();
  const unique = found.filter((m) => {
    const key = `${m.fileName.toLowerCase()}:${m.sizeBytes}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const order = (f: SpeechFamily) => SPEECH_FAMILIES.indexOf(f);
  return unique.sort((a, b) => order(a.family) - order(b.family) || a.sizeBytes - b.sizeBytes || a.fileName.localeCompare(b.fileName));
}

/**
 * What "Automatic" uses, from any model on this computer, in this order:
 *   1. Parakeet: word timings, so pace, fillers and pauses are all measured.
 *   2. Whisper "small", then any Whisper: segment timings.
 *   3. Qwen3-ASR: no timings, so pauses are not measured.
 *   4. Any other speech model the engine can run.
 * Within a family the smallest file wins (faster on a CPU). Null only when
 * nothing usable was found.
 */
export function pickDefaultModel(models: readonly SpeechModelFile[]): SpeechModelFile | null {
  const smallest = (list: readonly SpeechModelFile[]) => [...list].sort((a, b) => a.sizeBytes - b.sizeBytes)[0];
  const of = (family: SpeechFamily) => models.filter((m) => m.family === family);
  const whisper = of("whisper");
  const whisperSmall = whisper.filter((m) => /(^|[-_.])small([-_.]|$)/i.test(m.fileName));
  return smallest(of("parakeet")) ?? smallest(whisperSmall) ?? smallest(whisper) ?? smallest(of("qwen3-asr")) ?? smallest(of("other")) ?? null;
}

/** One line on what Automatic prefers, for the settings page and README. */
export const AUTOMATIC_ORDER_TEXT = "Parakeet first (it measures pauses), then Whisper, then Qwen3-ASR";
