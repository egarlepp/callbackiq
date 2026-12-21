/*
 * The things CallbackIQ turns speech into text for. Each can have its own
 * model (Settings > Speech > Models and where each is used); a use with no model of its
 * own follows the model picked at the top of that page.
 */

export const SPEECH_USES = ["practice", "recording-import", "transcript-times"] as const;
export type SpeechUse = (typeof SPEECH_USES)[number];

export const SPEECH_USE_LABELS: Record<SpeechUse, string> = {
  practice: "Spoken practice answers",
  "recording-import": "Recorded interviews (Import)",
  "transcript-times": "Times for a pasted transcript",
};

export const SPEECH_USE_NOTES: Record<SpeechUse, string> = {
  practice: "Short answers, scored for pace, fillers and pauses. A model with word timings measures pauses.",
  "recording-import": "Long calls turned into a transcript. Accuracy matters most; speed matters on an hour of audio.",
  "transcript-times": "Matches a transcript you pasted to its recording to time each part. Needs word or sentence timings.",
};

export function isSpeechUse(value: unknown): value is SpeechUse {
  return typeof value === "string" && (SPEECH_USES as readonly string[]).includes(value);
}

export type SpeechUseModels = Partial<Record<SpeechUse, string>>;

/** Reads the stored per-use picks, dropping anything that is not a known use with a path. */
export function parseSpeechUseModels(raw: string | null): SpeechUseModels {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: SpeechUseModels = {};
  for (const [use, model] of Object.entries(parsed)) {
    if (isSpeechUse(use) && typeof model === "string" && model.trim()) out[use] = model;
  }
  return out;
}
