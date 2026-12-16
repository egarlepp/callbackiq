import { chmodSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { labelMessage } from "@/lib/app/speaker-run";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments, type TranscriptSpeakers } from "@/lib/db/schema";
import { evidenceForWords, fitLevels, partsFromAudio, partsToCheck, wordSides } from "@/lib/ingest/speaker-audio";
import { deletePart, nameOnePart, type SpeakerState } from "@/lib/ingest/speaker-edits";
import { sameWords } from "@/lib/ingest/transcript-speakers";
import { importRecording } from "@/lib/services/recording-import";
import { measureSpeakerAudio } from "@/lib/services/speaker-audio";
import { canLabelFromAudio, carryMarks, labelTranscriptSpeakers, SpeakerError } from "@/lib/services/speakers";
import { importSource } from "@/lib/services/sources";
import type { SpeechTranscriber } from "@/lib/speech/adapter";
import { frameLevels, wordLevels } from "@/lib/speech/loudness";
import { tempDir } from "@/lib/vault/temp";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

/** A level that wobbles a little around a centre, the same every run. */
const wobble = (centre: number, i: number) => centre + ((i * 7) % 9) - 4;

describe("loudness of each word", () => {
  it("measures 10 ms frames in dB, with silence at the floor", () => {
    const pcm = new Float32Array(1600);
    pcm.fill(0.5, 0, 160);
    const levels = frameLevels(pcm);
    expect(levels.length).toBe(10);
    expect(levels[0]).toBeCloseTo(-6.02, 1);
    expect(levels[1]).toBe(-100);
  });

  it("measures each word up to the next one's start, at most 600 ms", () => {
    const frames = new Float32Array(300);
    frames.fill(-20, 0, 100);
    frames.fill(-45, 100, 300);
    expect(wordLevels(frames, [0, 300, 1200, 2500, 9000])).toEqual([-20, -20, -45, -45, -100]);
  });
});

describe("telling two sides apart by loudness", () => {
  const twoSides = [...Array.from({ length: 60 }, (_, i) => wobble(-22, i)), ...Array.from({ length: 60 }, (_, i) => wobble(-42, i))];

  it("finds a loud and a quiet group far enough apart", () => {
    const fit = fitLevels(twoSides);
    expect(fit.separable).toBe(true);
    expect(fit.loud.meanDb).toBeCloseTo(-22, 0);
    expect(fit.quiet.meanDb).toBeCloseTo(-42, 0);
    expect(fit.gapDb).toBeGreaterThan(15);
  });

  it("says no when both sides are about as loud, or there are too few words", () => {
    expect(fitLevels(Array.from({ length: 120 }, (_, i) => wobble(-30, i))).separable).toBe(false);
    expect(fitLevels(twoSides.slice(50, 70)).separable).toBe(false);
  });

  it("smooths word-by-word guesses into turns, sure where the loudness is clear", () => {
    const levels = [...Array.from({ length: 20 }, (_, i) => wobble(-22, i)), ...Array.from({ length: 20 }, (_, i) => wobble(-42, i))];
    // One in-between word mid-sentence stays with its speaker.
    levels[8] = -32;
    const starts = levels.map((_, i) => i * 300 + (i >= 20 ? 1500 : 0));
    const sides = wordSides(levels, starts, fitLevels([...levels, ...twoSides]));
    expect(sides.slice(0, 20).every((s) => s.loud)).toBe(true);
    expect(sides.slice(20).every((s) => !s.loud)).toBe(true);
    expect(sides[8]?.confidence).toBeGreaterThan(0.9);
    expect(Math.min(...sides.map((s) => s.confidence))).toBeGreaterThan(0.5);
  });
});

