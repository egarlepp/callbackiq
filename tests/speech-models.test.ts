import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { getPickedSpeechModel, pickSpeechModel, SettingsError } from "@/lib/services/settings";
import { createTranscriber, transcriberStatus } from "@/lib/speech/adapter";
import {
  classifyModel,
  defaultHandyModelDirs,
  defaultHfCacheDirs,
  discoverSpeechModels,
  modelLabel,
  pickDefaultModel,
} from "@/lib/speech/catalog";
import { inspectModel, timingDetail, toTimedWords } from "@/lib/speech/transcribe-cpp";
import { makeTempDir } from "./helpers";
import type { SpeechConfig } from "@/lib/config";

const MB = 1024 * 1024;

/** Sparse placeholder files: the scan reads only names and sizes, never contents. */
function fakeModel(dir: string, name: string, sizeMb = 2): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, Buffer.alloc(sizeMb * MB));
  return file;
}

describe("model file classification", () => {
  it.each([
    ["ggml-small.bin", "whisper"],
    ["ggml-small.en.bin", "whisper"],
    ["whisper-medium-q4_1.bin", "whisper"],
    ["ggml-large-v3-turbo.bin", "whisper"],
    ["whisper-small-Q8_0.gguf", "whisper"],
    ["parakeet-unified-en-0.6b-Q8_0.gguf", "parakeet"],
    ["parakeet-tdt-0.6b-v3-Q8_0.gguf", "parakeet"],
    ["Qwen3-ASR-0.6B-Q8_0.gguf", "qwen3-asr"],
    ["qwen3-asr-1.7b-Q8_0.gguf", "qwen3-asr"],
    ["cohere-transcribe-2.0-Q8_0.gguf", "other"],
  ])("%s is %s", (name, family) => {
    expect(classifyModel(name)).toBe(family);
  });

  it.each(["silero-vad-v6.2-F32.gguf", "diar_streaming_sortformer_4spk-v2.1-F32.gguf", "lang-id-voxlingua107-ecapa-F32.gguf", "smart-turn-v3.2-F32.gguf", "notes.txt", "random.bin"])(
    "skips %s",
    (name) => {
      expect(classifyModel(name)).toBeNull();
    },
  );

  it("labels files by family, size and quantization", () => {
    expect(modelLabel("ggml-small.bin", "whisper")).toBe("Whisper small");
    expect(modelLabel("ggml-large-v3-q5_0.bin", "whisper")).toBe("Whisper large-v3 (Q5_0)");
    expect(modelLabel("parakeet-unified-en-0.6b-Q8_0.gguf", "parakeet")).toBe("Parakeet unified-en-0.6b (Q8_0)");
    expect(modelLabel("Qwen3-ASR-1.7B-BF16.gguf", "qwen3-asr")).toBe("Qwen3-ASR 1.7B (BF16)");
  });
});

describe("Handy and Hugging Face folders", () => {
  it("uses Handy's documented folder on each OS", () => {
    expect(defaultHandyModelDirs("win32", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, "C:\\Users\\me")).toEqual([
      "C:\\Users\\me\\AppData\\Roaming\\com.pais.handy\\models",
    ]);
    expect(defaultHandyModelDirs("darwin", {}, "/Users/me")).toEqual(["/Users/me/Library/Application Support/com.pais.handy/models"]);
    expect(defaultHandyModelDirs("linux", {}, "/home/me")).toEqual(["/home/me/.config/com.pais.handy/models"]);
  });

  it("checks HF_HUB_CACHE, HF_HOME and the default cache", () => {
    expect(defaultHfCacheDirs({ HF_HOME: "/hf" }, "/home/me")).toEqual(["/hf/hub", "/home/me/.cache/huggingface/hub"]);
  });
});

