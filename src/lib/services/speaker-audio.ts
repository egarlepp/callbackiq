import { eq } from "drizzle-orm";
import type { UnlockedContext } from "../app/runtime";
import { sourceDocuments, type SpeakerLevelFit } from "../db/schema";
import { recordingFrameLevels } from "../speech/loudness";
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

export type SpeakerAudioErrorCode = "NOT_FOUND" | "NO_RECORDING" | "NO_TIMES" | "MEASURE_FAILED" | "CHANGED";

const MESSAGES: Record<SpeakerAudioErrorCode, string> = {
  NOT_FOUND: "That source no longer exists.",
  NO_RECORDING: "This transcript has no recording stored to measure.",
  NO_TIMES: "Get times from the recording first, so each word can be found in it.",
  MEASURE_FAILED: "The recording could not be read. Check that ffmpeg is installed (Settings, Speech).",
  CHANGED: "The transcript was undone or replaced while the recording was read. Try again.",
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

/** One line on a fit that can't tell the speakers apart, for the run's outcome. */
export function notSeparableMessage(fit: SpeakerLevelFit): string {
  return `The recording's two sides are too close in loudness to tell apart (${Math.round(fit.gapDb)} dB apart; at least 10 is needed). That usually means it was recorded by the meeting service rather than on your computer. Label the speakers with Claude or by hand.`;
}
