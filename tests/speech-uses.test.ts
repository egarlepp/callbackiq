import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SpeechConfig } from "@/lib/config";
import { openDatabase } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import {
  getPickedSpeechModel,
  getSpeechModelFor,
  getSpeechUseModels,
  pickSpeechModel,
  pickSpeechUseModels,
} from "@/lib/services/settings";
import type { SpeechTranscriber, Transcription } from "@/lib/speech/adapter";
import { compareCandidates, compareSpeechModels, referenceWords, wordErrorRate, type CompareCandidate, type CompareResult } from "@/lib/speech/compare";
import { tempDir } from "@/lib/vault/temp";
import { parseSpeechUseModels, SPEECH_USES } from "@/lib/speech/uses";
import { makeTempDir } from "./helpers";

const MB = 1024 * 1024;
const asr = async () => ({ arch: "parakeet", variant: "parakeet", isAsr: true, maxTimestampKind: "word" as const, timing: "word" as const });
const vad = async () => ({ arch: "silero_vad", variant: "silero", isAsr: false, maxTimestampKind: "none" as const, timing: "none" as const });

function setup() {
  const tmp = makeTempDir();
  const dataDir = path.join(tmp.dir, "data");
  const models = path.join(dataDir, "models");
  mkdirSync(models, { recursive: true });
  const parakeet = path.join(models, "parakeet-tdt-0.6b-v2-Q8_0.gguf");
  const qwen = path.join(models, "Qwen3-ASR-0.6B-Q8_0.gguf");
  writeFileSync(parakeet, Buffer.alloc(2 * MB));
  writeFileSync(qwen, Buffer.alloc(2 * MB));
  const config: SpeechConfig = { dataDir, extraModelDirs: [], whisperBinary: "whisper-cli", whisperModel: null, whisperThreads: 4, ffmpeg: "ffmpeg" };
  return { tmp, dataDir, parakeet, qwen, config };
}

describe("speech model for each use", () => {
  it("reads only known uses with a path", () => {
    expect(parseSpeechUseModels(null)).toEqual({});
    expect(parseSpeechUseModels("not json")).toEqual({});
    expect(parseSpeechUseModels("[1,2]")).toEqual({});
    expect(parseSpeechUseModels(JSON.stringify({ practice: "/a.gguf", other: "/b.gguf", "recording-import": "", "transcript-times": 5 }))).toEqual({
      practice: "/a.gguf",
    });
  });

  it("falls back to the main pick, then automatic, and saves only real speech models", async () => {
    const { tmp, parakeet, qwen, config } = setup();
    const database = await openDatabase(path.join(tmp.dir, "db.sqlite"), Buffer.alloc(32, 3));
    runMigrations(database.db, path.resolve("drizzle"));
    try {
      const { db } = database;
      for (const use of SPEECH_USES) expect(getSpeechModelFor(db, use)).toBeNull();

      await pickSpeechModel(db, config, parakeet, asr);
      for (const use of SPEECH_USES) expect(getSpeechModelFor(db, use)).toBe(parakeet);

      await pickSpeechUseModels(db, config, { "recording-import": qwen }, asr);
      expect(getSpeechModelFor(db, "recording-import")).toBe(qwen);
      expect(getSpeechModelFor(db, "practice")).toBe(parakeet);
      expect(getSpeechUseModels(db)).toEqual({ "recording-import": qwen });

      await expect(pickSpeechUseModels(db, config, { practice: qwen, "transcript-times": "/etc/passwd" }, asr)).rejects.toMatchObject({
        code: "UNKNOWN_MODEL",
      });
      await expect(pickSpeechUseModels(db, config, { practice: qwen }, vad)).rejects.toMatchObject({ code: "NOT_A_SPEECH_MODEL" });
      // A refused save keeps what was there.
      expect(getSpeechUseModels(db)).toEqual({ "recording-import": qwen });

      await pickSpeechUseModels(db, config, {}, asr);
      expect(getSpeechUseModels(db)).toEqual({});
      expect(getSpeechModelFor(db, "recording-import")).toBe(parakeet);
      expect(getPickedSpeechModel(db)).toBe(parakeet);
    } finally {
      database.close();
      tmp.cleanup();
    }
  });
});

