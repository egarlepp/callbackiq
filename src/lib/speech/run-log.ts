import type { SpeechHints, SpeechTranscriber, Transcription } from "./adapter";
import { SPEECH_USE_LABELS, SPEECH_USES } from "./uses";

/*
 * The speech run log: every time a speech model turns audio into text, one
 * row records what it was for, which model ran, how much audio it heard and
 * how long it took. Metadata only; the audio and the words never go in it.
 */

export const SPEECH_RUN_KINDS = [...SPEECH_USES, "mock-check", "negotiation", "compare", "self-test"] as const;
export type SpeechRunKind = (typeof SPEECH_RUN_KINDS)[number];

export const SPEECH_RUN_KIND_LABELS: Record<SpeechRunKind, string> = {
  ...SPEECH_USE_LABELS,
  "mock-check": "Mock interview, listening to cut in",
  negotiation: "Negotiation practice",
  compare: "Compare models",
  "self-test": "Test the speech model",
};

export function isSpeechRunKind(value: unknown): value is SpeechRunKind {
  return typeof value === "string" && (SPEECH_RUN_KINDS as readonly string[]).includes(value);
}

export function speechRunKindLabel(kind: string): string {
  return isSpeechRunKind(kind) ? SPEECH_RUN_KIND_LABELS[kind] : kind;
}

export interface SpeechRunEvent {
  kind: SpeechRunKind;
  startedAt: Date;
  engine: string;
  model: string;
  status: "ok" | "failed";
  audioSeconds: number | null;
  durationMs: number;
  error: string | null;
}

export type SpeechRunSink = (event: SpeechRunEvent) => void;

const MAX_ERROR_CHARS = 300;

function shortError(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : "Unknown error";
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS - 1)}…` : text;
}

/**
 * Wraps a transcriber so each transcribe() call reports one run to the sink.
 * The sink must not throw; if it does, the transcription still returns.
 */
export function loggedTranscriber(
  transcriber: SpeechTranscriber,
  kind: SpeechRunKind,
  sink: SpeechRunSink,
  now: () => number = Date.now,
): SpeechTranscriber {
  const report = (event: SpeechRunEvent) => {
    try {
      sink(event);
    } catch {
      // The log is an audit aid; losing a row never fails the user's recording.
    }
  };
  return {
    name: transcriber.name,
    label: transcriber.label,
    async transcribe(audioPath: string, workDir: string, hints?: SpeechHints): Promise<Transcription> {
      const start = now();
      const base = {
        kind,
        startedAt: new Date(start),
        engine: transcriber.name,
        model: transcriber.label ?? transcriber.name,
      };
      try {
        const result = await transcriber.transcribe(audioPath, workDir, hints);
        report({
          ...base,
          status: "ok",
          audioSeconds: Number.isFinite(result.audioSeconds) && result.audioSeconds > 0 ? result.audioSeconds : null,
          durationMs: Math.max(0, Math.round(now() - start)),
          error: null,
        });
        return result;
      } catch (err) {
        report({ ...base, status: "failed", audioSeconds: null, durationMs: Math.max(0, Math.round(now() - start)), error: shortError(err) });
        throw err;
      }
    },
  };
}
