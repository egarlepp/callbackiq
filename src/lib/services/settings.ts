import { eq } from "drizzle-orm";
import { z } from "zod";
import { parseRouting, routingSchema, type AiRouting } from "../ai/providers";
import type { SpeechConfig } from "../config";
import type { AppDatabase } from "../db/client";
import { appSettings } from "../db/schema";
import { discoverSpeechModels, type SpeechModelFile } from "../speech/catalog";
import { inspectModel, unloadModel, type ModelInfo } from "../speech/transcribe-cpp";

const SPEECH_MODEL_KEY = "speech.model";
const PRACTICE_TIMER_KEY = "practice.timer";
const USAGE_LIMIT_KEY = "claude.monthlyLimitUsd";
const AI_ROUTING_KEY = "ai.routing";

export class SettingsError extends Error {
  constructor(
    readonly code: "UNKNOWN_MODEL" | "NOT_A_SPEECH_MODEL" | "UNREADABLE_MODEL",
    options?: ErrorOptions,
  ) {
    super(SETTINGS_MESSAGES[code], options);
    this.name = "SettingsError";
  }
}

const SETTINGS_MESSAGES: Record<SettingsError["code"], string> = {
  UNKNOWN_MODEL: "That model file is no longer there. Refresh the list and pick again.",
  NOT_A_SPEECH_MODEL: "That file is not a speech-to-text model (it may be a voice-activity or diarization model).",
  UNREADABLE_MODEL: "The speech engine could not read that file. It may be incomplete or a format it does not support.",
};

function getSetting(db: AppDatabase, key: string): string | null {
  return db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).get()?.value ?? null;
}

function setSetting(db: AppDatabase, key: string, value: string | null): void {
  if (value === null) {
    db.delete(appSettings).where(eq(appSettings.key, key)).run();
    return;
  }
  db.insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}

/** The model path picked in Settings > Speech, or null for the automatic choice. */
export function getPickedSpeechModel(db: AppDatabase): string | null {
  return getSetting(db, SPEECH_MODEL_KEY);
}

/** Everything the model picker can offer: discovered files plus WHISPER_MODEL when it is set. */
export async function listSpeechModels(config: SpeechConfig): Promise<SpeechModelFile[]> {
  return discoverSpeechModels({ dataDir: config.dataDir, extraDirs: config.extraModelDirs });
}

/**
 * Saves the user's model choice. Only a discovered model file or the
 * WHISPER_MODEL file can be picked, so the form cannot point the engine at an
 * arbitrary path. Null returns to the automatic choice.
 */
export async function pickSpeechModel(
  db: AppDatabase,
  config: SpeechConfig,
  modelPath: string | null,
  inspect: (p: string) => Promise<ModelInfo> = inspectModel,
): Promise<void> {
  if (modelPath === null) {
    setSetting(db, SPEECH_MODEL_KEY, null);
    await unloadModel();
    return;
  }
  if (config.whisperModel && modelPath === config.whisperModel) {
    setSetting(db, SPEECH_MODEL_KEY, modelPath);
    await unloadModel();
    return;
  }
  const models = await listSpeechModels(config);
  if (!models.some((m) => m.path === modelPath)) throw new SettingsError("UNKNOWN_MODEL");
  let info: ModelInfo;
  try {
    info = await inspect(modelPath);
  } catch (cause) {
    throw new SettingsError("UNREADABLE_MODEL", { cause });
  }
  if (!info.isAsr) throw new SettingsError("NOT_A_SPEECH_MODEL");
  setSetting(db, SPEECH_MODEL_KEY, modelPath);
  await unloadModel();
}

// ── Practice timer ──────────────────────────────────────────────────────────

/** When the recording clock turns amber (time to land it) and red (over). */
export interface PracticeTimer {
  warnSeconds: number;
  limitSeconds: number;
}

export const DEFAULT_PRACTICE_TIMER: PracticeTimer = { warnSeconds: 60, limitSeconds: 90 };

export const practiceTimerSchema = z
  .object({
    warnSeconds: z.coerce.number().int().min(10, "Amber needs at least 10 seconds").max(600, "Amber can be at most 10 minutes"),
    limitSeconds: z.coerce.number().int().min(15, "Red needs at least 15 seconds").max(900, "Red can be at most 15 minutes"),
  })
  .refine((t) => t.limitSeconds > t.warnSeconds, { message: "Red must come after amber", path: ["limitSeconds"] });

export function getPracticeTimer(db: AppDatabase): PracticeTimer {
  const raw = getSetting(db, PRACTICE_TIMER_KEY);
  if (!raw) return DEFAULT_PRACTICE_TIMER;
  try {
    const parsed = practiceTimerSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_PRACTICE_TIMER;
  } catch {
    return DEFAULT_PRACTICE_TIMER;
  }
}

/** Saves the timer, or resets it to 60 and 90 seconds when `timer` is null. */
export function setPracticeTimer(db: AppDatabase, timer: z.input<typeof practiceTimerSchema> | null): PracticeTimer {
  if (timer === null) {
    setSetting(db, PRACTICE_TIMER_KEY, null);
    return DEFAULT_PRACTICE_TIMER;
  }
  const valid = practiceTimerSchema.parse(timer);
  setSetting(db, PRACTICE_TIMER_KEY, JSON.stringify(valid));
  return valid;
}

/** The monthly estimated Claude spend to warn above, in US dollars, or null for no warning. */
export function getMonthlyUsageLimit(db: AppDatabase): number | null {
  const raw = getSetting(db, USAGE_LIMIT_KEY);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Saves the monthly warning level; null or 0 turns the warning off. Rejects negative or absurd values. */
export function setMonthlyUsageLimit(db: AppDatabase, usd: number | null): number | null {
  if (usd === null || usd === 0) {
    setSetting(db, USAGE_LIMIT_KEY, null);
    return null;
  }
  if (!Number.isFinite(usd) || usd < 0 || usd > 100_000) throw new RangeError("Enter an amount between 0 and 100,000 dollars");
  const rounded = Math.round(usd * 100) / 100;
  setSetting(db, USAGE_LIMIT_KEY, String(rounded));
  return rounded;
}

// ── Model for each task ─────────────────────────────────────────────────────

/** Which model answers each task (Settings, AI models). Unknown or broken records read as "Claude for everything". */
export function getAiRouting(db: AppDatabase): AiRouting {
  return parseRouting(getSetting(db, AI_ROUTING_KEY));
}

/** Saves the choices; an empty record is removed so the default applies again. */
export function setAiRouting(db: AppDatabase, routing: z.input<typeof routingSchema>): AiRouting {
  const valid = parseRouting(JSON.stringify(routingSchema.parse(routing)));
  const empty = valid.default === null && Object.keys(valid.features).length === 0;
  setSetting(db, AI_ROUTING_KEY, empty ? null : JSON.stringify(valid));
  return valid;
}
