import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { SAMPLE_RATE } from "./loudness";

/*
 * Telling voices apart in a recording, on this computer. sherpa-onnx (a native
 * package) runs two small open models: pyannote's segmentation model finds
 * where someone is speaking, and a 3D-Speaker voice model turns each stretch
 * into a voice print, which are then grouped into two voices. Unlike loudness,
 * this works on a recording where both sides are at the same level, and it can
 * catch a quiet reply in the middle of the other person's turn.
 *
 * The models (about 45 MB) are downloaded once from sherpa-onnx's GitHub
 * releases into <dataDir>/models/voices, only when the user asks, and are
 * checked against known SHA-256 hashes before use. The recording itself never
 * leaves the computer.
 */

const run = promisify(execFile);

export interface VoiceModelFile {
  /** File name in the voices folder. */
  file: string;
  /** Where it is downloaded from. */
  url: string;
  /** For a .tar.bz2 download: the model's path inside the archive. */
  inArchive?: string;
  /** SHA-256 of the model file itself (not of the archive). */
  sha256: string;
  /** Approximate size, for the download button. */
  megabytes: number;
  /** Shown in Settings. */
  label: string;
  license: string;
}

export const VOICE_MODELS: readonly VoiceModelFile[] = [
  {
    file: "segmentation.onnx",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
    inArchive: "sherpa-onnx-pyannote-segmentation-3-0/model.onnx",
    sha256: "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079",
    megabytes: 6,
    label: "pyannote segmentation 3.0 (where someone is speaking)",
    license: "MIT",
  },
  {
    file: "embedding.onnx",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx",
    sha256: "f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498",
    megabytes: 40,
    label: "3D-Speaker ERes2Net (voice prints)",
    license: "Apache-2.0",
  },
];

export const VOICE_MODELS_MB = VOICE_MODELS.reduce((n, m) => n + m.megabytes, 0);

/** A stretch of the recording and which of the voices is speaking. */
export interface VoiceSegment {
  startMs: number;
  endMs: number;
  /** 0 or 1. */
  voice: number;
}

export function voiceModelsDir(dataDir: string): string {
  return path.join(dataDir, "models", "voices");
}

export interface VoiceModelStatus {
  /** Both model files are present. */
  installed: boolean;
  /** The native package loads on this computer. */
  engine: boolean;
  /** Why the engine doesn't load, when it doesn't. */
  engineError: string | null;
}

async function exists(file: string): Promise<boolean> {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/** Whether the voice models are downloaded and the engine loads. */
export async function voiceModelStatus(dataDir: string): Promise<VoiceModelStatus> {
  const dir = voiceModelsDir(dataDir);
  const present = await Promise.all(VOICE_MODELS.map((m) => exists(path.join(dir, m.file))));
  let engineError: string | null = null;
  try {
    appRequire()(enginePackagePath());
  } catch (err) {
    engineError = err instanceof Error ? err.message.split("\n")[0] ?? "Could not load" : "Could not load";
  }
  return { installed: present.every(Boolean), engine: engineError === null, engineError };
}

/** A require that resolves from the app's own folder, so the bundler leaves the native package alone. */
function appRequire(): NodeJS.Require {
  return createRequire(path.join(process.cwd(), "package.json"));
}

function enginePackagePath(): string {
  return appRequire().resolve("sherpa-onnx-node");
}

async function sha256Of(file: string): Promise<string> {
  return createHash("sha256").update(await fs.readFile(file)).digest("hex");
}

export class VoiceModelError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "VoiceModelError";
  }
}

/**
 * Downloads the voice models into <dataDir>/models/voices, unpacking the
 * segmentation model's archive with the system's tar (built into Windows 10
 * and later, macOS and Linux). A file whose hash doesn't match is deleted
 * and the download fails. Files already there with the right hash are kept.
 */
