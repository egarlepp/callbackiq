import { eq } from "drizzle-orm";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import { encryptedFiles, sourceDocuments } from "../db/schema";
import { alignWordTimes, timedWords, timeParts } from "../ingest/transcript-times";
import type { SpeechTranscriber } from "../speech/adapter";
import { withPlaintextFile, withTempDir } from "../vault/temp";
import { audioExtension } from "./practice";

/*
 * Times for a transcript that was imported from a recording before times were
 * kept: the stored recording is transcribed again on this computer, only to
 * learn when each word was said. The transcript's own words are kept; the new
 * run's words are only lined up with them. Nothing leaves the computer.
 */

export type TranscriptTimesErrorCode =
  | "NOT_FOUND"
  | "NO_RECORDING"
  | "NO_TRANSCRIBER"
  | "TRANSCRIPTION_FAILED"
  | "NO_TIMINGS"
  | "NO_MATCH"
  | "CHANGED";

const MESSAGES: Record<TranscriptTimesErrorCode, string> = {
  NOT_FOUND: "That source no longer exists.",
  NO_RECORDING: "Times come from a recording, and this transcript has none stored.",
  NO_TRANSCRIBER: "Getting times needs a local speech model. Pick one under Settings, Speech.",
  TRANSCRIPTION_FAILED:
    "The recording could not be transcribed. Check that ffmpeg is installed and the speech model in Settings works.",
  NO_TIMINGS:
    "The speech model in Settings gives no word times (Qwen3-ASR doesn't). Pick Parakeet or Whisper under Settings, Speech, and try again.",
  NO_MATCH: "The recording's words don't match this transcript closely enough to time it.",
  CHANGED: "The transcript was undone or replaced while the recording was read. Try again.",
};

export class TranscriptTimesError extends Error {
  readonly code: TranscriptTimesErrorCode;
  constructor(code: TranscriptTimesErrorCode, options?: { cause?: unknown }) {
    super(MESSAGES[code], options);
    this.name = "TranscriptTimesError";
    this.code = code;
  }
}

/** The stored recording of a transcript, when it has one. */
export function transcriptRecording(
  db: AppDatabase,
  docId: string,
): { fileId: string; extension: string } | null {
  const row = db
    .select({
      kind: sourceDocuments.kind,
      format: sourceDocuments.format,
      fileId: sourceDocuments.fileId,
      mimeType: encryptedFiles.mimeType,
      name: encryptedFiles.originalName,
    })
    .from(sourceDocuments)
    .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
    .where(eq(sourceDocuments.id, docId))
    .get();
  if (!row || row.kind !== "transcript" || row.format !== "audio" || !row.fileId) return null;
  const extension = audioExtension(row.mimeType ?? "", row.name ?? "");
  return extension ? { fileId: row.fileId, extension } : null;
}

const baseText = (doc: { originalText: string | null; parsedText: string | null }) =>
  (doc.originalText ?? doc.parsedText ?? "").trim();

/** Saves word times for the text as imported, and puts them on the speaker parts. Returns how many parts got a time. */
export function saveWordTimes(db: AppDatabase, docId: string, base: string, wordTimes: number[]): number {
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc) throw new TranscriptTimesError("NOT_FOUND");
  if (baseText(doc) !== base) throw new TranscriptTimesError("CHANGED");
  const speakers = doc.speakers ? timeParts(doc.speakers, timedWords(base, wordTimes)) : null;
  db.update(sourceDocuments)
    .set({ wordTimes, ...(speakers ? { speakers } : {}) })
    .where(eq(sourceDocuments.id, docId))
    .run();
  return speakers ? speakers.parts.filter((p) => typeof p.startMs === "number").length : 0;
}

/** Reads the stored recording again for word times and saves them. Returns how many speaker parts got a time. */
export async function timeTranscriptFromRecording(
  ctx: UnlockedContext,
  dataDir: string,
  transcriber: SpeechTranscriber | null,
  docId: string,
): Promise<number> {
  const { db } = ctx.database;
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc) throw new TranscriptTimesError("NOT_FOUND");
  const recording = transcriptRecording(db, docId);
  if (!recording) throw new TranscriptTimesError("NO_RECORDING");
  if (!transcriber) throw new TranscriptTimesError("NO_TRANSCRIBER");
  const base = baseText(doc);
  let run;
  try {
    run = await withTempDir(dataDir, (workDir) =>
      withPlaintextFile(ctx.files, dataDir, recording.fileId, recording.extension, (plain) =>
        transcriber.transcribe(plain, workDir),
      ),
    );
  } catch (cause) {
    throw new TranscriptTimesError("TRANSCRIPTION_FAILED", { cause });
  }
  if (!run.words.length) throw new TranscriptTimesError("NO_TIMINGS");
  const wordTimes = alignWordTimes(base.split(/\s+/).filter(Boolean), run.words);
  if (!wordTimes) throw new TranscriptTimesError("NO_MATCH");
  return saveWordTimes(db, docId, base, wordTimes);
}
