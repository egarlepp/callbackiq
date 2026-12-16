import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { TranscribeModel, TranscribeOptions, TimestampKind, Transcript } from "transcribe-cpp";
import { FILLER_PRIMING_PROMPT, type TimedWord } from "./whisper";
import type { SpeechFamily } from "./catalog";

/*
 * Runs Whisper, Parakeet, Qwen3-ASR and the other families transcribe.cpp
 * supports, in-process through its Node binding (prebuilt for macOS, Windows
 * and Linux; no compiler needed). It is the same engine Handy uses, so Handy's
 * downloaded model files load unchanged, including legacy whisper.cpp .bin.
 *
 * Timing detail differs by family, and delivery analytics depend on it:
 *   - Parakeet: word timings. Pace, fillers and pauses all work.
 *   - Whisper: segment timings only. Pauses are counted between segments,
 *     so a pause inside a sentence can be missed.
 *   - Qwen3-ASR: no timings. Pace and fillers work; pauses are not measured.
 */

const run = promisify(execFile);

export type TimingDetail = "word" | "segment" | "none";

export interface ModelInfo {
  arch: string;
  variant: string;
  isAsr: boolean;
  maxTimestampKind: TimestampKind;
  timing: TimingDetail;
}

type Binding = typeof import("transcribe-cpp");
let bindingPromise: Promise<Binding> | null = null;

/** Loads the native binding once, with the library's own logging switched off (it can include file paths). */
async function binding(): Promise<Binding> {
  bindingPromise ??= import("transcribe-cpp").then((b) => {
    b.setLogHandler(() => undefined);
    return b;
  });
  return bindingPromise;
}

export function timingDetail(kind: TimestampKind): TimingDetail {
  if (kind === "word" || kind === "token") return "word";
  if (kind === "segment") return "segment";
  return "none";
}

/** Reads a model file's header without loading the weights. Throws if the file is not a model transcribe.cpp can run. */
export async function inspectModel(modelPath: string): Promise<ModelInfo> {
  const b = await binding();
  const model = await b.TranscribeModel.load(modelPath, { metadataOnly: true });
  try {
    const maxTimestampKind = model.capabilities.maxTimestampKind;
    return {
      arch: model.arch,
      variant: model.variant,
      isAsr: model.roles.includes("asr"),
      maxTimestampKind,
      timing: timingDetail(maxTimestampKind),
    };
  } finally {
    model.dispose();
  }
}

/**
 * Turns a transcript into timed words at the best detail available.
 * Segment-only output gives every word its segment's start and end, so the
 * gap between two segments still shows up as a pause and gaps inside a
 * segment are zero. Without timings every word gets 0..0.
 */
export function toTimedWords(t: Pick<Transcript, "text" | "words" | "segments">): { words: TimedWord[]; timing: TimingDetail } {
  const usable = (s: string) => s.trim().length > 0 && !/^\s*\[.*\]\s*$/.test(s);
  if (t.words.length > 0) {
    return {
      words: t.words.filter((w) => usable(w.text)).map((w) => ({ word: w.text.trim(), startMs: w.t0Ms, endMs: w.t1Ms })),
      timing: "word",
    };
  }
  const timedSegments = t.segments.filter((s) => s.t1Ms > s.t0Ms);
  if (timedSegments.length > 0) {
    const words: TimedWord[] = [];
    for (const s of timedSegments) {
      for (const w of s.text.split(/\s+/)) {
        if (usable(w)) words.push({ word: w, startMs: s.t0Ms, endMs: s.t1Ms });
      }
    }
    return { words, timing: "segment" };
  }
  return {
    words: t.text
      .split(/\s+/)
      .filter(usable)
      .map((w) => ({ word: w, startMs: 0, endMs: 0 })),
    timing: "none",
  };
}

