import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import {
  audioCanLabel,
  fitLevels,
  fitVoices,
  partsFromAudio,
  VOICE_EVIDENCE,
  voiceSides,
  wordSides,
  wordVoices,
} from "@/lib/ingest/speaker-audio";
import { importRecording } from "@/lib/services/recording-import";
import { separateTranscriptVoices } from "@/lib/services/speaker-audio";
import { canLabelFromAudio, labelTranscriptSpeakers } from "@/lib/services/speakers";
import type { SpeechTranscriber } from "@/lib/speech/adapter";
import { VOICE_MODELS, VoiceModelError, voiceModelStatus } from "@/lib/speech/voices";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

const wobble = (center: number, i: number) => center + ((i * 7) % 9) - 4;

describe("each word's voice", () => {
  it("takes the voice heard most over the word, and none where both talk at once or nobody does", () => {
    const segments = [
      { startMs: 0, endMs: 1000, voice: 0 },
      { startMs: 900, endMs: 2000, voice: 1 },
      { startMs: 2600, endMs: 2800, voice: 1 },
      { startMs: 2700, endMs: 2900, voice: 0 },
    ];
    // 0: voice 0; 500: mostly voice 0 (500..1000) with a little 1; 1400: voice 1; 2100: nothing; 2600: both.
    expect(wordVoices(segments, [0, 500, 1400, 2100, 2600])).toEqual([0, 0, 1, null, null]);
  });
});

describe("lining the voices up with the loudness", () => {
  const n = 120;
  const levels = Array.from({ length: n }, (_, i) => (i < 60 ? wobble(-22, i) : wobble(-42, i)));
  const fit = fitLevels(levels);

  it("calls the voice that falls in the loud group you, and measures how often they agree", () => {
    // Voice 1 is the loud side; four quiet words are heard as voice 1 too (quiet replies).
    const voices = levels.map((_, i) => (i < 60 || (i >= 80 && i < 84) ? 1 : 0)) as (0 | 1)[];
    const vf = fitVoices(voices, levels, fit);
    expect(vf.loudVoice).toBe(1);
    expect(vf.agreement).toBeGreaterThan(0.95);
    expect(vf.usable).toBe(true);
    expect(voiceSides(voices, vf)?.slice(80, 85)).toEqual([true, true, true, true, false]);
  });

  it("doesn't use voices that contradict the loudness, or that found one voice only", () => {
    const random = levels.map((_, i) => (i % 2) as 0 | 1);
    expect(fitVoices(random, levels, fit).usable).toBe(false);
    const oneVoice = levels.map((_, i) => (i < 118 ? 0 : 1)) as (0 | 1)[];
    expect(fitVoices(oneVoice, levels, fit).usable).toBe(false);
  });

  it("without separable loudness, takes the louder voice as you", () => {
    const even = Array.from({ length: n }, (_, i) => wobble(i < 60 ? -28 : -31, i));
    const evenFit = fitLevels(even);
    expect(evenFit.separable).toBe(false);
    const voices = even.map((_, i) => (i < 60 ? 0 : 1)) as (0 | 1)[];
    const vf = fitVoices(voices, even, evenFit);
    expect(vf).toMatchObject({ loudVoice: 0, agreement: null, usable: true });
    expect(audioCanLabel({ method: "level", version: 1, levels: even, fit: evenFit })).toBe(false);
    expect(audioCanLabel({ method: "level", version: 1, levels: even, fit: evenFit, voices, voiceFit: vf })).toBe(true);
  });
});

describe("deciding each word's side with voice and loudness together", () => {
  const n = 120;
  const starts = Array.from({ length: n }, (_, i) => i * 400 + (i >= 50 ? 1500 : 0) + (i >= 52 ? 1500 : 0));
  // You for 50 words; then a two-word reply at an in-between level (a quiet "Wow, okay"), after a pause; then them.
  const levels = Array.from({ length: n }, (_, i) => (i < 50 ? wobble(-22, i) : i < 52 ? -33 : wobble(-42, i)));
  const fit = fitLevels(levels);
  const voiceLoud = levels.map((_, i) => i < 52);

  it("hears a quiet reply as yours when the voice says so", () => {
    const loudnessOnly = wordSides(levels, starts, fit);
    const both = wordSides(levels, starts, fit, voiceLoud);
    expect(both[50]?.loud).toBe(true);
    expect(both[51]?.loud).toBe(true);
    expect(both[60]?.loud).toBe(false);
    expect((both[50]?.confidence ?? 0) > 0.5).toBe(true);
    // The voice is what moved it: loudness alone is less sure there.
    expect(loudnessOnly[50]?.loud === false || (loudnessOnly[50]?.confidence ?? 1) < (both[50]?.confidence ?? 0)).toBe(true);
  });

  it("labels from the voices alone when the loudness can't tell", () => {
    const even = Array.from({ length: n }, (_, i) => wobble(-30, i));
    const sides = wordSides(even, starts, fitLevels(even), voiceLoud);
    expect(sides.slice(0, 52).every((s) => s.loud)).toBe(true);
    expect(sides.slice(55).every((s) => !s.loud)).toBe(true);
    expect(VOICE_EVIDENCE).toBeGreaterThan(0);
  });

  it("marks runs of words where the voice says the other side, but not a single word", () => {
    const words = Array.from({ length: 20 }, (_, i) => `w${i}${i % 5 === 4 ? "." : ""}`);
    const sides = words.map((_, i) => ({ loud: i < 10, confidence: 0.99 }));
    const voices = words.map((_, i) => (i === 3 ? false : i === 14 || i === 15 ? true : i < 10));
    const value = partsFromAudio(words, sides, { voiceLoud: voices, otherName: "Priya Nair" });
    const marked = value.parts.filter((p) => p.review === "voice");
    expect(marked.map((p) => p.text)).toEqual(["w14. w15"]);
  });
});

