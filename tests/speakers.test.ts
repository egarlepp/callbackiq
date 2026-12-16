import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import {
  labelInput,
  resolveLabels,
  TranscriptTooLongError,
} from "@/lib/ai/label-speakers";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import {
  nameEverywhere,
  nameOnePart,
  partCounts,
} from "@/lib/ingest/speaker-edits";
import {
  manualSpeakers,
  partsFromTurns,
  renderSpeakers,
  sameWords,
  shortParagraphs,
  splitSentences,
  tidyParagraphs,
} from "@/lib/ingest/transcript-speakers";
import { createJob, getJob } from "@/lib/services/jobs";
import { paragraphsFromWords } from "@/lib/services/recording-import";
import {
  clearSpeakers,
  labelTranscriptSpeakers,
  saveSpeakerEdit,
  SpeakerError,
  speakerNameChoices,
  startManualSpeakers,
} from "@/lib/services/speakers";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const SPEECH =
  "Thanks for making time today. Can you walk me through a launch you led? Sure. At Ostrava Labs I led the billing migration for forty customers. We cut failed invoices by half in one quarter. What would you do differently? I would bring finance in earlier.";

const words = (s: string) => s.split(/\s+/).filter(Boolean);

describe("transcript layout", () => {
  it("splits sentences and short paragraphs without changing a word", () => {
    const sentences = splitSentences(SPEECH);
    expect(sentences[1]).toBe("Can you walk me through a launch you led?");
    expect(sentences.join(" ")).toBe(SPEECH);
    const long = Array.from(
      { length: 40 },
      (_, i) => `Sentence number ${i} has a few words in it.`,
    ).join(" ");
    const paras = shortParagraphs(splitSentences(long));
    expect(paras.length).toBeGreaterThan(4);
    expect(paras.every((p) => words(p).length <= 110)).toBe(true);
    expect(words(paras.join(" "))).toEqual(words(long));
    // No punctuation at all: cut at the cap.
    const run = Array.from({ length: 250 }, (_, i) => `w${i}`).join(" ");
    expect(tidyParagraphs(run).map((p) => words(p).length)).toEqual([
      110, 110, 30,
    ]);
  });

  it("starts a new paragraph at a pause after a sentence end, and keeps long speech short", () => {
    const timed = (text: string, pauses: Record<number, number> = {}) => {
      let t = 0;
      return words(text).map((word, i) => {
        t += pauses[i] ?? 0;
        const w = { word, startMs: t, endMs: t + 300 };
        t += 350;
        return w;
      });
    };
    // A 0.8 second pause after "today." starts the answer on its own line.
    expect(
      paragraphsFromWords(
        timed("Thanks for making time today. Sure, happy to be here.", {
          5: 800,
        }),
        "x",
      ),
    ).toBe("Thanks for making time today.\n\nSure, happy to be here.");
    // A pause mid-sentence does not.
    expect(
      paragraphsFromWords(
        timed("I led the billing migration for forty customers.", { 3: 800 }),
        "x",
      ),
    ).toBe("I led the billing migration for forty customers.");
    const long = Array.from(
      { length: 30 },
      (_, i) => `Point ${i} went well enough.`,
    ).join(" ");
    const out = paragraphsFromWords(timed(long), "x").split("\n\n");
    expect(out.length).toBeGreaterThan(1);
    expect(words(out.join(" "))).toEqual(words(long));
    // No timings: the engine's text is cut into short paragraphs.
    expect(paragraphsFromWords([], long).split("\n\n").length).toBeGreaterThan(
      1,
    );
  });
});

describe("Claude speaker labels", () => {
  const sentences = splitSentences(SPEECH);
  const req = { sentences, names: ["Ana Ruiz", "Ben Okafor"] };

  it("builds turns from where each starts, keeps only known names, and never changes the words", () => {
    const value = resolveLabels(
      {
        speakers: [
          { key: "A", name: "ana ruiz" },
          { key: "B", name: "You" },
          { key: "C", name: "Made Up Person" },
        ],
        turns: [
          { start: 0, speaker: "A" },
          { start: 2, speaker: "B" },
          { start: 5, speaker: "C" },
          { start: 6, speaker: "B" },
          { start: 99, speaker: "A" },
          { start: 3, speaker: "Z" },
        ],
      },
      req,
    );
    expect(value.speakers.map((s) => s.name)).toEqual([
      "Ana Ruiz",
      "You",
      "Speaker 3",
    ]);
    expect(renderSpeakers(value)).toBe(
      [
        "Ana Ruiz: Thanks for making time today. Can you walk me through a launch you led?",
        "You: Sure. At Ostrava Labs I led the billing migration for forty customers. We cut failed invoices by half in one quarter.",
        "Speaker 3: What would you do differently?",
        "You: I would bring finance in earlier.",
      ].join("\n\n"),
    );
    expect(sameWords(SPEECH, value)).toBe(true);
  });

  it("sends numbered sentences and the panel, and refuses a transcript that is too long", () => {
    const input = labelInput(req);
    expect(input).toContain("Interviewers: Ana Ruiz, Ben Okafor");
    expect(input).toContain("[1] Can you walk me through a launch you led?");
    expect(() =>
      labelInput({
        sentences: Array.from({ length: 4000 }, () => "x".repeat(60)),
        names: [],
      }),
    ).toThrow(TranscriptTooLongError);
    // No turns back: everything goes to one speaker rather than being lost.
    expect(sameWords(SPEECH, partsFromTurns(sentences, [], []))).toBe(true);
  });
});

