import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { SpeechConfig } from "../config";
import { withTempDir } from "../vault/temp";
import { createTranscriber, transcriberStatus, type SpeechTranscriber } from "./adapter";
import { preloadModel } from "./transcribe-cpp";

/*
 * The Settings > Speech test: checks each piece the recording import and
 * spoken practice rely on, one step at a time, and keeps each step's real
 * error. It uses one second of generated silence, never the user's audio,
 * and its temp files live in the vault's private temp folder.
 */

const run = promisify(execFile);

export type SelfTestStepId = "ffmpeg" | "model" | "load" | "transcribe";
export type SelfTestOutcome = "ok" | "failed" | "skipped";

export interface SelfTestStep {
  id: SelfTestStepId;
  label: string;
  outcome: SelfTestOutcome;
  /** What it found, or the real error when it failed. */
  detail: string;
  seconds: number | null;
}

export interface SelfTestResult {
  ok: boolean;
  steps: SelfTestStep[];
}

const LABELS: Record<SelfTestStepId, string> = {
  ffmpeg: "ffmpeg is installed and runs",
  model: "A speech model is picked and found",
  load: "The model loads",
  transcribe: "One second of silence transcribes",
};

/** Longest error text kept; the start says what broke. */
const MAX_DETAIL = 600;

/** The error's own message, with the tool's stderr when it has one, so the real cause shows. */
export function errorDetail(err: unknown): string {
  const e = err as NodeJS.ErrnoException & { stderr?: unknown; path?: string };
  let text: string;
  if (e?.code === "ENOENT" && typeof e.path === "string")
    text = `Not found: ${e.path} (${e.message})`;
  else text = err instanceof Error ? err.message : String(err);
  const stderr = typeof e?.stderr === "string" ? e.stderr.trim() : "";
  if (stderr && !text.includes(stderr)) text = `${text}\n${stderr}`;
  text = text.trim();
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}…` : text;
}

/** A 16 kHz mono 16-bit WAV of silence. */
export function silentWav(seconds: number): Buffer {
  const rate = 16000;
  const samples = Math.round(rate * seconds);
  const data = samples * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(data, 40);
  return wav;
}

async function timed<T>(
  fn: () => Promise<T>,
): Promise<{ value: T; seconds: number }> {
  const started = process.hrtime.bigint();
  const value = await fn();
  return { value, seconds: Number(process.hrtime.bigint() - started) / 1e9 };
}

/**
 * Runs the four checks in order. A step that fails stops the ones that need
 * it, which show as skipped.
 * @param picked the model path saved in Settings, or null for the automatic choice.
 */
export async function speechSelfTest(
  config: SpeechConfig,
  picked: string | null,
  /** Wraps the transcriber before the test run, such as to log it. */
  wrap?: (transcriber: SpeechTranscriber) => SpeechTranscriber,
): Promise<SelfTestResult> {
  const steps: SelfTestStep[] = [];
  const add = (
    id: SelfTestStepId,
    outcome: SelfTestOutcome,
    detail: string,
    seconds: number | null = null,
  ) => steps.push({ id, label: LABELS[id], outcome, detail, seconds });
  const skipRest = (from: SelfTestStepId[], why: string) =>
    from.forEach((id) => add(id, "skipped", why));

  let ffmpegOk = false;
  try {
    const { value, seconds } = await timed(() =>
      run(config.ffmpeg, ["-hide_banner", "-version"], { timeout: 15000 }),
    );
    ffmpegOk = true;
    add(
      "ffmpeg",
      "ok",
      value.stdout.split("\n")[0]?.trim() || config.ffmpeg,
      seconds,
    );
  } catch (err) {
    add(
      "ffmpeg",
      "failed",
      `${errorDetail(err)}\nffmpeg path used: ${config.ffmpeg} (set FFMPEG_PATH in .env.local to change it)`,
    );
  }

  const status = await transcriberStatus(config, picked);
  if (!status.ready) {
    add(
      "model",
      "failed",
      status.reason === "MODEL_MISSING"
        ? `WHISPER_MODEL in .env.local points to a file that isn't there: ${config.whisperModel}`
        : "No speech model was found on this computer. Download one in Handy, then reload this page.",
    );
    skipRest(["load", "transcribe"], "Needs a speech model.");
    return { ok: false, steps };
  }
  const engine = status.engine;
  const modelPath =
    engine.kind === "whisper-cli" ? engine.modelPath : engine.model.path;
  add(
    "model",
    "ok",
    `${status.name}${status.pickedMissing ? " (the model you picked is missing, so the automatic choice is used)" : ""}\n${modelPath}`,
  );

  if (engine.kind === "transcribe-cpp") {
    try {
      const seconds = await preloadModel(modelPath);
      add(
        "load",
        "ok",
        seconds ? "Loaded into memory." : "Already loaded.",
        seconds,
      );
    } catch (err) {
      add("load", "failed", errorDetail(err));
      skipRest(["transcribe"], "Needs the model to load.");
      return { ok: false, steps };
    }
  } else {
    add(
      "load",
      "skipped",
      "whisper.cpp loads the model as part of the next step.",
    );
  }

  if (!ffmpegOk) {
    skipRest(["transcribe"], "Needs ffmpeg to decode the audio.");
    return { ok: false, steps };
  }

  try {
    const found = await createTranscriber(config, picked);
    if (!found) throw new Error("No speech model is ready.");
    const transcriber = wrap ? wrap(found) : found;
    const { value, seconds } = await timed(() =>
      withTempDir(config.dataDir, async (dir) => {
        const wav = path.join(dir, "silence.wav");
        await fs.writeFile(wav, silentWav(1), { mode: 0o600 });
        return transcriber.transcribe(wav, dir);
      }),
    );
    const heard = value.text.trim();
    add(
      "transcribe",
      "ok",
      `Decoded ${value.audioSeconds.toFixed(1)} s of audio. ${heard ? `The model heard: "${heard.slice(0, 80)}" (models sometimes do on silence).` : "Nothing heard, as expected for silence."}`,
      seconds,
    );
  } catch (err) {
    add("transcribe", "failed", errorDetail(err));
    return { ok: false, steps };
  }

  return { ok: steps.every((s) => s.outcome !== "failed"), steps };
}
