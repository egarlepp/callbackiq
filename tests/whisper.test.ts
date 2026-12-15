import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyzeDelivery, parseWhisperJson, transcribe } from "@/lib/speech/whisper";

const tok = (text: string, from: number, to: number) => ({ text, offsets: { from, to } });

const sampleJson = {
  transcription: [
    { tokens: [tok("[_BEG_]", 0, 0), tok(" Um", 0, 300), tok(",", 300, 320), tok(" so", 400, 600), tok(" I", 700, 800), tok(" led", 800, 1000)] },
    { tokens: [tok(" the", 3500, 3600), tok(" mig", 3600, 3800), tok("ration", 3800, 4100), tok(" you", 4200, 4300), tok(" know", 4300, 4500), tok(" [BLANK_AUDIO]", 4500, 6000)] },
  ],
};

describe("whisper output parsing", () => {
  it("merges sub-word tokens, attaches punctuation, and drops special tokens", () => {
    const words = parseWhisperJson(sampleJson);
    expect(words.map((w) => w.word)).toEqual(["Um,", "so", "I", "led", "the", "migration", "you", "know"]);
    expect(words[5]).toEqual({ word: "migration", startMs: 3600, endMs: 4100 });
  });

  it("rejects output in an unexpected shape", () => {
    expect(() => parseWhisperJson({ segments: [] })).toThrow();
  });
});

describe("delivery analysis", () => {
  it("counts words, fillers and long pauses", () => {
    const d = analyzeDelivery(parseWhisperJson(sampleJson), 30);
    expect(d.wordCount).toBe(8);
    expect(d.wordsPerMinute).toBe(16);
    expect(d.hesitationCount).toBe(1);
    expect(d.phraseFillerCount).toBe(1);
    expect(d.fillersPerMinute).toBe(4);
    expect(d.longPauses).toBe(1);
  });

  it("rejects a zero duration", () => {
    expect(() => analyzeDelivery([], 0)).toThrow(RangeError);
  });
});

describe("transcribe pipeline", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "callbackiq-whisper-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("converts with ffmpeg, runs whisper with JSON output, and parses the result", async () => {
    // Stand-ins for ffmpeg and whisper-cli, so the test needs neither installed.
    const fakeFfmpeg = path.join(dir, "fake-ffmpeg");
    writeFileSync(fakeFfmpeg, `#!/usr/bin/env node\nconst out = process.argv.at(-1);\nrequire("fs").writeFileSync(out, Buffer.alloc(44 + 32000 * 10));\n`);
    const fakeWhisper = path.join(dir, "fake-whisper");
    writeFileSync(
      fakeWhisper,
      `#!/usr/bin/env node\nconst a = process.argv;\nif (!a.includes("-ojf") || !a.includes("--prompt")) process.exit(3);\nconst base = a[a.indexOf("-of") + 1];\nrequire("fs").writeFileSync(base + ".json", ${JSON.stringify(JSON.stringify(sampleJson))});\n`,
    );
    chmodSync(fakeFfmpeg, 0o755);
    chmodSync(fakeWhisper, 0o755);
    const workDir = mkdtempSync(path.join(dir, "work-"));

    const result = await transcribe(path.join(dir, "answer.m4a"), { binary: fakeWhisper, ffmpeg: fakeFfmpeg, model: "model.bin", workDir });
    expect(result.audioSeconds).toBe(10);
    expect(result.words).toHaveLength(8);
    expect(result.text).toBe("Um, so I led the migration you know");
    expect(result.realTimeFactor).toBeLessThan(1);
  });
});
