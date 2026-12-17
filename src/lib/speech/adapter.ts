import { promises as fs } from "node:fs";
import path from "node:path";
import type { SpeechConfig } from "../config";
import { discoverSpeechModels, pickDefaultModel, type SpeechFamily, type SpeechModelFile } from "./catalog";
import { transcribeWithModel, type TimingDetail } from "./transcribe-cpp";
import { analyzeDelivery, transcribe, type DeliveryAnalysis, type TimedWord, whisperPrompt } from "./whisper";

/*
 * Every speech-to-text engine sits behind this interface, so a paid service can
 * replace the local engines later without touching the practice loop. An
 * engine gets a plaintext audio path and a private work folder, both inside
 * the vault's temp area; the caller deletes them.
 *
 * Two local engines:
 *   - transcribe.cpp (Node binding): any model picked in Settings > Speech,
 *     including the Whisper, Parakeet and Qwen3-ASR files Handy downloaded.
 *   - whisper.cpp CLI: the WHISPER_MODEL file from .env.local, as before.
 * Which one runs: the model picked in Settings, else WHISPER_MODEL, else the
 * automatic choice from the models found (see pickDefaultModel), else none
 * (browser captions).
 */

export interface Transcription {
  text: string;
  words: TimedWord[];
  /** Length of the audio as the engine measured it. */
  audioSeconds: number;
  /** longPauses is null when the model gives no timings to measure pauses with. */
  delivery: (Omit<DeliveryAnalysis, "longPauses"> & { longPauses: number | null }) | null;
  timing: TimingDetail;
}

/** What the caller knows about a recording that helps the engine hear it right. */
export interface SpeechHints {
  /** Names and words likely in the recording, spelled as the user spells them. Whisper models are primed with them; others ignore them. */
  vocabulary?: readonly string[];
}

export interface SpeechTranscriber {
  /** Stored with each attempt, e.g. "whisper.cpp ggml-small.en". Never contains user content. */
  readonly name: string;
  /** The model's display name for logs and screens, such as "Parakeet TDT 0.6B v2". */
  readonly label?: string;
  transcribe(audioPath: string, workDir: string, hints?: SpeechHints): Promise<Transcription>;
}

function deliveryFor(words: TimedWord[], audioSeconds: number, timing: TimingDetail): Transcription["delivery"] {
  if (!(audioSeconds > 0)) return null;
  const d = analyzeDelivery(words, audioSeconds);
  return timing === "none" ? { ...d, longPauses: null } : d;
}

export class WhisperCppTranscriber implements SpeechTranscriber {
  readonly name: string;
  readonly label: string;

  constructor(private readonly config: SpeechConfig & { whisperModel: string }) {
    this.label = path.basename(config.whisperModel).replace(/^ggml-|\.bin$/g, "");
    this.name = `whisper.cpp ${this.label}`;
  }

  async transcribe(audioPath: string, workDir: string, hints?: SpeechHints): Promise<Transcription> {
    const run = await transcribe(audioPath, {
      prompt: whisperPrompt(hints?.vocabulary),
      binary: this.config.whisperBinary,
      model: this.config.whisperModel,
      ffmpeg: this.config.ffmpeg,
      threads: this.config.whisperThreads,
      workDir,
    });
    return { text: run.text, words: run.words, audioSeconds: run.audioSeconds, delivery: deliveryFor(run.words, run.audioSeconds, "word"), timing: "word" };
  }
}

export class TranscribeCppTranscriber implements SpeechTranscriber {
  readonly name: string;
  readonly label: string;

  constructor(
    private readonly model: SpeechModelFile,
    private readonly ffmpeg: string,
  ) {
    this.label = model.label;
    this.name = `transcribe.cpp ${model.fileName.replace(/\.(bin|gguf)$/i, "")}`;
  }