export async function downloadVoiceModels(dataDir: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const dir = voiceModelsDir(dataDir);
  await fs.mkdir(dir, { recursive: true });
  const work = await fs.mkdtemp(path.join(dir, ".download-"));
  try {
    for (const model of VOICE_MODELS) {
      const target = path.join(dir, model.file);
      if ((await exists(target)) && (await sha256Of(target)) === model.sha256) continue;
      const res = await fetchImpl(model.url, { redirect: "follow" });
      if (!res.ok) throw new VoiceModelError(`Downloading ${model.file} failed (HTTP ${res.status}).`);
      const download = path.join(work, path.basename(new URL(model.url).pathname));
      await fs.writeFile(download, Buffer.from(await res.arrayBuffer()));
      let file = download;
      if (model.inArchive) {
        try {
          await run("tar", ["-xf", download, "-C", work, model.inArchive]);
        } catch (cause) {
          throw new VoiceModelError(`Unpacking ${model.file} failed. Is tar installed?`, { cause });
        }
        file = path.join(work, ...model.inArchive.split("/"));
      }
      if ((await sha256Of(file)) !== model.sha256)
        throw new VoiceModelError(`${model.file} didn't match its expected checksum, so it was not kept.`);
      await fs.rename(file, target);
    }
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

/** Deletes the downloaded voice models. */
export async function removeVoiceModels(dataDir: string): Promise<void> {
  await fs.rm(voiceModelsDir(dataDir), { recursive: true, force: true });
}

/** Threads for the models: most of the cores, so the rest of the computer stays responsive. */
export function voiceThreads(): number {
  return Math.max(1, Math.min(8, os.availableParallelism() - 1));
}

/*
 * The models run in a worker thread: they take minutes on an hour of audio,
 * and on the main thread every page would wait for them. The worker is plain
 * CommonJS so the bundler leaves it alone; it loads the native package from
 * the app's own node_modules.
 */
const WORKER_CODE = `
const { parentPort, workerData } = require("node:worker_threads");
const sherpa = require(workerData.packagePath);
const { dir, threads, samples, minOn, minOff, sampleRate } = workerData;
const sd = new sherpa.OfflineSpeakerDiarization({
  segmentation: { pyannote: { model: dir + "/segmentation.onnx" }, numThreads: threads },
  embedding: { model: dir + "/embedding.onnx", numThreads: threads },
  clustering: { numClusters: 2 },
  minDurationOn: minOn,
  minDurationOff: minOff,
});
if (sd.sampleRate !== sampleRate) throw new Error("The voice models expect " + sd.sampleRate + " Hz audio");
const segments = sd.process(new Float32Array(samples));
parentPort.postMessage(segments.map((s) => ({ start: s.start, end: s.end, speaker: s.speaker })));
`;

/** Shorter speech than this, in seconds, is not a turn of its own. */
const MIN_DURATION_ON = 0.2;
/** A gap shorter than this, in seconds, doesn't end a turn. */
const MIN_DURATION_OFF = 0.3;

/**
 * Splits 16 kHz mono samples into two voices and returns who spoke when,
 * sorted by start. Throws a VoiceModelError when the models or the engine
 * are missing.
 */
export async function separateVoices(dataDir: string, pcm: Float32Array, threads = voiceThreads()): Promise<VoiceSegment[]> {
  const dir = voiceModelsDir(dataDir);
  const status = await voiceModelStatus(dataDir);
  if (!status.installed) throw new VoiceModelError("Download the voice models first (Settings, Speech).");
  if (!status.engine) throw new VoiceModelError(`The voice engine (sherpa-onnx) doesn't load on this computer: ${status.engineError}`);
  const packagePath = enginePackagePath();
  const samples = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
  const raw = await new Promise<{ start: number; end: number; speaker: number }[]>((resolve, reject) => {
    const worker = new Worker(WORKER_CODE, {
      eval: true,
      workerData: { packagePath, dir: dir.split(path.sep).join("/"), threads, samples, minOn: MIN_DURATION_ON, minOff: MIN_DURATION_OFF, sampleRate: SAMPLE_RATE },
      transferList: [samples as ArrayBuffer],
    });
    worker.once("message", (msg) => {
      resolve(msg);
      void worker.terminate();
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) reject(new VoiceModelError(`The voice engine stopped (code ${code}).`));
    });
  });
  return raw
    .map((s) => ({ startMs: Math.round(s.start * 1000), endMs: Math.round(s.end * 1000), voice: s.speaker === 0 ? 0 : 1 }))
    .sort((a, b) => a.startMs - b.startMs);
}
