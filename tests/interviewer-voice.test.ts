import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { downloadInterviewerVoice, interviewerVoiceDir, localVoiceEngine, MAX_SPOKEN_CHARS, removeInterviewerVoice, spokenLine, wavFile } from "@/lib/speech/interviewer-voice";
import { numberWords, speakable } from "@/lib/speech/speakable";
import { makeTempDir } from "./helpers";

describe("saying a line", () => {
  it("spells out what a local voice misreads", () => {
    expect(speakable("You closed $3.5M in ARR?")).toBe("You closed 3.5 million dollars in A R R?");
    expect(speakable("1,250 seats, 40% up, P&L")).toBe("one thousand two hundred fifty seats, 40 percent up, P and L");
    expect(speakable("Which **KPIs** & why?")).toBe("Which K P Is and why?");
    expect(numberWords(999_999)).toBe("nine hundred ninety-nine thousand nine hundred ninety-nine");
  });

  it("cuts a very long line at a sentence", () => {
    const line = spokenLine("This is one sentence of many. ".repeat(60));
    expect(line.length).toBeLessThanOrEqual(MAX_SPOKEN_CHARS);
    expect(line.endsWith("many.")).toBe(true);
  });

  it("writes a playable WAV and clips samples that are too loud", () => {
    const wav = wavFile(Float32Array.from([0, 2, -2]), 44_100);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(44_100);
    expect(wav.length).toBe(50);
    expect([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)]).toEqual([0, 32767, -32767]);
  });
});

describe("downloading the voice", () => {
  let tmp: ReturnType<typeof makeTempDir>;
  beforeEach(() => (tmp = makeTempDir()));
  afterEach(() => tmp.cleanup());

  const archive = () => {
    const src = path.join(tmp.dir, "src");
    mkdirSync(path.join(src, "voice"), { recursive: true });
    writeFileSync(path.join(src, "voice", "a.onnx"), "model bytes");
    execFileSync("tar", ["-cf", path.join(tmp.dir, "voice.tar"), "-C", src, "voice"]);
    const bytes = readFileSync(path.join(tmp.dir, "voice.tar"));
    return (async () => new Response(new Uint8Array(bytes))) as typeof fetch;
  };
  const model = (sha: string) => ({ url: "https://example.invalid/voice", folder: "voice", files: { "a.onnx": sha } });

  it("keeps files that match their checksum, and deletes them on request", async () => {
    const data = path.join(tmp.dir, "data");
    await downloadInterviewerVoice(data, archive(), model(createHash("sha256").update("model bytes").digest("hex")));
    expect(readdirSync(path.join(data, "models"))).toEqual(["interviewer"]);
    expect(existsSync(path.join(interviewerVoiceDir(data), "a.onnx"))).toBe(true);
    await removeInterviewerVoice(data);
    expect(readdirSync(path.join(data, "models"))).toEqual([]);
  });

  it("keeps nothing when a checksum is wrong or the download fails", async () => {
    const data = path.join(tmp.dir, "data");
    await expect(downloadInterviewerVoice(data, archive(), model("0".repeat(64)))).rejects.toThrow(/checksum/);
    await expect(downloadInterviewerVoice(data, (async () => new Response("", { status: 404 })) as typeof fetch, model(""))).rejects.toThrow(/404/);
    expect(readdirSync(path.join(data, "models"))).toEqual([]);
  });

  it("says plainly when the voice is missing", async () => {
    await expect(localVoiceEngine(tmp.dir).say("Hello", 0)).rejects.toThrow(/Download the interviewer voice/);
  });
});