// ── The service, with voices stored as separation would leave them ──────────

const WORDS = Array.from({ length: 80 }, (_, i) => `word${i}${i % 8 === 7 ? "." : ""}`);
const startMs = (i: number) => i * 400 + (i >= 40 ? 2400 : 0);

function transcriber(): SpeechTranscriber {
  return {
    name: "fake transcriber",
    async transcribe() {
      const words = WORDS.map((word, i) => ({ word, startMs: startMs(i), endMs: startMs(i) + 300 }));
      return { text: WORDS.join(" "), words, audioSeconds: 40, timing: "word", delivery: null };
    },
  };
}

/** A stand-in for ffmpeg: both sides at the same level, as a meeting service records them. */
function evenFfmpeg(dir: string): string {
  const file = path.join(dir, "fake-ffmpeg");
  writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("node:fs");
const out = process.argv[process.argv.length - 1];
const rate = 16000, pcm = new Float32Array(rate * 40);
for (let i = 0; i < pcm.length; i += 1) pcm[i] = 0.05 * Math.sin(2 * Math.PI * 220 * i / rate);
fs.writeFileSync(out, Buffer.from(pcm.buffer));
`,
  );
  chmodSync(file, 0o755);
  return file;
}

describe("a meeting-service recording labeled by voice", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const meta = { title: "Panel", company: "Fernbrook", role: "SE Manager", interviewDate: null, interviewers: ["Priya Nair"], consentConfirmed: true as const };
  const input = { audio: Buffer.from("FAKE-AUDIO-RECORDING"), mimeType: "audio/mp4", fileName: "panel.m4a", meta };
  const row = (docId: string) => ctx.database.db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;

  it("can't label from loudness, then labels from the voices once they are stored", async () => {
    const { db } = ctx.database;
    const { docId } = await importRecording(ctx, dir, transcriber(), input, { ffmpeg: evenFfmpeg(dir) });
    const audio = row(docId).speakerAudio!;
    expect(audio.fit.separable).toBe(false);
    expect(canLabelFromAudio(db, docId)).toBe(false);

    // The interviewer (voice 1) for 40 words, then you (voice 0); the levels are even, so the louder voice is a coin toss: make yours a touch louder.
    const voices = WORDS.map((_, i) => (i < 40 ? 1 : 0)) as (0 | 1)[];
    const levels = audio.levels.map((l, i) => (i < 40 ? l - 2 : l));
    const voiceFit = fitVoices(voices, levels, audio.fit);
    db.update(sourceDocuments).set({ speakerAudio: { ...audio, levels, voices, voiceFit } }).where(eq(sourceDocuments.id, docId)).run();
    expect(canLabelFromAudio(db, docId)).toBe(true);

    const outcome = await labelTranscriptSpeakers(db, null, docId);
    expect(outcome.method).toBe("audio");
    const labeled = row(docId);
    expect(labeled.parsedText?.startsWith("Priya Nair: word0")).toBe(true);
    expect(labeled.parsedText).toContain("You: word40 ");
  });

  it("asks for the voice models before separating", async () => {
    const { docId } = await importRecording(ctx, dir, transcriber(), input, { ffmpeg: evenFfmpeg(dir) });
    expect((await voiceModelStatus(dir)).installed).toBe(false);
    await expect(separateTranscriptVoices(ctx, dir, evenFfmpeg(dir), docId)).rejects.toBeInstanceOf(VoiceModelError);
    expect(VOICE_MODELS.every((m) => /^[0-9a-f]{64}$/.test(m.sha256) && m.url.startsWith("https://github.com/k2-fsa/sherpa-onnx/releases/"))).toBe(true);
  });
});