/* One model stays loaded between answers; loading costs seconds and memory. */
interface Loaded {
  path: string;
  model: Promise<TranscribeModel>;
}
const cacheKey = Symbol.for("callbackiq.transcribe-cpp.model");
const globalCache = globalThis as unknown as Record<symbol, Loaded | undefined>;
let queue: Promise<unknown> = Promise.resolve();

async function loadModel(modelPath: string): Promise<TranscribeModel> {
  const current = globalCache[cacheKey];
  if (current?.path === modelPath) return current.model;
  if (current) {
    globalCache[cacheKey] = undefined;
    current.model.then((m) => m.dispose()).catch(() => undefined);
  }
  const b = await binding();
  const model = b.TranscribeModel.load(modelPath);
  globalCache[cacheKey] = { path: modelPath, model };
  model.catch(() => {
    if (globalCache[cacheKey]?.model === model) globalCache[cacheKey] = undefined;
  });
  return model;
}

/** Runs jobs one at a time: two answers never share the engine. */
function serialize<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

export interface TranscribeCppRun {
  text: string;
  words: TimedWord[];
  timing: TimingDetail;
  audioSeconds: number;
  transcribeSeconds: number;
}

export interface TranscribeCppOptions {
  model: string;
  family: SpeechFamily;
  ffmpeg: string;
  workDir: string;
  /** Whisper's prompt (see whisperPrompt). Default: the filler line alone. Other families take no prompt. */
  prompt?: string;
}

/** Decodes audio to 16 kHz mono float32 with ffmpeg inside workDir, then transcribes it. */
export async function transcribeWithModel(audioPath: string, opts: TranscribeCppOptions): Promise<TranscribeCppRun> {
  const raw = path.join(opts.workDir, "input-16k.f32");
  await run(opts.ffmpeg, ["-nostdin", "-loglevel", "error", "-y", "-i", audioPath, "-ar", "16000", "-ac", "1", "-f", "f32le", "-c:a", "pcm_f32le", raw]);
  const bytes = await fs.readFile(raw);
  const pcm = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - (bytes.byteLength % 4)));
  const audioSeconds = pcm.length / 16000;
  if (pcm.length === 0) return { text: "", words: [], timing: "none", audioSeconds: 0, transcribeSeconds: 0 };

  return serialize(async () => {
    const model = await loadModel(opts.model);
    const caps = model.capabilities;
    const best = timingDetail(caps.maxTimestampKind);
    const options: TranscribeOptions = { timestamps: best === "word" ? "word" : best };
    if (caps.languages.includes("en")) options.language = "en";
    // Keep "um" and "uh" where the model can; delivery analytics count them.
    if (model.supports("transcript_style")) options.transcriptStyle = "verbatim";
    if (opts.family === "whisper" && model.supports("initial_prompt")) options.family = { kind: "whisper", initialPrompt: opts.prompt ?? FILLER_PRIMING_PROMPT };

    const started = process.hrtime.bigint();
    const result = await model.transcribe(pcm, options);
    const transcribeSeconds = Number(process.hrtime.bigint() - started) / 1e9;
    const { words, timing } = toTimedWords(result);
    return { text: words.map((w) => w.word).join(" "), words, timing, audioSeconds, transcribeSeconds };
  });
}

/**
 * Loads a model fully (weights included) and keeps it as the cached model, so
 * the Settings test can show a load failure on its own. Returns the seconds
 * it took; 0 when it was already loaded.
 */
export function preloadModel(modelPath: string): Promise<number> {
  return serialize(async () => {
    const started = process.hrtime.bigint();
    const already = globalCache[cacheKey]?.path === modelPath;
    await loadModel(modelPath);
    return already ? 0 : Number(process.hrtime.bigint() - started) / 1e9;
  });
}

/** Unloads the cached model, e.g. when the user picks another one. */
export function unloadModel(): Promise<void> {
  return serialize(async () => {
    const current = globalCache[cacheKey];
    globalCache[cacheKey] = undefined;
    if (current) await current.model.then((m) => m.dispose()).catch(() => undefined);
  });
}
