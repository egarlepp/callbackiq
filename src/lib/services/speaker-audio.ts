import { eq } from "drizzle-orm";
import type { UnlockedContext } from "../app/runtime";
import { sourceDocuments, type SpeakerLevelFit, type SpeakerVoiceFit } from "../db/schema";
import { fitVoices, MIN_VOICE_AGREEMENT, wordVoices } from "../ingest/speaker-audio";
import { frameLevels, MAX_CLIP_MS, recordingClip, recordingFrameLevels, recordingSamples } from "../speech/loudness";
import { separateVoices, VoiceModelError } from "../speech/voices";
import { withPlaintextFile, withTempDir } from "../vault/temp";
import { speakerAudioFrom } from "./recording-import";
import { transcriptRecording } from "./transcript-times";

/*
 * Measuring how loud each word is in a transcript's stored recording, for a
 * recording imported before the import measured it. The recording is
 * decoded on this computer and only one number per word is kept. It needs
 * the words' times, which the import (or "Get times from the recording")
 * saved. Nothing leaves the computer.
 */

export type SpeakerAudioErrorCode = "NOT_FOUND" | "NO_RECORDING" | "NO_TIMES" | "MEASURE_FAILED" | "CHANGED" | "VOICES_FAILED";

const MESSAGES: Record<SpeakerAudioErrorCode, string> = {
  NOT_FOUND: "That source no longer exists.",
  NO_RECORDING: "This transcript has no recording stored to measure.",
  NO_TIMES: "Get times from the recording first, so each word can be found in it.",
  MEASURE_FAILED: "The recording could not be read. Check that ffmpeg is installed (Settings, Speech).",
  CHANGED: "The transcript was undone or replaced while the recording was read. Try again.",
  VOICES_FAILED: "The voices could not be separated. Check Settings, Speech, Voice separation.",
};

export class SpeakerAudioError extends Error {
  readonly code: SpeakerAudioErrorCode;
  constructor(code: SpeakerAudioErrorCode, options?: { cause?: unknown }) {
    super(MESSAGES[code], options);
    this.name = "SpeakerAudioError";
    this.code = code;
  }
}

/** Measures each word's loudness in the stored recording and saves it. Returns how the levels split. */
export async function measureSpeakerAudio(
  ctx: UnlockedContext,
  dataDir: string,
  ffmpeg: string,
  docId: string,
): Promise<SpeakerLevelFit> {
  const { db } = ctx.database;
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc) throw new SpeakerAudioError("NOT_FOUND");
  const recording = transcriptRecording(db, docId);
  if (!recording) throw new SpeakerAudioError("NO_RECORDING");
  const wordTimes = doc.wordTimes;
  if (!wordTimes?.length) throw new SpeakerAudioError("NO_TIMES");
  let frames: Float32Array;
  try {
    frames = await withTempDir(dataDir, (workDir) =>
      withPlaintextFile(ctx.files, dataDir, recording.fileId, recording.extension, (plain) =>
        recordingFrameLevels(ffmpeg, plain, workDir),
      ),
    );
  } catch (cause) {
    throw new SpeakerAudioError("MEASURE_FAILED", { cause });
  }
  const audio = speakerAudioFrom(frames, wordTimes);
  if (!audio) throw new SpeakerAudioError("MEASURE_FAILED");
  // The times may have been replaced while the recording was read.
  const now = db.select({ wordTimes: sourceDocuments.wordTimes }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!now || now.wordTimes?.length !== wordTimes.length) throw new SpeakerAudioError("CHANGED");
  db.update(sourceDocuments).set({ speakerAudio: audio }).where(eq(sourceDocuments.id, docId)).run();
  return audio.fit;
}

/**
 * Separates the two voices in the stored recording (on this computer, in a
 * worker thread; about ten minutes for an hour of audio) and saves each
 * word's voice next to its loudness, measuring the loudness too when it
 * wasn't yet. Returns how the voices line up with the loudness.
 */