describe("model discovery", () => {
  const tmp = makeTempDir();
  const dataDir = path.join(tmp.dir, "data");
  const handy = path.join(tmp.dir, "handy", "models");
  const hub = path.join(tmp.dir, "hf", "hub");
  const extra = path.join(tmp.dir, "extra");
  let qwen = "";
  let parakeet = "";

  beforeAll(() => {
    fakeModel(handy, "ggml-small.bin", 3);
    fakeModel(handy, "ggml-large-v3-turbo.bin", 5);
    fakeModel(handy, "silero-vad-v6.2-F32.gguf");
    fakeModel(handy, "tiny-partial.bin.part");
    const snap = path.join(hub, "models--handy-computer--parakeet-unified-en-0.6b-gguf", "snapshots", "abc123");
    parakeet = fakeModel(snap, "parakeet-unified-en-0.6b-Q8_0.gguf", 4);
    const blobDir = path.join(hub, "models--handy-computer--Qwen3-ASR-0.6B-gguf", "blobs");
    const blob = fakeModel(blobDir, "sha256-deadbeef", 4);
    const qSnap = path.join(hub, "models--handy-computer--Qwen3-ASR-0.6B-gguf", "snapshots", "def456");
    mkdirSync(qSnap, { recursive: true });
    qwen = path.join(qSnap, "Qwen3-ASR-0.6B-Q8_0.gguf");
    symlinkSync(blob, qwen); // hf-hub's layout on macOS and Linux
    fakeModel(path.join(hub, "models--someone-else--whisper-gguf", "snapshots", "x"), "whisper-tiny.gguf");
    fakeModel(path.join(dataDir, "models"), "ggml-small.bin", 3); // same file as Handy's: listed once
    fakeModel(extra, "whisper-small-Q8_0.gguf", 2);
  });
  afterAll(() => tmp.cleanup());

  const discover = () => discoverSpeechModels({ dataDir, extraDirs: [extra], handyDirs: [handy, path.join(tmp.dir, "missing")], hfCacheDirs: [hub] });

  it("finds Whisper, Parakeet and Qwen files across Handy's folder, the cache and CallbackIQ's folder", async () => {
    const models = await discover();
    expect(models.map((m) => [m.family, m.fileName, m.source])).toEqual([
      ["whisper", "whisper-small-Q8_0.gguf", "custom"],
      ["whisper", "ggml-small.bin", "callbackiq"],
      ["whisper", "ggml-large-v3-turbo.bin", "handy"],
      ["parakeet", "parakeet-unified-en-0.6b-Q8_0.gguf", "hf-cache"],
      ["qwen3-asr", "Qwen3-ASR-0.6B-Q8_0.gguf", "hf-cache"],
    ]);
    expect(models.find((m) => m.family === "qwen3-asr")?.path).toBe(qwen);
  });

  it("defaults to Parakeet, then Whisper small, then any Whisper, then Qwen3-ASR, then other", async () => {
    const models = await discover();
    expect(pickDefaultModel(models)?.fileName).toBe("parakeet-unified-en-0.6b-Q8_0.gguf");
    const noParakeet = models.filter((m) => m.family !== "parakeet");
    expect(pickDefaultModel(noParakeet)?.fileName).toBe("whisper-small-Q8_0.gguf");
    const largeOnly = noParakeet.filter((m) => !/small/.test(m.fileName));
    expect(pickDefaultModel(largeOnly)?.fileName).toBe("ggml-large-v3-turbo.bin");
    // Only Parakeet and Qwen3-ASR from Handy (no Whisper): Automatic still finds a model.
    const qwenOnly = models.filter((m) => m.family === "qwen3-asr");
    expect(pickDefaultModel(qwenOnly)?.family).toBe("qwen3-asr");
    const other = { ...qwenOnly[0]!, family: "other" as const, fileName: "cohere-transcribe.gguf" };
    expect(pickDefaultModel([other])?.fileName).toBe("cohere-transcribe.gguf");
    expect(pickDefaultModel([])).toBeNull();
  });

  it("resolves the picked model, then WHISPER_MODEL, then the default", async () => {
    const models = await discover();
    const config: SpeechConfig = { dataDir, extraModelDirs: [extra], whisperBinary: "whisper-cli", whisperModel: null, whisperThreads: 4, ffmpeg: "ffmpeg" };

    const pickedStatus = await transcriberStatus(config, parakeet, models);
    expect(pickedStatus).toMatchObject({ ready: true, source: "picked", name: "transcribe.cpp parakeet-unified-en-0.6b-Q8_0", engine: { kind: "transcribe-cpp", family: "parakeet", timing: "word" } });

    const gone = await transcriberStatus(config, "/nowhere/model.gguf", models);
    expect(gone).toMatchObject({ ready: true, source: "default", pickedMissing: true, engine: { family: "parakeet", timing: "word" } });

    const noWhisper = models.filter((m) => m.family !== "whisper");
    const auto = await transcriberStatus(config, null, noWhisper);
    expect(auto).toMatchObject({ ready: true, source: "default", engine: { family: "parakeet" } });

    const envModel = path.join(handy, "ggml-large-v3-turbo.bin");
    const withEnv = await transcriberStatus({ ...config, whisperModel: envModel }, null, models);
    expect(withEnv).toMatchObject({ ready: true, source: "env", name: "whisper.cpp large-v3-turbo", engine: { kind: "whisper-cli", timing: "word" } });

    const qwenStatus = await transcriberStatus({ ...config, whisperModel: envModel }, qwen, models);
    expect(qwenStatus).toMatchObject({ source: "picked", engine: { family: "qwen3-asr", timing: "none" } });
  });

  it("creates the transcriber for the picked model", async () => {
    const config: SpeechConfig = { dataDir, extraModelDirs: [extra], whisperBinary: "whisper-cli", whisperModel: null, whisperThreads: 4, ffmpeg: "ffmpeg" };
    // createTranscriber scans the real Handy and cache folders too, so only check the CallbackIQ-folder pick.
    const own = path.join(dataDir, "models", "ggml-small.bin");
    expect((await createTranscriber(config, own))?.name).toMatch(/^transcribe\.cpp /);
  });

  it("saves only discovered speech models as the user's pick", async () => {
    const tmpDb = makeTempDir();
    const database = await openDatabase(path.join(tmpDb.dir, "db.sqlite"), Buffer.alloc(32, 7));
    runMigrations(database.db, path.resolve("drizzle"));
    try {
      const { db } = database;
      const config: SpeechConfig = { dataDir, extraModelDirs: [extra], whisperBinary: "whisper-cli", whisperModel: null, whisperThreads: 4, ffmpeg: "ffmpeg" };
      const own = path.join(dataDir, "models", "ggml-small.bin");
      const asr = async () => ({ arch: "whisper", variant: "whisper-small", isAsr: true, maxTimestampKind: "segment" as const, timing: "segment" as const });
      const vad = async () => ({ arch: "silero_vad", variant: "silero", isAsr: false, maxTimestampKind: "none" as const, timing: "none" as const });

      expect(getPickedSpeechModel(db)).toBeNull();
      await pickSpeechModel(db, config, own, asr);
      expect(getPickedSpeechModel(db)).toBe(own);

      await expect(pickSpeechModel(db, config, "/etc/passwd", asr)).rejects.toMatchObject({ code: "UNKNOWN_MODEL" });
      await expect(pickSpeechModel(db, config, own, vad)).rejects.toBeInstanceOf(SettingsError);
      await expect(
        pickSpeechModel(db, config, own, async () => {
          throw new Error("bad gguf");
        }),
      ).rejects.toMatchObject({ code: "UNREADABLE_MODEL" });
      expect(getPickedSpeechModel(db)).toBe(own);

      await pickSpeechModel(db, config, null);
      expect(getPickedSpeechModel(db)).toBeNull();
    } finally {
      database.close();
      tmpDb.cleanup();
    }
  });
});

