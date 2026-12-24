import { eq } from "drizzle-orm";
import { z } from "zod";
import { parseRouting, routingSchema, type AiRouting } from "../ai/providers";
import type { SpeechConfig } from "../config";
import type { AppDatabase } from "../db/client";
import { CARD_BAR_STYLES } from "../brand-colors";
import { appSettings } from "../db/schema";
import { DEFAULT_WORD_LISTS, wordListsSchema, type WordLists } from "../text/delivery-facts";
import { discoverSpeechModels, type SpeechModelFile } from "../speech/catalog";
import { DEFAULT_INTERVIEWER_VOICE, INTERVIEWER_VOICES, interviewerVoiceInstalled } from "../speech/interviewer-voice";
import { inspectModel, unloadModel, type ModelInfo } from "../speech/transcribe-cpp";
import { parseSpeechUseModels, type SpeechUse, type SpeechUseModels } from "../speech/uses";

const SPEECH_MODEL_KEY = "speech.model";
const SPEECH_USE_MODELS_KEY = "speech.models";
const INTERVIEWER_VOICE_KEY = "speech.interviewerVoice";
const PRACTICE_TIMER_KEY = "practice.timer";
const USAGE_LIMIT_KEY = "claude.monthlyLimitUsd";
const AI_ROUTING_KEY = "ai.routing";
const WORD_LISTS_KEY = "delivery.wordLists";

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

/** One raw value from app_settings. Each setting has its own typed reader; use this only to write one. */
export function getSetting(db: AppDatabase, key: string): string | null {
  return db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).get()?.value ?? null;
}

export function setSetting(db: AppDatabase, key: string, value: string | null): void {
  if (value === null) {
    db.delete(appSettings).where(eq(appSettings.key, key)).run();
    return;
  }
  db.insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}

/** The model path picked at the top of Settings > Speech, or null for the automatic choice. */
export function getPickedSpeechModel(db: AppDatabase): string | null {
  return getSetting(db, SPEECH_MODEL_KEY);
}

/** The models picked for single uses; a use left out follows getPickedSpeechModel. */
export function getSpeechUseModels(db: AppDatabase): SpeechUseModels {
  return parseSpeechUseModels(getSetting(db, SPEECH_USE_MODELS_KEY));
}

/** The model path for one use: its own pick, else the main pick, else null (automatic). */
export function getSpeechModelFor(db: AppDatabase, use: SpeechUse): string | null {
  return getSpeechUseModels(db)[use] ?? getPickedSpeechModel(db);
}

/** Everything the model picker can offer: discovered files plus WHISPER_MODEL when it is set. */
export async function listSpeechModels(config: SpeechConfig): Promise<SpeechModelFile[]> {
  return discoverSpeechModels({ dataDir: config.dataDir, extraDirs: config.extraModelDirs });
}

/**
 * Checks that a path is one the user may pick: the WHISPER_MODEL file, or a
 * discovered file the engine reads as speech-to-text. The forms only ever
 * send a path, so this keeps them from pointing the engine anywhere else.
 */
export async function checkSpeechModelChoice(
  config: SpeechConfig,
  modelPath: string,
  inspect: (p: string) => Promise<ModelInfo> = inspectModel,
  models?: readonly SpeechModelFile[],
): Promise<void> {
  if (config.whisperModel && modelPath === config.whisperModel) return;
  const found = models ?? (await listSpeechModels(config));
  if (!found.some((m) => m.path === modelPath)) throw new SettingsError("UNKNOWN_MODEL");
  let info: ModelInfo;
  try {
    info = await inspect(modelPath);
  } catch (cause) {
    throw new SettingsError("UNREADABLE_MODEL", { cause });
  }
  if (!info.isAsr) throw new SettingsError("NOT_A_SPEECH_MODEL");
}

/**
 * Saves the user's main model choice. Null returns to the automatic choice.
 */
export async function pickSpeechModel(
  db: AppDatabase,
  config: SpeechConfig,
  modelPath: string | null,
  inspect: (p: string) => Promise<ModelInfo> = inspectModel,
): Promise<void> {
  if (modelPath !== null) await checkSpeechModelChoice(config, modelPath, inspect);
  setSetting(db, SPEECH_MODEL_KEY, modelPath);
  await unloadModel();
}

