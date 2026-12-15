/**
 * Phase 0 check 3: is whisper.cpp fast enough, and does it keep filler words?
 *
 *   npm run spike:whisper -- --audio path/to/answer.m4a --model path/to/ggml-small.en.bin [--binary whisper-cli]
 *
 * Needs ffmpeg and whisper.cpp installed (see README). Gate: transcription runs
 * faster than real time (real-time factor below 1). Intermediate audio files go
 * in a private temp folder that is deleted afterwards.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { analyzeDelivery, transcribe } from "../src/lib/speech/whisper";
import { fail, out } from "./_shared";

const { values } = parseArgs({
  options: {
    audio: { type: "string" },
    model: { type: "string" },
    binary: { type: "string", default: "whisper-cli" },
    threads: { type: "string", default: "4" },
  },
});
if (!values.audio || !values.model) fail("Usage: npm run spike:whisper -- --audio <file> --model <ggml model> [--binary whisper-cli]");

const workDir = mkdtempSync(path.join(os.tmpdir(), "callbackiq-whisper-"));
try {
  const result = await transcribe(values.audio, {
    binary: values.binary,
    model: values.model,
    workDir,
    threads: Number(values.threads),
  });
  const delivery = analyzeDelivery(result.words, result.audioSeconds);
  out(`Audio: ${result.audioSeconds.toFixed(1)} s · transcription: ${result.transcribeSeconds.toFixed(1)} s · real-time factor ${result.realTimeFactor.toFixed(2)} (gate: below 1)`);
  out(`Words: ${delivery.wordCount} · ${delivery.wordsPerMinute.toFixed(0)} words per minute · pauses over 2 s: ${delivery.longPauses}`);
  out(`Fillers: ${delivery.hesitationCount} um/uh-type, ${delivery.phraseFillerCount} phrase-type ("like", "you know") · ${delivery.fillersPerMinute.toFixed(1)} per minute`);
  out("\nCompare the transcript with what you said, especially the fillers:\n");
  out(result.text);
  out(result.realTimeFactor < 1 ? "\nPASS" : "\nBELOW GATE");
  process.exitCode = result.realTimeFactor < 1 ? 0 : 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