  async transcribe(audioPath: string, workDir: string, hints?: SpeechHints): Promise<Transcription> {
    const run = await transcribeWithModel(audioPath, {
      model: this.model.path,
      family: this.model.family,
      ffmpeg: this.ffmpeg,
      workDir,
      prompt: whisperPrompt(hints?.vocabulary),
    });
    return { text: run.text, words: run.words, audioSeconds: run.audioSeconds, delivery: deliveryFor(run.words, run.audioSeconds, run.timing), timing: run.timing };
  }
}

/** Timing detail each family gives (see transcribe-cpp.ts). "unknown" until a run reports it. */
export const FAMILY_TIMING: Record<SpeechFamily, TimingDetail | "unknown"> = {
  whisper: "segment",
  parakeet: "word",
  "qwen3-asr": "none",
  other: "unknown",
};

export type SpeechEngine =
  | { kind: "whisper-cli"; modelPath: string; family: "whisper"; timing: TimingDetail }
  | { kind: "transcribe-cpp"; model: SpeechModelFile; family: SpeechFamily; timing: TimingDetail | "unknown" };

export type ChoiceSource = "picked" | "env" | "default";

export type TranscriberStatus =
  | { ready: true; name: string; engine: SpeechEngine; source: ChoiceSource; pickedMissing: boolean }
  | { ready: false; reason: "NOT_CONFIGURED" | "MODEL_MISSING"; pickedMissing: boolean };

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

function engineName(engine: SpeechEngine, config: SpeechConfig): string {
  return engine.kind === "whisper-cli"
    ? new WhisperCppTranscriber({ ...config, whisperModel: engine.modelPath }).name
    : new TranscribeCppTranscriber(engine.model, config.ffmpeg).name;
}

/**
 * Decides which engine and model transcribe answers.
 * @param picked the model path saved in Settings, or null.
 * @param models discovered models; looked up when omitted.
 */
export async function transcriberStatus(
  config: SpeechConfig,
  picked: string | null = null,
  models?: readonly SpeechModelFile[],
): Promise<TranscriberStatus> {
  const envModel = config.whisperModel;
  const envReady = envModel ? await isFile(envModel) : false;
  const found = models ?? (await discoverSpeechModels({ dataDir: config.dataDir, extraDirs: config.extraModelDirs }));

  const ready = (engine: SpeechEngine, source: ChoiceSource, pickedMissing: boolean): TranscriberStatus => ({
    ready: true,
    name: engineName(engine, config),
    engine,
    source,
    pickedMissing,
  });
  const cli = (modelPath: string): SpeechEngine => ({ kind: "whisper-cli", modelPath, family: "whisper", timing: "word" });
  const tcpp = (model: SpeechModelFile): SpeechEngine => ({ kind: "transcribe-cpp", model, family: model.family, timing: FAMILY_TIMING[model.family] });

  let pickedMissing = false;
  if (picked) {
    if (envModel && picked === envModel && envReady) return ready(cli(envModel), "picked", false);
    const match = found.find((m) => m.path === picked);
    if (match) return ready(tcpp(match), "picked", false);
    pickedMissing = true;
  }
  if (envModel && envReady) return ready(cli(envModel), "env", pickedMissing);
  const fallback = pickDefaultModel(found);
  if (fallback) return ready(tcpp(fallback), "default", pickedMissing);
  return { ready: false, reason: envModel ? "MODEL_MISSING" : "NOT_CONFIGURED", pickedMissing };
}

/** The transcriber to use, or null when none is set up (the practice loop then uses browser captions). */
export async function createTranscriber(config: SpeechConfig, picked: string | null = null): Promise<SpeechTranscriber | null> {
  const status = await transcriberStatus(config, picked);
  if (!status.ready) return null;
  const { engine } = status;
  return engine.kind === "whisper-cli"
    ? new WhisperCppTranscriber({ ...config, whisperModel: engine.modelPath })
    : new TranscribeCppTranscriber(engine.model, config.ffmpeg);
}
