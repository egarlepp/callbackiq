/**
 * Checks a local speech model end to end on this computer:
 *
 *   npm run speech:smoke -- --audio path/to/answer.m4a [--model path/to/model.gguf]
 *
 * Lists the models CallbackIQ can find (Handy's folder, the Hugging Face cache,
 * data/models, SPEECH_MODEL_DIRS), then transcribes the audio with --model or
 * the automatic choice. Needs ffmpeg. Intermediate audio goes in a private temp
 * folder that is deleted afterwards. Reads .env.local like the app does.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../src/lib/config";
import { createTranscriber, transcriberStatus } from "../src/lib/speech/adapter";
import { FAMILY_LABELS, SOURCE_LABELS, discoverSpeechModels } from "../src/lib/speech/catalog";
import { inspectModel } from "../src/lib/speech/transcribe-cpp";
import { fail, loadEnv, out } from "./_shared";

const { values } = parseArgs({ options: { audio: { type: "string" }, model: { type: "string" } } });
if (!values.audio) fail("Usage: npm run speech:smoke -- --audio <file> [--model <model file>]");

loadEnv();
const config = loadConfig();
const models = await discoverSpeechModels({ dataDir: config.speech.dataDir, extraDirs: config.speech.extraModelDirs });
out(`Found ${models.length} model file(s):`);
for (const m of models) out(`  [${FAMILY_LABELS[m.family]}] ${m.label} · ${Math.round(m.sizeBytes / 1048576)} MB · ${SOURCE_LABELS[m.source]}\n      ${m.path}`);

const picked = values.model ? path.resolve(values.model) : null;
if (picked && !models.some((m) => m.path === picked) && picked !== config.speech.whisperModel) {
  fail(`${picked} is not in the list above. Put it in ${path.join(config.speech.dataDir, "models")} or a SPEECH_MODEL_DIRS folder.`);
}
const status = await transcriberStatus(config.speech, picked, models);
if (!status.ready) fail("No usable model. Download Parakeet in Handy (Models), or put a model file in data/models.");
if (status.engine.kind === "transcribe-cpp") {
  const info = await inspectModel(status.engine.model.path);
  out(`\nModel header: arch ${info.arch}, variant ${info.variant}, speech-to-text ${info.isAsr ? "yes" : "NO"}, timings ${info.maxTimestampKind}`);
}
out(`Using ${status.name}\n`);

const transcriber = await createTranscriber(config.speech, picked);
if (!transcriber) fail("No usable model.");
const workDir = mkdtempSync(path.join(os.tmpdir(), "callbackiq-speech-"));
try {
  const started = process.hrtime.bigint();
  const t = await transcriber.transcribe(path.resolve(values.audio), workDir);
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  const rtf = t.audioSeconds > 0 ? seconds / t.audioSeconds : Number.POSITIVE_INFINITY;
  out(`Audio: ${t.audioSeconds.toFixed(1)} s · took ${seconds.toFixed(1)} s (includes model load) · real-time factor ${rtf.toFixed(2)}`);
  out(`Timing detail: ${t.timing}`);
  if (t.delivery) {
    const d = t.delivery;
    out(`Words: ${d.wordCount} · ${d.wordsPerMinute.toFixed(0)} per minute · pauses over 2 s: ${d.longPauses ?? "not measured"}`);
    out(`Fillers: ${d.hesitationCount} um/uh-type, ${d.phraseFillerCount} phrase-type · ${d.fillersPerMinute.toFixed(1)} per minute`);
  }
  out("\nCompare the transcript with what you said:\n");
  out(t.text);
  process.exitCode = t.text.trim() ? 0 : 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