describe("naming speakers by hand", () => {
  const state = {
    speakers: [
      { id: "s1", name: "Speaker 1" },
      { id: "s2", name: "Speaker 2" },
    ],
    assign: ["s1", "s2", "s1", "s2"],
  };

  it("names a speaker everywhere, merging with someone who already has the name", () => {
    const named = nameEverywhere(state, "s1", "Ana Ruiz");
    expect(named.speakers).toEqual([
      { id: "s1", name: "Ana Ruiz" },
      { id: "s2", name: "Speaker 2" },
    ]);
    const merged = nameEverywhere(named, "s2", "ana ruiz");
    expect(merged.assign).toEqual(["s1", "s1", "s1", "s1"]);
    expect(merged.speakers).toEqual([{ id: "s1", name: "Ana Ruiz" }]);
  });

  it("moves one part to a new or existing speaker", () => {
    const one = nameOnePart(state, 2, "You");
    expect(one.assign).toEqual(["s1", "s2", "s3", "s2"]);
    expect(one.speakers.at(-1)).toEqual({ id: "s3", name: "You" });
    const back = nameOnePart(one, 3, "you");
    expect(back.assign).toEqual(["s1", "s2", "s3", "s3"]);
    expect(partCounts(back).get("s3")).toBe(2);
    expect(nameOnePart(state, 9, "You")).toBe(state);
  });
});

describe("speaker labels on a saved transcript", () => {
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

  async function transcript() {
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: {
        name: "Panel",
        date: "2026-12-04",
        time: "14:00",
        interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }],
        notes: null,
      },
    });
    const roundId = getJob(ctx.database.db, roleId)!.rounds[0]!.id;
    const docId = await importSource(ctx, {
      title: "Panel recording",
      kind: "transcript",
      text: SPEECH,
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
      roleId,
      roundId,
      panel: [{ name: "Ben Okafor", role: null }],
    });
    return docId;
  }
  const row = (docId: string) =>
    ctx.database.db
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, docId))
      .get()!;

  it("offers you, the panel and the company's people as names", async () => {
    const docId = await transcript();
    expect(speakerNameChoices(ctx.database.db, docId)).toEqual([
      "You",
      "Ana Ruiz",
      "Ben Okafor",
    ]);
  });

  it("names speakers by hand, saves renames and undoes back to the imported text", async () => {
    const { db } = ctx.database;
    const docId = await transcript();
    startManualSpeakers(db, docId);
    const started = row(docId);
    expect(started.originalText).toBe(SPEECH);
    expect(started.parsedText).toBe(`Speaker 1: ${SPEECH}`);
    expect(started.speakers?.parts).toHaveLength(1);

    saveSpeakerEdit(db, docId, {
      speakers: [{ id: "s1", name: "Ana Ruiz" }],
      assign: ["s1"],
    });
    expect(row(docId).parsedText).toBe(`Ana Ruiz: ${SPEECH}`);
    // A save must match the stored parts one for one.
    expect(() =>
      saveSpeakerEdit(db, docId, {
        speakers: [{ id: "s1", name: "Ana" }],
        assign: ["s1", "s1"],
      }),
    ).toThrow(SpeakerError);
    expect(() =>
      saveSpeakerEdit(db, docId, {
        speakers: [{ id: "s1", name: "Ana" }],
        assign: ["s2"],
      }),
    ).toThrow(SpeakerError);

    clearSpeakers(db, docId);
    const undone = row(docId);
    expect(undone.parsedText).toBe(SPEECH);
    expect(undone.speakers).toBeNull();
    expect(undone.originalText).toBeNull();
  });

  it("labels with Claude from the imported text, sending only sentences and the panel", async () => {
    const { db } = ctx.database;
    const docId = await transcript();
    startManualSpeakers(db, docId);
    let sent = "";
    const client = {
      async generateStructured(req: { input: string }) {
        sent = req.input;
        return {
          data: {
            speakers: [
              { key: "A", name: "Ana Ruiz" },
              { key: "B", name: "You" },
            ],
            turns: [
              { start: 0, speaker: "A" },
              { start: 2, speaker: "B" },
              { start: 5, speaker: "A" },
              { start: 6, speaker: "B" },
            ],
          },
          model: "test",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
        };
      },
    } as unknown as ClaudeClient;
    expect(await labelTranscriptSpeakers(db, client, docId)).toBe(2);
    // Labelled from the text as imported, not the hand-named version.
    expect(sent).not.toContain("Speaker 1:");
    expect(sent).toContain("Interviewers: Ana Ruiz, Ben Okafor");
    const labelled = row(docId);
    expect(labelled.speakers?.labeledBy).toBe("claude");
    expect(
      labelled.parsedText?.startsWith(
        "Ana Ruiz: Thanks for making time today.",
      ),
    ).toBe(true);
    expect(labelled.originalText).toBe(SPEECH);
    expect(
      manualSpeakers(labelled.originalText!)
        .parts.map((p) => p.text)
        .join(" "),
    ).toBe(SPEECH);
  });
});
