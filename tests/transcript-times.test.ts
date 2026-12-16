import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments, type TranscriptSpeakers } from "@/lib/db/schema";
import { deletePart } from "@/lib/ingest/speaker-edits";
import {
  alignWordTimes,
  fillGaps,
  formatClock,
  LONG_WINDOW_MS,
  SHORT_WINDOW_MS,
  timedWords,
  timeParts,
  timeWindows,
  transcriptTimes,
  windowIndex,
  windowLabel,
  wordTimesFromParts,
} from "@/lib/ingest/transcript-times";
import { importRecording } from "@/lib/services/recording-import";
import { importSource } from "@/lib/services/sources";
import { saveSpeakerEdit, startManualSpeakers } from "@/lib/services/speakers";
import {
  TranscriptTimesError,
  timeTranscriptFromRecording,
  transcriptRecording,
} from "@/lib/services/transcript-times";
import type { SpeechTranscriber } from "@/lib/speech/adapter";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const SPEECH =
  "Thanks for making time today. Can you walk me through a launch you led? Sure. At Ostrava Labs I led the billing migration for forty customers. We cut failed invoices by half in one quarter. What would you do differently? I would bring finance in earlier.";
const words = (s: string) => s.split(/\s+/).filter(Boolean);
/** One word every 2 seconds, so the 46 words run past a minute. */
const STEP = 2_000;
const timed = (text: string) =>
  words(text).map((word, i) => ({ word, startMs: i * STEP, endMs: i * STEP + 300 }));

describe("lining up recording times with the transcript", () => {
  it("times every word of an unchanged transcript", () => {
    expect(alignWordTimes(words(SPEECH), timed(SPEECH))).toEqual(words(SPEECH).map((_, i) => i * STEP));
  });

  it("steps over edited, added and dropped words, ignoring case and punctuation", () => {
    const edited = SPEECH.replace("Ostrava Labs", "Ostrava Systems Inc").replace("Sure. ", "").replace("billing", "BILLING,");
    const times = alignWordTimes(words(edited), timed(SPEECH));
    expect(times).not.toBeNull();
    expect(times).toHaveLength(words(edited).length);
    const at = (w: string) => times?.[words(edited).indexOf(w)];
    // "migration" is word 22 of the recording.
    expect(at("migration")).toBe(22 * STEP);
    expect(at("BILLING,")).toBe(21 * STEP);
    // Times never run backwards.
    expect(times?.every((t, i) => i === 0 || t >= (times[i - 1] ?? 0))).toBe(true);
  });

  it("refuses a recording that is not this transcript", () => {
    expect(alignWordTimes(words(SPEECH), timed("Completely different words about the weather in spring and gardens"))).toBeNull();
  });

  it("fills unknown times between known ones", () => {
    expect(fillGaps([0, null, null, 3000])).toEqual([0, 1000, 2000, 3000]);
    expect(fillGaps([null, 1000, null])).toEqual([600, 1000, 1400]);
  });

  it("puts times on parts after the words were edited, merged or split", () => {
    const value: TranscriptSpeakers = {
      speakers: [
        { id: "s1", name: "Ana Ruiz" },
        { id: "s2", name: "You" },
      ],
      parts: [
        { speaker: "s1", text: "Thanks for making time today. Can you walk me through a launch you led?" },
        { speaker: "s2", text: "Sure. At Ostrava Labs I led the billing migration for forty customers. We cut failed invoices by half in one quarter." },
        { speaker: "s1", text: "What would you do differently?" },
        { speaker: "s2", text: "I would bring finance in earlier." },
      ],
      labeledBy: "manual",
    };
    const out = timeParts(value, timedWords(SPEECH, words(SPEECH).map((_, i) => i * STEP)));
    expect(out.parts.map((p) => p.startMs)).toEqual([0, 14 * STEP, 35 * STEP, 40 * STEP]);
    // No recording: times come off.
    expect(timeParts(out, null).parts.every((p) => p.startMs === undefined)).toBe(true);
    // Each part's times spread its words up to the next part.
    expect(wordTimesFromParts(out.parts)).toHaveLength(words(SPEECH).length);
    expect(timedWords(SPEECH, [1, 2])).toBeNull();
  });

  it("estimates times from the word count when there is no recording", () => {
    const t = transcriptTimes([{ text: "one two three" }, { text: "four" }]);
    expect(t).toEqual({ startMs: [0, 1200], exact: false });
    expect(transcriptTimes([{ text: "a", startMs: 5 }]).exact).toBe(true);
  });

  it("uses 5-minute windows, or 10-minute ones past an hour", () => {
    const short = timeWindows(23 * 60_000);
    expect(short).toHaveLength(5);
    expect(short[1]).toEqual({ fromMs: SHORT_WINDOW_MS, toMs: 2 * SHORT_WINDOW_MS });
    expect(windowLabel(short[1] ?? { fromMs: 0, toMs: 0 })).toBe("5–10 min");
    const long = timeWindows(75 * 60_000);
    expect(long).toHaveLength(8);
    expect(long[0]?.toMs).toBe(LONG_WINDOW_MS);
    expect(windowIndex(64 * 60_000, long)).toBe(6);
    expect(windowIndex(0, timeWindows(0))).toBe(0);
    expect(formatClock(245_000)).toBe("4:05");
    expect(formatClock(3_845_000)).toBe("1:04:05");
  });

  it("keeps each part's time with it when a part is deleted in the editor", () => {
    const state = { speakers: [{ id: "s1", name: "You" }], assign: ["s1", "s1", "s1"], texts: ["a", "b", "c"], times: [0, 10, 20] };
    expect(deletePart(state, 1).times).toEqual([0, 20]);
  });
});

