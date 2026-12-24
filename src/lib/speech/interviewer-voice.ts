import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { createReadStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { speakable } from "./speakable";

/*
 * The interviewer's voice, made on this computer: sherpa-onnx (already used for
 * telling voices apart) runs Supertonic 3, a small open text-to-speech model.
 * It costs nothing and sends nothing anywhere.
 *
 * The model (about 129 MB to download) comes once from sherpa-onnx's GitHub
 * releases into <dataDir>/models/interviewer, only when the user asks, and
 * every file is checked against a known SHA-256 before use. Without it the
 * browser's own voice reads the questions, as before.
 *
 * The engine runs in its own process, not a worker thread: a crash in native
 * code would otherwise take the whole app down with it. The process stays up
 * between questions, because loading the model takes longer than speaking, and
 * stops by itself when the interview goes quiet.
 */

const run = promisify(execFile);

/** One way of turning a line into speech. A paid service would be another of these. */
export interface VoiceEngine {
  readonly id: string;
  /** Returns a complete audio file. */
  say(text: string, voice: number): Promise<{ audio: Buffer; mimeType: string }>;
}

export const INTERVIEWER_VOICE_MODEL = {
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2",
  folder: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11",
  label: "Supertonic 3",
  license: "OpenRAIL-M",
  megabytes: 129,
  /** SHA-256 of each file inside the archive. */
  files: {
    "duration_predictor.int8.onnx": "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db",
    "text_encoder.int8.onnx": "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff",
    "tts.json": "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09",
    "unicode_indexer.bin": "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30",
    "vector_estimator.int8.onnx": "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd",
    "vocoder.int8.onnx": "e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152",
    "voice.bin": "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8",
  } as Record<string, string>,
} as const;

/** The model's own voices, in its order: five higher ones, then five deeper ones. */
export const INTERVIEWER_VOICES: readonly string[] = [
  "Higher voice 1",
  "Higher voice 2",
  "Higher voice 3",
  "Higher voice 4",
  "Higher voice 5",
  "Deeper voice 1",
  "Deeper voice 2",
  "Deeper voice 3",
  "Deeper voice 4",
  "Deeper voice 5",
];
export const DEFAULT_INTERVIEWER_VOICE = 7;

/** Longest line spoken; anything beyond is cut at a sentence. */
export const MAX_SPOKEN_CHARS = 900;
const SAY_TIMEOUT_MS = 30_000;
const IDLE_STOP_MS = 5 * 60_000;

export class InterviewerVoiceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "InterviewerVoiceError";
  }
}

export function interviewerVoiceDir(dataDir: string): string {
  return path.join(dataDir, "models", "interviewer");
}

/** Whether every file of the voice model is there. */
export async function interviewerVoiceInstalled(dataDir: string): Promise<boolean> {
  const dir = interviewerVoiceDir(dataDir);
  const present = await Promise.all(
    Object.keys(INTERVIEWER_VOICE_MODEL.files).map((f) =>
      fs.stat(path.join(dir, f)).then(
        (s) => s.isFile() && s.size > 0,
        () => false,
      ),
    ),
  );
  return present.every(Boolean);
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * Downloads the voice and unpacks it with the system's tar (built into Windows
 * 10 and later, macOS and Linux). Nothing is put in place until every file
 * matches its checksum.
 */