export async function separateTranscriptVoices(
  ctx: UnlockedContext,
  dataDir: string,
  ffmpeg: string,
  docId: string,
): Promise<SpeakerVoiceFit> {
  const { db } = ctx.database;
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc) throw new SpeakerAudioError("NOT_FOUND");
  const recording = transcriptRecording(db, docId);
  if (!recording) throw new SpeakerAudioError("NO_RECORDING");
  const wordTimes = doc.wordTimes;
  if (!wordTimes?.length) throw new SpeakerAudioError("NO_TIMES");
  let pcm: Float32Array;
  try {
    pcm = await withTempDir(dataDir, (workDir) =>
      withPlaintextFile(ctx.files, dataDir, recording.fileId, recording.extension, (plain) => recordingSamples(ffmpeg, plain, workDir)),
    );
  } catch (cause) {
    throw new SpeakerAudioError("MEASURE_FAILED", { cause });
  }
  const measured = doc.speakerAudio?.levels.length === wordTimes.length ? doc.speakerAudio : speakerAudioFrom(frameLevels(pcm), wordTimes);
  if (!measured) throw new SpeakerAudioError("MEASURE_FAILED");
  let segments;
  try {
    segments = await separateVoices(dataDir, pcm);
  } catch (cause) {
    if (cause instanceof VoiceModelError) throw cause;
    throw new SpeakerAudioError("VOICES_FAILED", { cause });
  }
  const voices = wordVoices(segments, wordTimes);
  const voiceFit = fitVoices(voices, measured.levels, measured.fit);
  const now = db.select({ wordTimes: sourceDocuments.wordTimes }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!now || now.wordTimes?.length !== wordTimes.length) throw new SpeakerAudioError("CHANGED");
  db.update(sourceDocuments).set({ speakerAudio: { ...measured, voices, voiceFit } }).where(eq(sourceDocuments.id, docId)).run();
  return voiceFit;
}

/** One line on voices that can't be used, for the run's outcome. */
export function voicesNotUsableMessage(fit: SpeakerVoiceFit): string {
  if (fit.agreement !== null && fit.agreement < MIN_VOICE_AGREEMENT)
    return `The two voices found don't line up with who is louder (they agree on ${Math.round(fit.agreement * 100)}% of words), so they weren't used. The speakers stay as the loudness labeled them.`;
  return `Only one voice was found clearly (${Math.round(fit.shares[0] * 100)}% and ${Math.round(fit.shares[1] * 100)}% of the words), so the voices weren't used. Label the speakers with Claude or by hand.`;
}

/** One line on a fit that can't tell the speakers apart, for the run's outcome. */
export function notSeparableMessage(fit: SpeakerLevelFit): string {
  return `The recording's two sides are too close in loudness to tell apart (${Math.round(fit.gapDb)} dB apart; at least 10 is needed). That usually means it was recorded by the meeting service rather than on your computer. Label the speakers with Claude or by hand.`;
}

/** A line's clip starts this long before the line, so its first word isn't cut. */
export const CLIP_LEAD_MS = 1_000;
/** And runs this long, enough for a short reply and a little after. */
export const CLIP_LENGTH_MS = 5_000;

/**
 * A few seconds of a transcript's stored recording around `atMs`, as WAV,
 * for checking who said a line. Decoded on this computer; the plaintext is
 * deleted before this returns. Null when the transcript has no recording.
 */
export async function transcriptClip(
  ctx: UnlockedContext,
  dataDir: string,
  ffmpeg: string,
  docId: string,
  atMs: number,
  lengthMs = CLIP_LENGTH_MS,
): Promise<Buffer | null> {
  const recording = transcriptRecording(ctx.database.db, docId);
  if (!recording) return null;
  const from = Math.max(0, atMs - CLIP_LEAD_MS);
  const length = Math.min(MAX_CLIP_MS, Math.max(1_000, lengthMs));
  return withTempDir(dataDir, (workDir) =>
    withPlaintextFile(ctx.files, dataDir, recording.fileId, recording.extension, (plain) =>
      recordingClip(ffmpeg, plain, workDir, from, length),
    ),
  );
}
