import { chmodSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import { confirmPart, deletePart, reviewCount, type SpeakerState, splitPart } from "@/lib/ingest/speaker-edits";
import { transcriptClip } from "@/lib/services/speaker-audio";
import { saveSpeakerEdit, SpeakerError } from "@/lib/services/speakers";
import { importSource } from "@/lib/services/sources";
import { tempDir } from "@/lib/vault/temp";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

const state = (): SpeakerState => ({
  speakers: [
    { id: "s1", name: "Ana Ruiz" },
    { id: "s2", name: "You" },
  ],
  assign: ["s1", "s2", "s1"],
  texts: ["Can you walk me through it?", "Exactly. So I led the billing migration.", "Great."],
  times: [0, 4000, 9000],
  sections: [0, 0, 1],
  reviews: [null, "unclear", "disagree"],
});

describe("checking marked parts in the editor", () => {
  it("keeps a part as it is and takes its mark off", () => {
    const next = confirmPart(state(), 1);
    expect(next.reviews).toEqual([null, null, "disagree"]);
    expect(next.assign).toEqual(state().assign);
    expect(reviewCount(next)).toBe(1);
    // Nothing to do on a part that isn't marked.
    const s = state();
    expect(confirmPart(s, 0)).toBe(s);
  });

  it("cuts a part in two at a word, each half keeping its speaker, time, section and mark", () => {
    const next = splitPart(state(), 1, 1);
    expect(next.texts).toEqual(["Can you walk me through it?", "Exactly.", "So I led the billing migration.", "Great."]);
    expect(next.assign).toEqual(["s1", "s2", "s2", "s1"]);
    expect(next.times).toEqual([0, 4000, 4000, 9000]);
    expect(next.sections).toEqual([0, 0, 0, 1]);
    expect(next.reviews).toEqual([null, "unclear", "unclear", "disagree"]);
    expect(next.texts.join(" ")).toBe(state().texts.join(" "));
  });

  it("refuses a cut before the first word or past the last", () => {
    const s = state();
    expect(splitPart(s, 1, 0)).toBe(s);
    expect(splitPart(s, 2, 1)).toBe(s);
    expect(splitPart(s, 9, 1)).toBe(s);
    expect(deletePart(splitPart(s, 1, 1), 1).reviews).toEqual([null, "unclear", "disagree"]);
  });
});

describe("saving checked parts", () => {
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

  const TEXT = "Can you walk me through it? Exactly. So I led the billing migration. Great.";
  async function labelled() {
    const docId = await importSource(ctx, {
      title: "Panel notes",
      kind: "transcript",
      text: TEXT,
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
    });
    // As the recording would have labelled it: one part marked to check.
    ctx.database.db
      .update(sourceDocuments)
      .set({
        originalText: TEXT,
        speakers: {
          speakers: [
            { id: "s1", name: "Ana Ruiz" },
            { id: "s2", name: "You" },
          ],
          parts: [
            { speaker: "s1", text: "Can you walk me through it?", confidence: 0.99 },
            { speaker: "s2", text: "Exactly. So I led the billing migration.", confidence: 0.7, review: "unclear" },
            { speaker: "s1", text: "Great.", confidence: 0.98 },
          ],
          labeledBy: "audio",
        },
      })
      .where(eq(sourceDocuments.id, docId))
      .run();
    return docId;
  }
  const parts = (docId: string) => ctx.database.db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!.speakers!.parts;
  const speakers = [
    { id: "s1", name: "Ana Ruiz" },
    { id: "s2", name: "You" },
  ];

  it("saves the editor's marks: a part kept or split loses or keeps its mark as the editor says", async () => {
    const docId = await labelled();
    saveSpeakerEdit(ctx.database.db, docId, {
      speakers,
      assign: ["s1", "s1", "s2", "s1"],
      texts: ["Can you walk me through it?", "Exactly.", "So I led the billing migration.", "Great."],
      reviews: [null, null, null, null],
    });
    const after = parts(docId);
    expect(after.map((p) => p.text)).toEqual(["Can you walk me through it?", "Exactly.", "So I led the billing migration.", "Great."]);
    expect(after.some((p) => p.review)).toBe(false);
    expect(after[0]?.confidence).toBe(0.99);
  });

  it("keeps marks where the editor sends none, and refuses a mismatched list", async () => {
    const docId = await labelled();
    saveSpeakerEdit(ctx.database.db, docId, { speakers, assign: ["s1", "s2", "s1"] });
    expect(parts(docId)[1]?.review).toBe("unclear");
    expect(() => saveSpeakerEdit(ctx.database.db, docId, { speakers, assign: ["s1", "s2", "s1"], reviews: [null] })).toThrow(SpeakerError);
  });

  it("plays nothing for a transcript without a recording", async () => {
    const docId = await labelled();
    expect(await transcriptClip(ctx, dir, "ffmpeg", docId, 1000)).toBeNull();
  });
});

describe("a clip of the recording", () => {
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

  it("decodes a few seconds from just before the part, and leaves no plaintext behind", async () => {
    const { importRecording } = await import("@/lib/services/recording-import");
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`);
    const { docId } = await importRecording(
      ctx,
      dir,
      {
        name: "fake transcriber",
        async transcribe() {
          return { text: words.join(" "), words: words.map((word, i) => ({ word, startMs: i * 400, endMs: i * 400 + 300 })), audioSeconds: 12, timing: "word", delivery: null };
        },
      },
      { audio: Buffer.from("FAKE-AUDIO"), mimeType: "audio/mpeg", fileName: "call.mp3", meta: { title: "Call", interviewDate: null, consentConfirmed: true } },
    );
    // A stand-in ffmpeg that writes its arguments as the "clip", so the test can see the window asked for.
    const ffmpeg = path.join(dir, "fake-ffmpeg");
    writeFileSync(ffmpeg, `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(process.argv[process.argv.length - 1], process.argv.slice(2).join(" "));\n`);
    chmodSync(ffmpeg, 0o755);
    const clip = await transcriptClip(ctx, dir, ffmpeg, docId, 4_000);
    expect(clip?.toString()).toContain("-ss 3.000 -t 5.000");
    expect((await transcriptClip(ctx, dir, ffmpeg, docId, 500, 60_000))?.toString()).toContain("-ss 0.000 -t 10.000");
    expect(readdirSync(tempDir(dir))).toEqual([]);
  });
});