describe("transcribe.cpp output", () => {
  const seg = (text: string, t0Ms: number, t1Ms: number) => ({ text, t0Ms, t1Ms, firstWord: 0, nWords: 0, firstToken: 0, nTokens: 0, speakerId: 0 });
  const word = (text: string, t0Ms: number, t1Ms: number) => ({ text, t0Ms, t1Ms, segIndex: 0, firstToken: 0, nTokens: 0 });

  it("maps timestamp kinds to the detail delivery analytics get", () => {
    expect(timingDetail("token")).toBe("word");
    expect(timingDetail("word")).toBe("word");
    expect(timingDetail("segment")).toBe("segment");
    expect(timingDetail("none")).toBe("none");
  });

  it("uses word timings when the model gives them (Parakeet)", () => {
    const r = toTimedWords({ text: "Um so I led", words: [word(" Um", 0, 300), word(" so", 400, 600), word(" I", 3000, 3100), word(" led", 3100, 3400)], segments: [] });
    expect(r.timing).toBe("word");
    expect(r.words[2]).toEqual({ word: "I", startMs: 3000, endMs: 3100 });
  });

  it("spreads segment timings over their words so gaps between segments count as pauses (Whisper)", () => {
    const r = toTimedWords({ text: "", words: [], segments: [seg(" Um, so I led", 0, 1500), seg(" [BLANK_AUDIO]", 1500, 1600), seg(" the migration.", 4000, 5000)] });
    expect(r.timing).toBe("segment");
    expect(r.words.map((w) => w.word)).toEqual(["Um,", "so", "I", "led", "the", "migration."]);
    expect(r.words[3]).toEqual({ word: "led", startMs: 0, endMs: 1500 });
    expect(r.words[4]).toEqual({ word: "the", startMs: 4000, endMs: 5000 });
  });

  it("falls back to plain text without timings (Qwen3-ASR)", () => {
    const r = toTimedWords({ text: "Um, so I led the migration.", words: [], segments: [seg("Um, so I led the migration.", 0, 0)] });
    expect(r.timing).toBe("none");
    expect(r.words).toHaveLength(6);
  });

  it("loads the native binding and rejects a file that is not a model", async () => {
    const tmp = makeTempDir();
    try {
      const junk = fakeModel(tmp.dir, "not-a-model.gguf", 1);
      await expect(inspectModel(junk)).rejects.toThrow();
      await expect(inspectModel(path.join(tmp.dir, "missing.gguf"))).rejects.toThrow(/not found/i);
    } finally {
      tmp.cleanup();
    }
  });
});
