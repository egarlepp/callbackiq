import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

/*
 * How loud each word of a recording is. A call recorded on the user's own
 * computer has their microphone much louder than the other side of the call,
 * so loudness alone tells the two apart for most words (see
 * ingest/speaker-audio.ts). Everything here runs on this computer: ffmpeg
 * decodes the audio to raw samples in the private work folder, and only one
 * number per word is kept.
 */

const run = promisify(execFile);

export const SAMPLE_RATE = 16_000;
/** Loudness is measured over 10 ms frames. */
export const FRAME_MS = 10;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;
/** Quieter than this is silence; also the floor for an empty frame. */
export const SILENCE_DB = -100;
/** A word is measured up to the next word's start, at most this long... */
const WORD_WINDOW_MS = 600;
/** ...and at least this long, so a word timed at a single instant still has frames to measure. */
const MIN_WINDOW_MS = 80;
/** The level of a word is this percentile of its frames: its louder part, so pauses inside it don't drag it down. */
const WORD_PERCENTILE = 0.75;

/** Loudness in dB (full scale) of each 10 ms frame of 16 kHz mono samples. */
export function frameLevels(pcm: Float32Array): Float32Array {
  const frames = Math.floor(pcm.length / FRAME_SAMPLES);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    const from = f * FRAME_SAMPLES;
    for (let i = from; i < from + FRAME_SAMPLES; i += 1) {
      const v = pcm[i] ?? 0;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / FRAME_SAMPLES);
    out[f] = rms > 0 ? Math.max(SILENCE_DB, 20 * Math.log10(rms)) : SILENCE_DB;
  }
  return out;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[at] ?? SILENCE_DB;
}

/**
 * The level of each word, in dB rounded to a tenth, from frame levels and
 * each word's start time in ms. A word runs to the next word's start, capped
 * at 600 ms. Words past the end of the audio get the silence floor.
 */
export function wordLevels(frames: Float32Array, startsMs: readonly number[]): number[] {
  return startsMs.map((start, i) => {
    const next = startsMs[i + 1];
    const end = Math.max(start + MIN_WINDOW_MS, Math.min(start + WORD_WINDOW_MS, next ?? start + WORD_WINDOW_MS));
    const from = Math.max(0, Math.floor(start / FRAME_MS));
    const to = Math.min(frames.length, Math.ceil(end / FRAME_MS));
    if (to <= from) return SILENCE_DB;
    const window: number[] = [];
    for (let f = from; f < to; f += 1) window.push(frames[f] ?? SILENCE_DB);
    return Math.round(percentile(window, WORD_PERCENTILE) * 10) / 10;
  });
}

/**
 * Decodes a recording to 16 kHz mono samples with ffmpeg inside `workDir`.
 * The raw file is deleted before this returns, whether it succeeds or not.
 */
export async function recordingSamples(ffmpeg: string, audioPath: string, workDir: string): Promise<Float32Array> {
  const raw = path.join(workDir, "audio-16k.f32");
  try {
    await run(ffmpeg, ["-nostdin", "-loglevel", "error", "-y", "-i", audioPath, "-ar", String(SAMPLE_RATE), "-ac", "1", "-f", "f32le", "-c:a", "pcm_f32le", raw]);
    const bytes = await fs.readFile(raw);
    const usable = bytes.byteLength - (bytes.byteLength % 4);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + usable));
  } finally {
    await fs.rm(raw, { force: true });
  }
}

/** The level of each 10 ms frame of a recording, decoded as in recordingSamples. */
export async function recordingFrameLevels(ffmpeg: string, audioPath: string, workDir: string): Promise<Float32Array> {
  return frameLevels(await recordingSamples(ffmpeg, audioPath, workDir));
}

/** A clip is at most this long, so a request can't make the server decode a whole recording. */
export const MAX_CLIP_MS = 10_000;

/**
 * A short piece of a recording as 16 kHz mono WAV, decoded by ffmpeg inside
 * `workDir`, for playing back one line of a transcript. The file is deleted
 * before this returns.
 */
export async function recordingClip(ffmpeg: string, audioPath: string, workDir: string, fromMs: number, lengthMs: number): Promise<Buffer> {
  const from = Math.max(0, Math.floor(fromMs));
  const length = Math.min(MAX_CLIP_MS, Math.max(100, Math.floor(lengthMs)));
  const wav = path.join(workDir, "clip.wav");
  try {
    await run(ffmpeg, [
      "-nostdin", "-loglevel", "error", "-y",
      "-ss", (from / 1000).toFixed(3), "-t", (length / 1000).toFixed(3),
      "-i", audioPath, "-ar", String(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", wav,
    ]);
    return await fs.readFile(wav);
  } finally {
    await fs.rm(wav, { force: true });
  }
}