/**
 * Saves the model for each use in one go. A use set to null (or left out)
 * follows the main pick. Every path is checked like the main pick, and
 * nothing is saved when one fails.
 */
export async function pickSpeechUseModels(
  db: AppDatabase,
  config: SpeechConfig,
  picks: SpeechUseModels,
  inspect: (p: string) => Promise<ModelInfo> = inspectModel,
): Promise<void> {
  const chosen = Object.entries(picks).filter((e): e is [SpeechUse, string] => typeof e[1] === "string" && e[1] !== "");
  if (chosen.length > 0) {
    const models = await listSpeechModels(config);
    for (const path of new Set(chosen.map(([, p]) => p))) await checkSpeechModelChoice(config, path, inspect, models);
  }
  setSetting(db, SPEECH_USE_MODELS_KEY, chosen.length > 0 ? JSON.stringify(Object.fromEntries(chosen)) : null);
}

// ── Interviewer voice ───────────────────────────────────────────────────────

/** Who reads questions aloud. The natural voice only speaks once it is downloaded. */
export interface InterviewerVoice {
  source: "natural" | "browser";
  /** Index into INTERVIEWER_VOICES. */
  voice: number;
}

export const interviewerVoiceSchema = z.object({
  source: z.enum(["natural", "browser"]),
  voice: z.coerce.number().int().min(0).max(INTERVIEWER_VOICES.length - 1),
});

export function getInterviewerVoice(db: AppDatabase): InterviewerVoice {
  const fallback: InterviewerVoice = { source: "natural", voice: DEFAULT_INTERVIEWER_VOICE };
  const raw = getSetting(db, INTERVIEWER_VOICE_KEY);
  if (!raw) return fallback;
  try {
    const parsed = interviewerVoiceSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export function setInterviewerVoice(db: AppDatabase, choice: z.input<typeof interviewerVoiceSchema>): InterviewerVoice {
  const valid = interviewerVoiceSchema.parse(choice);
  setSetting(db, INTERVIEWER_VOICE_KEY, JSON.stringify(valid));
  return valid;
}

/** The voice that will actually read questions: the browser's until the natural one is downloaded. */
export async function readingVoice(db: AppDatabase, dataDir: string): Promise<InterviewerVoice["source"]> {
  return getInterviewerVoice(db).source === "natural" && (await interviewerVoiceInstalled(dataDir)) ? "natural" : "browser";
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

// ── Look (theme, colors, card bars) ─────────────────────────────────────────

const LOOK_KEY = "ui.look";

/**
 * The light/dark theme, color preset and card title bars, as last picked.
 * The browser reads them from cookies, so the page paints in the right colors
 * before the vault is unlocked; this copy in the vault is what a backup carries
 * to another computer, where the restore sets the cookies again.
 */
export const lookSchema = z.object({
  theme: z.enum(["light", "dark"]).optional(),
  brand: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  cardBars: z.enum(CARD_BAR_STYLES).optional(),
});
export type Look = z.infer<typeof lookSchema>;

export function getLook(db: AppDatabase): Look {
  const raw = getSetting(db, LOOK_KEY);
  if (!raw) return {};
  try {
    const parsed = lookSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** Merges a change into the saved look; fields left out keep their value. */
export function saveLook(db: AppDatabase, change: Look): Look {
  const next = { ...getLook(db), ...lookSchema.parse(change) };
  setSetting(db, LOOK_KEY, JSON.stringify(next));
  return next;
}

/** The fillers and hedges Delivery facts count and highlight, or the defaults. */
export function getWordLists(db: AppDatabase): WordLists {
  const raw = getSetting(db, WORD_LISTS_KEY);
  if (!raw) return DEFAULT_WORD_LISTS;
  try {
    const parsed = wordListsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_WORD_LISTS;
  } catch {
    return DEFAULT_WORD_LISTS;
  }
}

/** Saves your word lists, or goes back to the defaults when `lists` is null. */
export function setWordLists(db: AppDatabase, lists: WordLists | null): WordLists {
  if (lists === null) {
    setSetting(db, WORD_LISTS_KEY, null);
    return DEFAULT_WORD_LISTS;
  }
  const valid = wordListsSchema.parse(lists);
  setSetting(db, WORD_LISTS_KEY, JSON.stringify(valid));
  return valid;
}
