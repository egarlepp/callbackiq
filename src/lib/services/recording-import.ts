import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import { companies, encryptedFiles, EXTRACT_OPTIONS, sourceDocuments } from "../db/schema";
import type { SpeechTranscriber } from "../speech/adapter";
import type { TimedWord } from "../speech/whisper";
import { withPlaintextFile, withTempDir } from "../vault/temp";
import { audioExtension } from "./practice";
import { checkInterviewLink, fileUnderInterview, interviewerHints, newInterviewSchema, panelSchema } from "./interview-link";
import { resolveJobLink } from "./sources";
import { PARAGRAPH_MAX_WORDS, PARAGRAPH_TARGET_WORDS, tidyParagraphs } from "../ingest/transcript-speakers";
import { alignWordTimes } from "../ingest/transcript-times";
import { fitLevels } from "../ingest/speaker-audio";
import type { SpeakerAudio } from "../db/schema";
import { recordingFrameLevels, wordLevels } from "../speech/loudness";
import { fixText, fixWords } from "../ingest/word-fixes";
import { activeFixes, companyForImport, vocabulary } from "./word-fixes";
import { eq } from "drizzle-orm";

/*
 * Importing a whole recorded interview: the audio is encrypted on arrival,
 * transcribed on this computer, and the transcript becomes an ordinary
 * transcript source. The loudness of each word is measured too (also on this
 * computer), so speaker labels can tell the user's own voice from the other
 * side of the call. The user's word fixes (words the engine keeps getting
 * wrong) are put in as the words come back, and their correct spellings are
 * offered to Whisper models up front. Question extraction and the review screen then split it
 * into questions and answers, as for a typed transcript. Nothing leaves the
 * computer until the user asks for extraction.
 */

/** About two hours of compressed speech. */
export const MAX_RECORDING_BYTES = 300 * 1024 * 1024;
/** A silence this long starts a new paragraph, which helps extraction tell turns apart. */
export const TURN_GAP_MS = 1_500;
/** A shorter pause after a sentence end also starts one: that is usually the other person answering. */
export const SENTENCE_GAP_MS = 700;

export type RecordingImportErrorCode = "NO_TRANSCRIBER" | "AUDIO_TYPE" | "AUDIO_EMPTY" | "AUDIO_TOO_LARGE" | "TRANSCRIPTION_FAILED" | "EMPTY_TRANSCRIPT";

const MESSAGES: Record<RecordingImportErrorCode, string> = {
  NO_TRANSCRIBER: "Importing a recording needs a local speech model. Pick one under Settings, Speech.",
  AUDIO_TYPE: "Upload an audio file (.m4a, .mp3, .wav, .webm, .ogg or .flac).",
  AUDIO_EMPTY: "That recording is empty.",
  AUDIO_TOO_LARGE: "That recording is over 300 MB. Export it at a lower bitrate, or split it in two.",
  TRANSCRIPTION_FAILED: "Transcription failed. Check that ffmpeg is installed and the speech model in Settings works.",
  EMPTY_TRANSCRIPT: "No speech was found in that recording.",
};

export class RecordingImportError extends Error {
  readonly code: RecordingImportErrorCode;
  constructor(code: RecordingImportErrorCode, options?: { cause?: unknown }) {
    super(MESSAGES[code], options);
    this.name = "RecordingImportError";
    this.code = code;
  }
}

export const recordingMetaSchema = z.object({
  title: z.string().trim().min(1, "Give the recording a title").max(200),
  /** The job this recording belongs to; its company comes with it. */
  roleId: z.string().trim().min(1).max(64).nullable().default(null),
  /** The interview it is from; must be one of the job's interviews. */
  roundId: z.string().trim().min(1).max(64).nullable().default(null),
  /** A new interview to add to the job and file the recording under, instead of roundId. */
  newRound: newInterviewSchema.nullable().default(null),
  company: z.string().trim().max(120).nullable().default(null),
  role: z.string().trim().max(120).nullable().default(null),
  interviewDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker")
    .nullable(),
  interviewers: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  /** Who interviewed: added to the interview's panel when there is one, and always used as hints. */
  panel: panelSchema.default([]),
  /** Steps picked on the Import page to run with extraction later; kept only when it is tied to an interview. */
  extractPicks: z.array(z.enum(EXTRACT_OPTIONS)).nullable().default(null),
  consentConfirmed: z.literal(true, { error: "Confirm the interview was recorded with consent" }),
});
export type RecordingMeta = z.input<typeof recordingMetaSchema>;

/**
 * Joins timed words into short paragraphs. A new one starts at a long silence,
 * at a shorter pause after a sentence end, once a paragraph has passed about
 * 60 words and a sentence ends, and at 110 words whatever happens. Without
 * timings (Qwen3-ASR) the engine's own text is cut into short paragraphs at
 * sentence ends.
 */