export async function downloadInterviewerVoice(
  dataDir: string,
  fetchImpl: typeof fetch = fetch,
  model: { url: string; folder: string; files: Record<string, string> } = INTERVIEWER_VOICE_MODEL,
): Promise<void> {
  const dir = interviewerVoiceDir(dataDir);
  await fs.mkdir(path.dirname(dir), { recursive: true });
  const work = await fs.mkdtemp(path.join(path.dirname(dir), ".download-"));
  try {
    const res = await fetchImpl(model.url, { redirect: "follow" });
    if (!res.ok) throw new InterviewerVoiceError(`Downloading the interviewer voice failed (HTTP ${res.status}).`);
    const archive = path.join(work, "voice.tar.bz2");
    await fs.writeFile(archive, Buffer.from(await res.arrayBuffer()));
    const names = Object.keys(model.files);
    try {
      await run("tar", ["-xf", archive, "-C", work, ...names.map((f) => `${model.folder}/${f}`)]);
    } catch (cause) {
      throw new InterviewerVoiceError("Unpacking the interviewer voice failed. Is tar installed?", { cause });
    }
    for (const name of names) {
      if ((await sha256Of(path.join(work, model.folder, name))) !== model.files[name])
        throw new InterviewerVoiceError(`${name} didn't match its expected checksum, so the voice was not kept.`);
    }
    await stopInterviewerVoice();
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rename(path.join(work, model.folder), dir);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

export async function removeInterviewerVoice(dataDir: string): Promise<void> {
  await stopInterviewerVoice();
  await fs.rm(interviewerVoiceDir(dataDir), { recursive: true, force: true });
}

// ── The engine's process ────────────────────────────────────────────────────

/*
 * Plain CommonJS, so the bundler leaves it alone. It answers one line at a
 * time, in order, over Node's own message channel.
 */
const ENGINE_CODE = `
const [packagePath, dir, threads] = process.argv.slice(1);
const sherpa = require(packagePath);
const f = (name) => dir + "/" + name;
const tts = new sherpa.OfflineTts({
  model: {
    supertonic: {
      durationPredictor: f("duration_predictor.int8.onnx"),
      textEncoder: f("text_encoder.int8.onnx"),
      vectorEstimator: f("vector_estimator.int8.onnx"),
      vocoder: f("vocoder.int8.onnx"),
      ttsJson: f("tts.json"),
      unicodeIndexer: f("unicode_indexer.bin"),
      voiceStyle: f("voice.bin"),
    },
    numThreads: Number(threads),
  },
  maxNumSentences: 1,
});
process.on("message", ({ id, text, voice }) => {
  try {
    const audio = tts.generate({ text, enableExternalBuffer: false, generationConfig: { sid: voice, speed: 1.05, numSteps: 5, extra: { lang: "en" } } });
    process.send({ id, samples: Float32Array.from(audio.samples), sampleRate: audio.sampleRate });
  } catch (err) {
    process.send({ id, error: String((err && err.message) || err).split("\\n")[0] });
  }
});
process.on("disconnect", () => process.exit(0));
`;

interface Reply {
  id: number;
  samples?: Float32Array;
  sampleRate?: number;
  error?: string;
}
interface Waiting {
  resolve: (r: Reply) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
interface Engine {
  dir: string;
  child: ChildProcess;
  waiting: Map<number, Waiting>;
  nextId: number;
  idle: ReturnType<typeof setTimeout> | null;
}

// Kept on globalThis so a dev-server reload doesn't leave a second engine running.
const holder = globalThis as typeof globalThis & { __callbackiqVoiceEngine?: Engine | undefined };

function startEngine(dir: string): Engine {
  const appRequire = createRequire(path.join(process.cwd(), "package.json"));
  const threads = Math.max(1, Math.min(4, os.availableParallelism() - 1));
  const env = { ...process.env };
  // The dev server's own Node options (a debugger port, memory limits) are not for this process.
  delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, ["-e", ENGINE_CODE, appRequire.resolve("sherpa-onnx-node"), dir.split(path.sep).join("/"), String(threads)], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    windowsHide: true,
    env,
  });
  const engine: Engine = { dir, child, waiting: new Map(), nextId: 1, idle: null };
  child.on("message", (msg) => {
    const reply = msg as Reply;
    const w = engine.waiting.get(reply.id);
    if (!w) return;
    engine.waiting.delete(reply.id);
    clearTimeout(w.timer);
    w.resolve(reply);
  });
  const gone = (why: string) => {
    if (holder.__callbackiqVoiceEngine === engine) holder.__callbackiqVoiceEngine = undefined;
    if (engine.idle) clearTimeout(engine.idle);
    for (const w of engine.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new InterviewerVoiceError(why));
    }
    engine.waiting.clear();
  };
  child.on("error", (err) => gone(`The interviewer voice could not start: ${err.message.split("\n")[0]}`));
  child.on("exit", (code, signal) => gone(`The interviewer voice stopped (${signal ?? `code ${code}`}).`));
  return engine;
}

/** Stops the engine's process, if it is running, and waits until it has let go of the model files. */
export async function stopInterviewerVoice(): Promise<void> {
  const engine = holder.__callbackiqVoiceEngine;
  if (!engine || engine.child.exitCode !== null || engine.child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    engine.child.once("exit", () => resolve());
    engine.child.once("error", () => resolve());
    engine.child.kill();
  });
}

function request(dir: string, text: string, voice: number): Promise<Reply> {
  let engine = holder.__callbackiqVoiceEngine;
  if (!engine || engine.dir !== dir || !engine.child.connected) {
    engine?.child.kill();
    engine = startEngine(dir);
    holder.__callbackiqVoiceEngine = engine;
  }
  const e = engine;
  if (e.idle) clearTimeout(e.idle);
  e.idle = setTimeout(() => e.child.kill(), IDLE_STOP_MS);
  e.idle.unref();
  return new Promise((resolve, reject) => {
    const id = e.nextId++;
    const timer = setTimeout(() => {
      e.waiting.delete(id);
      // A stuck engine would hold up every later line too.
      e.child.kill();
      reject(new InterviewerVoiceError("The interviewer voice took too long."));
    }, SAY_TIMEOUT_MS);
    e.waiting.set(id, { resolve, reject, timer });
    e.child.send({ id, text, voice }, (err) => {
      if (!err || !e.waiting.delete(id)) return;
      clearTimeout(timer);
      reject(new InterviewerVoiceError("The interviewer voice stopped.", { cause: err }));
    });
  });
}

/** 16-bit mono WAV, which every browser plays. */
export function wavFile(samples: Float32Array, sampleRate: number): Buffer {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + samples.length * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  return out;
}

/** The line as it is spoken: cleaned up, and cut at a sentence when very long. */
export function spokenLine(text: string): string {
  const t = speakable(text);
  if (t.length <= MAX_SPOKEN_CHARS) return t;
  const cut = t.slice(0, MAX_SPOKEN_CHARS);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > MAX_SPOKEN_CHARS / 2 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" "));
}

/** The free voice that runs on this computer. */
export function localVoiceEngine(dataDir: string): VoiceEngine {
  return {
    id: "local",
    async say(text, voice) {
      if (!(await interviewerVoiceInstalled(dataDir))) throw new InterviewerVoiceError("Download the interviewer voice first (Settings, Speech model).");
      const line = spokenLine(text);
      if (!/[\p{L}\p{N}]/u.test(line)) throw new InterviewerVoiceError("There is nothing to say.");
      const reply = await request(interviewerVoiceDir(dataDir), line, voice);
      if (reply.error || !reply.samples?.length || !reply.sampleRate) throw new InterviewerVoiceError(reply.error ?? "The interviewer voice made no sound.");
      return { audio: wavFile(reply.samples, reply.sampleRate), mimeType: "audio/wav" };
    },
  };
}