describe("word error rate", () => {
  it("normalizes case and punctuation", () => {
    expect(referenceWords("Well, I'd say — it's “fine”.")).toEqual(["well", "i'd", "say", "it's", "fine"]);
  });

  it("counts substitutions, deletions and insertions against the reference", () => {
    expect(wordErrorRate("the cat sat on the mat", "the cat sat on the mat")).toBe(0);
    expect(wordErrorRate("the cat sat on the mat", "the bat sat on mat")).toBeCloseTo(2 / 6);
    expect(wordErrorRate("one two", "one two three four")).toBe(1);
    expect(wordErrorRate("", "anything")).toBeNull();
    expect(wordErrorRate("hello there", "")).toBe(1);
  });
});

describe("compare models", () => {
  const fake = (name: string, text: string, fail = false): SpeechTranscriber => ({
    name,
    async transcribe(audioPath: string, workDir: string): Promise<Transcription> {
      expect(existsSync(audioPath)).toBe(true);
      expect(existsSync(workDir)).toBe(true);
      if (fail) throw new Error("model crashed");
      return { text, words: [], audioSeconds: 60, delivery: null, timing: "word" };
    },
  });

  it("refuses paths the picker could not offer", () => {
    const { tmp, parakeet, config } = setup();
    try {
      const models = [{ path: parakeet, fileName: path.basename(parakeet), family: "parakeet" as const, label: "Parakeet", sizeBytes: 2 * MB, source: "callbackiq" as const }];
      const { candidates, unknown } = compareCandidates(config, [parakeet, parakeet, "/etc/passwd"], models);
      expect(candidates.map((c) => c.path)).toEqual([parakeet]);
      expect(unknown).toEqual(["/etc/passwd"]);
    } finally {
      tmp.cleanup();
    }
  });

  it("runs each model on one clip, keeps going after a failure and leaves no temp files", async () => {
    const { tmp, dataDir, config } = setup();
    try {
      const candidates: CompareCandidate[] = [
        { path: "/m/a.gguf", label: "Model A", family: "parakeet", transcriber: fake("a", "the cat sat on the mat"), preload: true },
        { path: "/m/b.gguf", label: "Model B", family: "whisper", transcriber: fake("b", "", true), preload: true },
        { path: "/m/c.bin", label: "Model C", family: "whisper", transcriber: fake("c", "a cat sat on mat"), preload: false },
      ];
      const results: CompareResult[] = [];
      const cuts: number[] = [];
      await compareSpeechModels(config, { bytes: Buffer.from("fake audio"), extension: ".m4a" }, candidates, {
        clipSeconds: 60,
        reference: "The cat sat on the mat.",
        onResult: (r) => {
          results.push(r);
        },
        cutClip: async (input, output, seconds) => {
          expect(existsSync(input)).toBe(true);
          cuts.push(seconds);
          writeFileSync(output, "clip");
        },
        preload: async () => 1.5,
      });
      expect(cuts).toEqual([60]);
      expect(results.map((r) => r.ok)).toEqual([true, false, true]);
      const [a, b, c] = results;
      expect(a).toMatchObject({ ok: true, wordErrorRate: 0, wordCount: 6, loadSeconds: 1.5, timing: "word", familyLabel: "Parakeet" });
      expect(b).toMatchObject({ ok: false, error: "model crashed" });
      expect(c).toMatchObject({ ok: true, loadSeconds: null });
      expect(c?.ok && c.wordErrorRate).toBeCloseTo(2 / 6);
      expect(readdirSync(tempDir(dataDir))).toEqual([]);
    } finally {
      tmp.cleanup();
    }
  });

  it("stops before the next model once the page goes away", async () => {
    const { tmp, config } = setup();
    try {
      const controller = new AbortController();
      const results: CompareResult[] = [];
      await compareSpeechModels(
        config,
        { bytes: Buffer.from("x"), extension: ".wav" },
        [
          { path: "/a", label: "A", family: "parakeet", transcriber: fake("a", "hi"), preload: false },
          { path: "/b", label: "B", family: "parakeet", transcriber: fake("b", "hi"), preload: false },
        ],
        {
          clipSeconds: 60,
          reference: null,
          signal: controller.signal,
          onResult: (r) => {
            results.push(r);
            controller.abort();
          },
          cutClip: async (_i, o) => writeFileSync(o, "clip"),
        },
      );
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ wordErrorRate: null });
    } finally {
      tmp.cleanup();
    }
  });
});