/** Words for a short synthetic call: the other side asks, you answer, they react. */
function call() {
  const ask = "Can you walk me through a launch you led last year at your company?".split(" ");
  const answer = "Sure. At Ostrava Labs I led the billing migration for forty customers and we cut failed invoices by half in one quarter.".split(" ");
  const react = "Great. What would you do differently next time around?".split(" ");
  const words = [...ask, ...answer, ...react];
  const loud = [...ask.map(() => false), ...answer.map(() => true), ...react.map(() => false)];
  const levels = loud.map((l, i) => wobble(l ? -22 : -42, i));
  const starts = words.map((_, i) => i * 300 + (i >= ask.length ? 1200 : 0) + (i >= ask.length + answer.length ? 1200 : 0));
  return { words, loud, levels, starts, ask, answer, react };
}
const longFit = () => fitLevels([...Array.from({ length: 60 }, (_, i) => wobble(-22, i)), ...Array.from({ length: 60 }, (_, i) => wobble(-42, i))]);

describe("speaker parts from the audio", () => {
  it("labels you and the other side without changing a word", () => {
    const c = call();
    const value = partsFromAudio(c.words, wordSides(c.levels, c.starts, longFit()), { otherName: "Ana Ruiz", startsMs: c.starts });
    expect(value.labeledBy).toBe("audio");
    expect(sameWords(c.words.join(" "), value)).toBe(true);
    const names = new Map(value.speakers.map((s) => [s.id, s.name]));
    expect(value.parts.map((p) => names.get(p.speaker))).toEqual(["Ana Ruiz", "You", "Ana Ruiz"]);
    expect(value.parts[1]?.text.startsWith("Sure. At Ostrava Labs")).toBe(true);
    expect(partsToCheck(value)).toBe(0);
  });

  it("uses Claude's names and interviewers, but the audio decides who spoke", () => {
    const c = call();
    // Claude put the reaction under you by mistake, and split the panel into two people.
    const claude: TranscriptSpeakers = {
      speakers: [
        { id: "s1", name: "Ana Ruiz" },
        { id: "s2", name: "You" },
        { id: "s3", name: "Ben Okafor" },
      ],
      parts: [
        { speaker: "s1", text: c.ask.slice(0, 7).join(" ") },
        { speaker: "s3", text: c.ask.slice(7).join(" ") },
        { speaker: "s2", text: [...c.answer, ...c.react].join(" ") },
      ],
      labeledBy: "claude",
    };
    const value = partsFromAudio(c.words, wordSides(c.levels, c.starts, longFit()), { claude, startsMs: c.starts });
    expect(value.labeledBy).toBe("audio+claude");
    expect(sameWords(c.words.join(" "), value)).toBe(true);
    const names = new Map(value.speakers.map((s) => [s.id, s.name]));
    const who = value.parts.map((p) => names.get(p.speaker));
    expect(who.slice(0, 3)).toEqual(["Ana Ruiz", "Ben Okafor", "You"]);
    // The quiet reaction goes to the other side, not to you as Claude had it.
    expect(names.get(value.parts.at(-1)?.speaker ?? "")).not.toBe("You");
  });

  it("marks a short reply the audio can't settle, but not an unsure word mid-sentence", () => {
    const c = call();
    const words = [...c.words];
    const levels = [...c.levels];
    const starts = [...c.starts];
    // "Exactly." on its own between the answer and the reaction, at an in-between level, with pauses around it.
    const at = c.ask.length + c.answer.length;
    words.splice(at, 0, "Exactly.");
    levels.splice(at, 0, -32);
    starts.splice(at, 0, (starts[at - 1] ?? 0) + 800);
    for (let i = at + 1; i < starts.length; i += 1) starts[i] = (starts[i] ?? 0) + 1600;
    const value = partsFromAudio(words, wordSides(levels, starts, longFit()), { startsMs: starts });
    const marked = value.parts.filter((p) => p.review);
    expect(marked.map((p) => p.text)).toEqual(["Exactly."]);
    expect(marked[0]?.review).toBe("unclear");
    expect(sameWords(words.join(" "), value)).toBe(true);
  });

  it("lines the audio up with words the user has edited since import", () => {
    const base = "we cut failed invoices by half".split(" ");
    const edited = "we cut the failed invoices by half".split(" ");
    const audio = { method: "level" as const, version: 1 as const, levels: [-20, -21, -22, -23, -24, -25], fit: longFit() };
    const times = [0, 300, 600, 900, 1200, 1500];
    const out = evidenceForWords(edited, base, audio, times);
    expect(out?.levels).toHaveLength(7);
    expect(out?.levels[0]).toBe(-20);
    expect(out?.levels.at(-1)).toBe(-25);
    expect(evidenceForWords(base, base, audio, times)?.startsMs).toEqual(times);
    expect(evidenceForWords(base, base, { ...audio, levels: [-20] }, times)).toBeNull();
  });
});