function transcriber(withWords = true): SpeechTranscriber & { calls: number } {
  const t = {
    name: "fake transcriber",
    calls: 0,
    async transcribe() {
      t.calls += 1;
      return {
        text: SPEECH,
        words: withWords ? timed(SPEECH) : [],
        audioSeconds: 62,
        timing: withWords ? ("word" as const) : ("none" as const),
        delivery: null,
      };
    },
  };
  return t;
}

describe("times on a recorded transcript", () => {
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

  const doc = (id: string) => ctx.database.db.select().from(sourceDocuments).where(eq(sourceDocuments.id, id)).get();
  const record = () =>
    importRecording(ctx, dir, transcriber(), {
      audio: Buffer.from("FAKE-AUDIO-RECORDING"),
      mimeType: "audio/mp4",
      fileName: "panel.m4a",
      meta: { title: "Panel recording", roleId: null, interviewDate: null, consentConfirmed: true },
    });

  it("keeps a time for every word at import, and puts them on the speaker parts", async () => {
    const { docId } = await record();
    expect(doc(docId)?.wordTimes).toHaveLength(words(SPEECH).length);
    startManualSpeakers(ctx.database.db, docId);
    const parts = doc(docId)?.speakers?.parts ?? [];
    expect(parts.length).toBeGreaterThan(0);
    expect(parts[0]?.startMs).toBe(0);
    expect(parts.every((p) => typeof p.startMs === "number")).toBe(true);

    // Delete the first part and fix a word: the rest keep their times.
    const second = parts[1]?.startMs;
    const assign = parts.slice(1).map((p) => p.speaker);
    const texts = parts.slice(1).map((p) => p.text.replace("Ostrava", "Ostrava's"));
    saveSpeakerEdit(ctx.database.db, docId, { speakers: [{ id: "s1", name: "You" }], assign, texts });
    const after = doc(docId)?.speakers?.parts ?? [];
    expect(after[0]?.startMs).toBe(second);
  });

  it("reads an older recording again for times, keeping the words", async () => {
    const { docId } = await record();
    ctx.database.db.update(sourceDocuments).set({ wordTimes: null }).where(eq(sourceDocuments.id, docId)).run();
    startManualSpeakers(ctx.database.db, docId);
    expect(doc(docId)?.speakers?.parts.some((p) => p.startMs !== undefined)).toBe(false);
    const text = doc(docId)?.parsedText;

    expect(transcriptRecording(ctx.database.db, docId)?.extension).toBe(".m4a");
    const n = await timeTranscriptFromRecording(ctx, dir, transcriber(), docId);
    expect(n).toBe(doc(docId)?.speakers?.parts.length);
    expect(doc(docId)?.parsedText).toBe(text);
    expect(doc(docId)?.speakers?.parts.every((p) => typeof p.startMs === "number")).toBe(true);
  });

  it("explains why times can't be had", async () => {
    const { docId } = await record();
    await expect(timeTranscriptFromRecording(ctx, dir, transcriber(false), docId)).rejects.toMatchObject({ code: "NO_TIMINGS" });
    await expect(timeTranscriptFromRecording(ctx, dir, null, docId)).rejects.toMatchObject({ code: "NO_TRANSCRIBER" });
    const typedId = await importSource(ctx, {
      title: "Typed notes",
      kind: "transcript",
      text: SPEECH,
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
    });
    expect(transcriptRecording(ctx.database.db, typedId)).toBeNull();
    await expect(timeTranscriptFromRecording(ctx, dir, transcriber(), typedId)).rejects.toBeInstanceOf(TranscriptTimesError);
  });
});
