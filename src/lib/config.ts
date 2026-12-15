import path from "node:path";
import { z } from "zod";

const envSchema = z.object({
  CALLBACKIQ_DATA_DIR: z.string().min(1).default("./data"),
  CALLBACKIQ_IDLE_LOCK_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(30),
  CLAUDE_MODEL: z.string().min(1).default("claude-opus-5-5"),
  /** Optional: the key can be entered in Settings instead. A blank line in .env.local counts as unset. */
  ANTHROPIC_API_KEY: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().min(1).optional()),
  /** whisper.cpp CLI. Transcription is off until WHISPER_MODEL is set. */
  WHISPER_CLI: z.string().min(1).default("whisper-cli"),
  WHISPER_MODEL: z.string().min(1).optional(),
  WHISPER_THREADS: z.coerce.number().int().min(1).max(64).default(4),
  FFMPEG_PATH: z.string().min(1).default("ffmpeg"),
  /** Extra folders to search for speech models, separated like PATH (";" on Windows, ":" elsewhere). */
  SPEECH_MODEL_DIRS: z.string().optional(),
});

export interface SpeechConfig {
  /** Models in <dataDir>/models are offered in the model picker. */
  dataDir: string;
  /** Extra folders searched for model files (SPEECH_MODEL_DIRS). */
  extraModelDirs: string[];
  whisperBinary: string;
  /** WHISPER_MODEL: a ggml model run by the whisper.cpp CLI, or null. Optional now that models can be picked in Settings. */
  whisperModel: string | null;
  whisperThreads: number;
  ffmpeg: string;
}

export interface AppConfig {
  dataDir: string;
  databasePath: string;
  migrationsDir: string;
  idleLockMs: number;
  claudeModel: string;
  /** True when ANTHROPIC_API_KEY is set. A key saved in Settings is not counted here; see claudeStatus(). */
  hasAnthropicKey: boolean;
  speech: SpeechConfig;
}

export function loadConfig(env: Readonly<Record<string, string | undefined>> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  const dataDir = path.resolve(parsed.data.CALLBACKIQ_DATA_DIR);
  return {
    dataDir,
    databasePath: path.join(dataDir, "callbackiq.db"),
    migrationsDir: path.resolve("drizzle"),
    idleLockMs: parsed.data.CALLBACKIQ_IDLE_LOCK_MINUTES * 60_000,
    claudeModel: parsed.data.CLAUDE_MODEL,
    hasAnthropicKey: Boolean(parsed.data.ANTHROPIC_API_KEY),
    speech: {
      dataDir,
      extraModelDirs: (parsed.data.SPEECH_MODEL_DIRS ?? "")
        .split(path.delimiter)
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => path.resolve(d)),
      whisperBinary: parsed.data.WHISPER_CLI,
      whisperModel: parsed.data.WHISPER_MODEL ? path.resolve(parsed.data.WHISPER_MODEL) : null,
      whisperThreads: parsed.data.WHISPER_THREADS,
      ffmpeg: parsed.data.FFMPEG_PATH,
    },
  };
}
