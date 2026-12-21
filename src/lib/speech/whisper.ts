import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const run = promisify(execFile);

export interface TimedWord {
  word: string;
  startMs: number;
  endMs: number;
}

/**
 * Whisper tends to drop "um" and "uh". Priming it with a filler-heavy prompt
 * makes it keep more of them; the counts are still approximate.
 */
export const FILLER_PRIMING_PROMPT = "Umm, let me think, uh, like, hmm. Okay, so, you know, I, uh, I think that's it.";

/** Whisper reads only the end of a long prompt; the names stay well inside that. */
const MAX_PROMPT_CHARS = 400;

/**
 * The prompt Whisper is primed with: the filler-heavy line, then names and
 * words the recording is likely to hold (the company, the interviewers, the
 * user's word fixes), so Whisper spells them the way the user does.
 */
export function whisperPrompt(vocabulary: readonly string[] = []): string {
  const words = vocabulary.map((w) => w.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!words.length) return FILLER_PRIMING_PROMPT;
  let names = "";
  for (const w of words) {
    const next = names ? `${names}, ${w}` : w;
    if (FILLER_PRIMING_PROMPT.length + next.length + 2 > MAX_PROMPT_CHARS) break;
    names = next;
  }
  return names ? `${FILLER_PRIMING_PROMPT} ${names}.` : FILLER_PRIMING_PROMPT;
}

const whisperJsonSchema = z.object({
  transcription: z.array(
    z.object({
      tokens: z
        .array(
          z.object({
            text: z.string(),
            offsets: z.object({ from: z.number(), to: z.number() }),
          }),
        )
        .default([]),
    }),
  ),
});

/** Turns whisper.cpp `-ojf` output into words with millisecond timings. Sub-word tokens are merged. */
export function parseWhisperJson(raw: unknown): TimedWord[] {
  const parsed = whisperJsonSchema.parse(raw);
  const words: TimedWord[] = [];
  for (const segment of parsed.transcription) {
    for (const token of segment.tokens) {
      if (/^\s*\[.*\]\s*$/.test(token.text) || token.text.trim() === "") continue; // [_BEG_], [BLANK_AUDIO]
      const startsWord = /^\s/.test(token.text) || words.length === 0;
      const text = token.text.trim();
      const last = words.at(-1);
      if (!startsWord && last) {
        last.word += text;
        last.endMs = token.offsets.to;
      } else {
        words.push({ word: text, startMs: token.offsets.from, endMs: token.offsets.to });
      }
    }
  }
  return words;
}

const HESITATIONS = new Set(["um", "umm", "uh", "uhh", "er", "erm", "ah", "hmm", "mm"]);
// "kind of" and "sort of" are counted as hedges in Delivery facts (src/lib/text/delivery-facts.ts), not as fillers.
const PHRASES: string[][] = [["you", "know"], ["i", "mean"]];

function normalize(word: string): string {
  return word.toLowerCase().replace(/[^a-z']/g, "");
}

export interface DeliveryAnalysis {
  wordCount: number;
  durationSeconds: number;
  wordsPerMinute: number;
  /** "um", "uh" and similar. Usually undercounted by whisper. */
  hesitationCount: number;
  /** "you know", "I mean", "like". Overcounts legitimate uses. */
  phraseFillerCount: number;
  fillersPerMinute: number;
  /** Gaps between words longer than 2 seconds. */
  longPauses: number;
}

export function analyzeDelivery(words: readonly TimedWord[], durationSeconds: number): DeliveryAnalysis {
  if (!(durationSeconds > 0)) throw new RangeError("durationSeconds must be positive");
  const norm = words.map((w) => normalize(w.word)).filter((w) => w.length > 0);
  let hesitationCount = 0;
  let phraseFillerCount = 0;
  for (let i = 0; i < norm.length; i += 1) {
    const w = norm[i] ?? "";
    if (HESITATIONS.has(w)) hesitationCount += 1;
    else if (w === "like") phraseFillerCount += 1;
    else if (PHRASES.some(([a, b]) => w === a && norm[i + 1] === b)) phraseFillerCount += 1;
  }
  let longPauses = 0;
  for (let i = 1; i < words.length; i += 1) {
    const prev = words[i - 1];
    const cur = words[i];
    if (prev && cur && cur.startMs - prev.endMs > 2000) longPauses += 1;
  }
  const minutes = durationSeconds / 60;
  return {
    wordCount: norm.length,
    durationSeconds,
    wordsPerMinute: norm.length / minutes,
    hesitationCount,
    phraseFillerCount,
    fillersPerMinute: (hesitationCount + phraseFillerCount) / minutes,
    longPauses,
  };
}

export interface WhisperOptions {
  /** Path to the whisper.cpp CLI (`whisper-cli`). */
  binary: string;
  /** Path to a ggml model file, for example ggml-small.en.bin. */
  model: string;
  /** Private folder for intermediate files; the caller deletes it. */
  workDir: string;
  ffmpeg?: string;
  threads?: number;
  /** The prompt to prime Whisper with (see whisperPrompt). Default: the filler line alone. */
  prompt?: string;
}

export interface WhisperRun {
  words: TimedWord[];
  text: string;
  audioSeconds: number;
  transcribeSeconds: number;
  /** transcribeSeconds / audioSeconds. Below 1 means faster than real time. */
  realTimeFactor: number;
}

/**
 * Converts audio to 16 kHz mono WAV with ffmpeg, then runs whisper.cpp with
 * full JSON output. Every intermediate file stays inside `workDir`.
 */
export async function transcribe(audioPath: string, opts: WhisperOptions): Promise<WhisperRun> {
  const wav = path.join(opts.workDir, "input-16k.wav");
  const outBase = path.join(opts.workDir, "whisper-out");
  await run(opts.ffmpeg ?? "ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-i", audioPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
  const { size } = await fs.stat(wav);
  const audioSeconds = Math.max(0, size - 44) / (16000 * 2);

  const started = process.hrtime.bigint();
  await run(
    opts.binary,
    ["-m", opts.model, "-f", wav, "-l", "en", "-ojf", "-of", outBase, "-np", "-t", String(opts.threads ?? 4), "--prompt", opts.prompt ?? FILLER_PRIMING_PROMPT],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const transcribeSeconds = Number(process.hrtime.bigint() - started) / 1e9;

  const words = parseWhisperJson(JSON.parse(await fs.readFile(`${outBase}.json`, "utf8")));
  return {
    words,
    text: words.map((w) => w.word).join(" "),
    audioSeconds,
    transcribeSeconds,
    realTimeFactor: audioSeconds > 0 ? transcribeSeconds / audioSeconds : Number.POSITIVE_INFINITY,
  };
}