describe("check marks through the user's edits", () => {
  const before: TranscriptSpeakers["parts"] = [
    { speaker: "s1", text: "Can you walk me through it?", confidence: 0.98 },
    { speaker: "s2", text: "Exactly.", confidence: 0.6, review: "unclear" },
    { speaker: "s2", text: "Sure, I led the migration.", confidence: 0.99 },
    { speaker: "s1", text: "Great.", confidence: 0.7, review: "disagree" },
  ];

  it("keeps marks on parts left alone and drops them where the user chose a speaker", () => {
    const after = carryMarks(before, [
      { speaker: "s1", text: "Can you walk me through it?" },
      { speaker: "s1", text: "Exactly." },
      { speaker: "s2", text: "Sure, I led the migration." },
      { speaker: "s1", text: "Great." },
    ]);
    expect(after[1]?.review).toBeUndefined();
    expect(after[3]?.review).toBe("disagree");
    expect(after[0]?.confidence).toBe(0.98);
  });

  it("doesn't shift marks onto the next part when one is deleted", () => {
    const after = carryMarks(before, [
      { speaker: "s1", text: "Can you walk me through it?" },
      { speaker: "s2", text: "Sure, I led the migration." },
      { speaker: "s1", text: "Great." },
    ]);
    expect(after.map((p) => p.review ?? null)).toEqual([null, null, "disagree"]);
  });

  it("in the editor, marks follow deleted parts and naming a part takes its mark off", () => {
    const state: SpeakerState = {
      speakers: [
        { id: "s1", name: "Ana Ruiz" },
        { id: "s2", name: "You" },
      ],
      assign: ["s1", "s2", "s2"],
      texts: ["Question?", "Exactly.", "Answer."],
      reviews: [null, "unclear", null],
    };
    expect(deletePart(state, 0).reviews).toEqual(["unclear", null]);
    expect(nameOnePart(state, 1, "Ana Ruiz").reviews).toEqual([null, null, null]);
  });
});

describe("the run's message", () => {
  it("says how the speakers were labelled and how many parts to check", () => {
    expect(labelMessage({ speakers: 2, toCheck: 3, method: "audio" })).toBe(
      "Speakers labelled from the recording: 2 people. 3 parts are marked to check. Check the names on the transcript.",
    );
    expect(labelMessage({ speakers: 1, toCheck: 0, method: "claude" })).toBe("Speakers labelled: 1 person. Check the names on the transcript.");
  });
});

// ── A recording imported and labelled from its loudness ─────────────────────

/** 80 words: the interviewer (quiet) for 40, a pause, then you (loud) for 40. Sentences of eight words. */
const QUIET_WORDS = 40;
const WORDS = Array.from({ length: 80 }, (_, i) => `word${i}${i % 8 === 7 ? "." : ""}`);
const startMs = (i: number) => i * 400 + (i >= QUIET_WORDS ? 2400 : 0);
const SWITCH_SECONDS = (startMs(QUIET_WORDS) - 600) / 1000;

function transcriber(): SpeechTranscriber {
  return {
    name: "fake transcriber",
    async transcribe() {
      const words = WORDS.map((word, i) => ({ word, startMs: startMs(i), endMs: startMs(i) + 300 }));
      return { text: WORDS.join(" "), words, audioSeconds: 40, timing: "word", delivery: null };
    },
  };
}

