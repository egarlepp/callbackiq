import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { SpeechConfig } from "../config";
import { withTempDir } from "../vault/temp";
import { TranscribeCppTranscriber, WhisperCppTranscriber, type SpeechTranscriber } from "./adapter";
import { FAMILY_LABELS, type SpeechFamily, type SpeechModelFile } from "./catalog";
import { errorDetail } from "./self-test";
import { preloadModel, unloadModel, type TimingDetail } from "./transcribe-cpp";

/*
 * Settings > Speech > Compare models: runs one clip of the user's own
 * recording through several models, one after another, so they can see which
 * hears them best. The clip is cut and decoded inside the vault's private temp
 * folder, deleted when the run ends, and nothing about the run is stored.
 */

const run = promisify(execFile);

export const MAX_COMPARE_MODELS = 4;
export const COMPARE_CLIP_SECONDS = [60, 120, 300] as const;
export type CompareClipSeconds = (typeof COMPARE_CLIP_SECONDS)[number];
export const DEFAULT_COMPARE_CLIP: CompareClipSeconds = 120;
/** A reference longer than this is cut; a five-minute clip is under 1,000 words. */
export const MAX_REFERENCE_WORDS = 5000;

export interface CompareCandidate {
  /** The model file path, as the picker sends it. */
  path: string;
  label: string;
  family: SpeechFamily;
  transcriber: SpeechTranscriber;
  /** Load the model before timing the transcription, so the two show separately. */
  preload: boolean;
}

export type CompareResult =
  | {
      path: string;
      label: string;
      familyLabel: string;
      ok: true;
      text: string;
      wordCount: number;
      audioSeconds: number;
      loadSeconds: number | null;
      transcribeSeconds: number;
      /** Seconds of audio per second of work; above 1 is faster than real time. */
      speed: number | null;
      timing: TimingDetail;
      fillers: number | null;
      longPauses: number | null;
      /** Word error rate against the pasted text, 0..1+ (null without one). */
      wordErrorRate: number | null;
    }
  | { path: string; label: string; familyLabel: string; ok: false; error: string };

/** Lowercase words, punctuation dropped except apostrophes inside words. */
export function referenceWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}']/gu, "").replace(/^'+|'+$/g, ""))
    .filter((w) => w.length > 0);
}

/**
 * Word error rate: (substitutions + deletions + insertions) / reference words,
 * from a word-level edit distance. Null for an empty reference.
 */
export function wordErrorRate(reference: string, hypothesis: string): number | null {
  const ref = referenceWords(reference).slice(0, MAX_REFERENCE_WORDS);
  if (ref.length === 0) return null;
  const hyp = referenceWords(hypothesis).slice(0, MAX_REFERENCE_WORDS * 2);
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ref.length; i += 1) {
    const cur = new Array<number>(hyp.length + 1);
    cur[0] = i;
    for (let j = 1; j <= hyp.length; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  return (prev[hyp.length] ?? 0) / ref.length;
}

/** Turns the picked paths into runnable candidates, refusing any path the picker could not have offered. */
export function compareCandidates(
  config: SpeechConfig,
  picked: readonly string[],
  models: readonly SpeechModelFile[],
): { candidates: CompareCandidate[]; unknown: string[] } {
  const unique = [...new Set(picked)].slice(0, MAX_COMPARE_MODELS);
  const candidates: CompareCandidate[] = [];
  const unknown: string[] = [];
  for (const p of unique) {
    if (config.whisperModel && p === config.whisperModel) {
      const transcriber = new WhisperCppTranscriber({ ...config, whisperModel: p });
      candidates.push({ path: p, label: `${transcriber.name} (WHISPER_MODEL)`, family: "whisper", transcriber, preload: false });
      continue;
    }
    const model = models.find((m) => m.path === p);
    if (!model) {
      unknown.push(p);
      continue;
    }
    candidates.push({ path: p, label: model.label, family: model.family, transcriber: new TranscribeCppTranscriber(model, config.ffmpeg), preload: true });
  }
  return { candidates, unknown };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; seconds: number }> {
  const started = process.hrtime.bigint();
  const value = await fn();
  return { value, seconds: Number(process.hrtime.bigint() - started) / 1e9 };
}

export interface CompareOptions {
  clipSeconds: CompareClipSeconds;
  reference: string | null;
  /** Called as each model finishes, so the page can show results as they come. */
  onResult: (result: CompareResult) => void | Promise<void>;
  /** Stops before the next model when the person leaves the page. */
  signal?: AbortSignal;
  /** For tests: replaces ffmpeg's clip cut. */
  cutClip?: (input: string, output: string, seconds: number) => Promise<void>;
  preload?: (modelPath: string) => Promise<number>;
}

async function ffmpegCut(ffmpeg: string, input: string, output: string, seconds: number): Promise<void> {
  await run(ffmpeg, ["-nostdin", "-loglevel", "error", "-y", "-i", input, "-t", String(seconds), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", output], {
    timeout: 120_000,
  });
}

/**
 * Writes the upload to the private temp folder, cuts the first clipSeconds,
 * and runs each candidate on that clip in turn. Unloads the last model at the
 * end, so the next practice answer loads the model picked for it.
 */
export async function compareSpeechModels(
  config: SpeechConfig,
  audio: { bytes: Buffer; extension: string },
  candidates: readonly CompareCandidate[],
  opts: CompareOptions,
): Promise<void> {
  if (!/^\.[a-z0-9]{1,8}$/i.test(audio.extension)) throw new RangeError("extension must look like .wav");
  const cut = opts.cutClip ?? ((i: string, o: string, s: number) => ffmpegCut(config.ffmpeg, i, o, s));
  const preload = opts.preload ?? preloadModel;
  try {
    await withTempDir(config.dataDir, async (dir) => {
      const original = path.join(dir, `upload${audio.extension}`);
      await fs.writeFile(original, audio.bytes, { mode: 0o600 });
      const clip = path.join(dir, "clip.wav");
      await cut(original, clip, opts.clipSeconds);
      await fs.rm(original, { force: true });

      for (const [index, c] of candidates.entries()) {
        if (opts.signal?.aborted) return;
        const base = { path: c.path, label: c.label, familyLabel: FAMILY_LABELS[c.family] };
        try {
          const loadSeconds = c.preload ? await preload(c.path) : null;
          const work = path.join(dir, `run-${index}`);
          await fs.mkdir(work, { mode: 0o700 });
          const { value, seconds } = await timed(() => c.transcriber.transcribe(clip, work));
          await fs.rm(work, { recursive: true, force: true });
          await opts.onResult({
            ...base,
            ok: true,
            text: value.text,
            wordCount: referenceWords(value.text).length,
            audioSeconds: value.audioSeconds,
            loadSeconds,
            transcribeSeconds: seconds,
            speed: seconds > 0 && value.audioSeconds > 0 ? value.audioSeconds / seconds : null,
            timing: value.timing,
            fillers: value.delivery ? value.delivery.hesitationCount + value.delivery.phraseFillerCount : null,
            longPauses: value.delivery ? value.delivery.longPauses : null,
            wordErrorRate: opts.reference ? wordErrorRate(opts.reference, value.text) : null,
          });
        } catch (err) {
          await opts.onResult({ ...base, ok: false, error: errorDetail(err) });
        }
      }
    });
  } finally {
    await unloadModel();
  }
}
