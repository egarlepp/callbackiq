import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpeechConfig } from "@/lib/config";
import { errorDetail, silentWav, speechSelfTest } from "@/lib/speech/self-test";
import { makeTempDir } from "./helpers";

describe("Settings > Speech test", () => {
  let dir: string;
  let cleanup: () => void;
  let config: SpeechConfig;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    const model = path.join(dir, "ggml-tiny.en.bin");
    await fs.writeFile(model, "not a real model");
    config = {
      dataDir: dir,
      extraModelDirs: [],
      whisperBinary: path.join(dir, "missing-whisper-cli"),
      whisperModel: model,
      whisperThreads: 1,
      ffmpeg: path.join(dir, "missing-ffmpeg"),
    };
  });
  afterEach(() => cleanup());

  it("writes one second of 16 kHz mono silence as a WAV", () => {
    const wav = silentWav(1);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.length).toBe(44 + 32000);
    expect(wav.subarray(44).every((b) => b === 0)).toBe(true);
  });

  it("keeps a tool's own error text and its stderr", () => {
    const err = Object.assign(new Error("Command failed: ffmpeg -i x"), {
      stderr: "x: Invalid data found when processing input\n",
    });
    expect(errorDetail(err)).toBe(
      "Command failed: ffmpeg -i x\nx: Invalid data found when processing input",
    );
    expect(errorDetail("plain")).toBe("plain");
    expect(errorDetail(new Error("y".repeat(900))).length).toBeLessThanOrEqual(
      601,
    );
  });

  it("shows ffmpeg's real error and skips the transcription it needs", async () => {
    const result = await speechSelfTest(config, null);
    expect(result.ok).toBe(false);
    const byId = Object.fromEntries(result.steps.map((s) => [s.id, s]));
    expect(byId.ffmpeg).toMatchObject({ outcome: "failed" });
    expect(byId.ffmpeg!.detail).toContain("missing-ffmpeg");
    expect(byId.model).toMatchObject({ outcome: "ok" });
    expect(byId.model!.detail).toContain("whisper.cpp tiny.en");
    expect(byId.transcribe).toMatchObject({ outcome: "skipped" });
    expect(result.steps.map((s) => s.id)).toEqual([
      "ffmpeg",
      "model",
      "load",
      "transcribe",
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "reports the transcriber's own error when ffmpeg works but the engine fails",
    async () => {
      const fakeFfmpeg = path.join(dir, "fake-ffmpeg");
      await fs.writeFile(
        fakeFfmpeg,
        '#!/bin/sh\necho "ffmpeg version 7.0-test"\n',
        { mode: 0o755 },
      );
      const result = await speechSelfTest(
        { ...config, ffmpeg: fakeFfmpeg },
        null,
      );
      const byId = Object.fromEntries(result.steps.map((s) => [s.id, s]));
      expect(byId.ffmpeg).toMatchObject({
        outcome: "ok",
        detail: "ffmpeg version 7.0-test",
      });
      expect(byId.load).toMatchObject({ outcome: "skipped" });
      expect(byId.transcribe).toMatchObject({ outcome: "failed" });
      expect(byId.transcribe!.detail.length).toBeGreaterThan(0);
      expect(result.ok).toBe(false);
      // The silence file and work folder are cleaned up.
      expect(await fs.readdir(path.join(dir, "tmp"))).toEqual([]);
    },
  );
});