/** A stand-in for ffmpeg that writes a quiet tone, then a loud one, where it was asked to. */
function fakeFfmpeg(dir: string): string {
  const file = path.join(dir, "fake-ffmpeg");
  writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("node:fs");
const out = process.argv[process.argv.length - 1];
const rate = 16000, seconds = 40, pcm = new Float32Array(rate * seconds);
for (let i = 0; i < pcm.length; i += 1) {
  const t = i / rate;
  const amp = t < ${SWITCH_SECONDS} ? 0.011 : 0.11;
  pcm[i] = amp * Math.SQRT2 * Math.sin(2 * Math.PI * 220 * t);
}
fs.writeFileSync(out, Buffer.from(pcm.buffer));
`,
  );
  chmodSync(file, 0o755);
  return file;
}

describe("a recorded interview labelled from its loudness", () => {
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

  it("measures each word at import and labels the speakers without Claude", async () => {
    const { docId } = await importRecording(ctx, dir, transcriber(), input, { ffmpeg: fakeFfmpeg(dir) });
    expect(readdirSync(tempDir(dir))).toEqual([]);
    const doc = row(docId);
    expect(doc.speakerAudio?.levels).toHaveLength(WORDS.length);
    expect(doc.speakerAudio?.fit.separable).toBe(true);
    expect(canLabelFromAudio(ctx.database.db, docId)).toBe(true);

    const outcome = await labelTranscriptSpeakers(ctx.database.db, null, docId);
    expect(outcome).toEqual({ speakers: 2, toCheck: 0, method: "audio" });
    const labelled = row(docId);
    expect(labelled.parsedText?.startsWith("Priya Nair: word0")).toBe(true);
    expect(labelled.parsedText).toContain(`You: word${QUIET_WORDS} `);
    expect(labelled.speakers?.parts.every((p) => typeof p.startMs === "number")).toBe(true);
    expect(labelled.originalText).toBe(doc.parsedText);
  });

  it("imports without loudness when ffmpeg can't read the audio, and measures it later", async () => {
    const { docId } = await importRecording(ctx, dir, transcriber(), input, { ffmpeg: path.join(dir, "no-such-ffmpeg") });
    expect(row(docId).speakerAudio).toBeNull();
    expect(canLabelFromAudio(ctx.database.db, docId)).toBe(false);
    await expect(labelTranscriptSpeakers(ctx.database.db, null, docId)).rejects.toMatchObject({ code: "NO_LABELER" });

    const fit = await measureSpeakerAudio(ctx, dir, fakeFfmpeg(dir), docId);
    expect(fit.separable).toBe(true);
    expect(readdirSync(tempDir(dir))).toEqual([]);
    expect((await labelTranscriptSpeakers(ctx.database.db, null, docId)).method).toBe("audio");
  });

  it("with Claude, keeps Claude's names but lets the audio say who spoke", async () => {
    const { docId } = await importRecording(ctx, dir, transcriber(), input, { ffmpeg: fakeFfmpeg(dir) });
    // Claude gets the turn wrong by one sentence, and calls the loud side by your name.
    const client = {
      async generateStructured() {
        return {
          data: {
            speakers: [
              { key: "A", name: "Priya Nair" },
              { key: "B", name: "You" },
            ],
            turns: [
              { start: 0, speaker: "A" },
              { start: 4, speaker: "B" },
            ],
          },
          model: "test",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
        };
      },
    } as unknown as ClaudeClient;
    const outcome = await labelTranscriptSpeakers(ctx.database.db, client, docId);
    expect(outcome.method).toBe("audio+claude");
    const text = row(docId).parsedText ?? "";
    expect(text.startsWith("Priya Nair: word0")).toBe(true);
    expect(text).toContain(`You: word${QUIET_WORDS} `);
  });

  it("refuses without Claude when there is no recording to go by", async () => {
    const docId = await importSource(ctx, {
      title: "Typed notes",
      kind: "transcript",
      text: "Thanks for making time today. Can you walk me through a launch you led?",
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
    });
    expect(canLabelFromAudio(ctx.database.db, docId)).toBe(false);
    await expect(labelTranscriptSpeakers(ctx.database.db, null, docId)).rejects.toBeInstanceOf(SpeakerError);
  });
});