export function paragraphsFromWords(words: readonly TimedWord[], fallback: string, gapMs = TURN_GAP_MS): string {
  if (words.length === 0) return tidyParagraphs(fallback).join("\n\n");
  const paragraphs: string[][] = [[]];
  let lastEnd: number | null = null;
  let lastToken = "";
  for (const w of words) {
    const token = w.word.trim();
    if (!token) continue;
    const current = paragraphs.at(-1) ?? [];
    const gap = lastEnd === null ? 0 : w.startMs - lastEnd;
    const sentenceEnded = /[.!?]["'”’)\]]*$/.test(lastToken);
    const breakHere =
      current.length > 0 &&
      (gap >= gapMs ||
        (sentenceEnded && gap >= SENTENCE_GAP_MS) ||
        (sentenceEnded && current.length >= PARAGRAPH_TARGET_WORDS) ||
        current.length >= PARAGRAPH_MAX_WORDS);
    if (breakHere) paragraphs.push([]);
    paragraphs.at(-1)?.push(token);
    lastEnd = w.endMs;
    lastToken = token;
  }
  const text = paragraphs
    .map((p) => p.join(" ").replace(/\s+([,.!?;:])/g, "$1"))
    .filter(Boolean)
    .join("\n\n");
  return text || fallback.trim();
}

/**
 * Each word's loudness, from the recording's 10 ms frame levels and the
 * words' start times. Null without times or frames.
 */
export function speakerAudioFrom(frames: Float32Array | null, wordTimes: readonly number[] | null): SpeakerAudio | null {
  if (!frames || !wordTimes?.length) return null;
  const levels = wordLevels(frames, wordTimes);
  return { method: "level", version: 1, levels, fit: fitLevels(levels) };
}

export interface RecordingOptions {
  /** ffmpeg, for measuring each word's loudness. Without it, or if measuring fails, the import goes ahead without. */
  ffmpeg?: string;
}

export interface RecordingInput {
  audio: Buffer;
  mimeType: string;
  fileName: string;
  meta: RecordingMeta;
}

export async function importRecording(
  ctx: UnlockedContext,
  dataDir: string,
  transcriber: SpeechTranscriber | null,
  input: RecordingInput,
  options: RecordingOptions = {},
): Promise<{ docId: string; audioSeconds: number }> {
  if (!transcriber) throw new RecordingImportError("NO_TRANSCRIBER");
  if (input.audio.length === 0) throw new RecordingImportError("AUDIO_EMPTY");
  if (input.audio.length > MAX_RECORDING_BYTES) throw new RecordingImportError("AUDIO_TOO_LARGE");
  const ext = audioExtension(input.mimeType, input.fileName);
  if (!ext) throw new RecordingImportError("AUDIO_TYPE");
  const meta = recordingMetaSchema.parse(input.meta);
  checkInterviewLink(ctx.database.db, meta.roleId, meta);

  const { db } = ctx.database;
  const companyId = companyForImport(db, meta);
  const companyName = companyId
    ? db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).get()?.name
    : meta.company;
  const hints = { vocabulary: vocabulary(db, companyId, [companyName, ...meta.interviewers, ...meta.panel.map((p) => p.name)]) };
  const fixes = activeFixes(db, companyId);

  const stored = await ctx.files.put(input.audio);
  try {
    let run;
    let frames: Float32Array | null = null;
    try {
      ({ run, frames } = await withTempDir(dataDir, (workDir) =>
        withPlaintextFile(ctx.files, dataDir, stored.id, ext, async (plain) => {
          const transcript = await transcriber.transcribe(plain, workDir, hints);
          // Loudness only helps speaker labels; a failure here never stops the import.
          const levels = options.ffmpeg ? await recordingFrameLevels(options.ffmpeg, plain, workDir).catch(() => null) : null;
          return { run: transcript, frames: levels };
        }),
      ));
    } catch (cause) {
      throw new RecordingImportError("TRANSCRIPTION_FAILED", { cause });
    }
    // The user's word fixes go in before the words become paragraphs; each new word keeps the times of the words it replaces.
    const fixedWords = fixWords(run.words, (w) => w.word, (word, span) => ({ word, startMs: span[0]?.startMs ?? 0, endMs: span.at(-1)?.endMs ?? 0 }), fixes);
    const fixedText = run.words.length ? { text: run.text, applied: [] } : fixText(run.text, fixes);
    const fixesApplied = run.words.length ? fixedWords.applied : fixedText.applied;
    const text = paragraphsFromWords(fixedWords.items, fixedText.text);
    const textWords = text.split(/\s+/).filter(Boolean);
    if (textWords.length < 20) throw new RecordingImportError("EMPTY_TRANSCRIPT");
    const wordTimes = fixedWords.items.length ? alignWordTimes(textWords, fixedWords.items) : null;
    const speakerAudio = speakerAudioFrom(frames, wordTimes);
    const docId = db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: `${meta.title.replace(/[^\w\- ]+/g, "").slice(0, 80) || "recording"}${ext}`,
          mimeType: input.mimeType.split(";")[0]?.trim() || "application/octet-stream",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      const { companyId, roleId } = resolveJobLink(tx, meta);
      const interview = fileUnderInterview(tx, { roleId, companyId }, meta);
      return tx
        .insert(sourceDocuments)
        .values({
          kind: "transcript",
          format: "audio",
          title: meta.title,
          fileId: stored.id,
          parsedText: text,
          wordTimes,
          speakerAudio,
          fixesApplied: fixesApplied.length ? fixesApplied : null,
          status: "pending",
          companyId,
          roleId,
          roundId: interview.roundId,
          interviewDate: meta.interviewDate ?? interview.date,
          consentConfirmed: meta.consentConfirmed,
          interviewerHints: interviewerHints(meta.interviewers, meta.panel),
          extractPlan: interview.roundId && meta.extractPicks ? { picks: meta.extractPicks, results: [] } : null,
        })
        .returning({ id: sourceDocuments.id })
        .get().id;
    });
    return { docId, audioSeconds: run.audioSeconds };
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}
