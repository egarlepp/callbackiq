import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import { fixText, fixWords, isUsefulFix, learnFixes, normalizePhrase } from "@/lib/ingest/word-fixes";
import { createJob } from "@/lib/services/jobs";
import { importRecording } from "@/lib/services/recording-import";
import { importSource } from "@/lib/services/sources";
import { saveSpeakerEdit, startManualSpeakers } from "@/lib/services/speakers";
import {
  activeFixes,
  addWordFix,
  companyForImport,
  deleteWordFix,
  fixTranscriptWords,
  learnWordFixes,
  listWordFixes,
  updateWordFix,
  vocabulary,
  WordFixError,
} from "@/lib/services/word-fixes";
import type { SpeechHints, SpeechTranscriber } from "@/lib/speech/adapter";
import { FILLER_PRIMING_PROMPT, whisperPrompt } from "@/lib/speech/whisper";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

describe("learning word fixes from an edit", () => {
  it("turns a few misheard words into heard → correct pairs", () => {
    expect(learnFixes("I left Kestrel Moor in October. Varnu is great, Varnu.", "I left Kestrelmoor in October. Varnoo is great, Varnoo.")).toEqual([
      { heard: "kestrel moor", replacement: "Kestrelmoor" },
      { heard: "varnu", replacement: "Varnoo", capitalized: true },
    ]);
  });

  it("learns a misheard name but not an ordinary word changed into another", () => {
    expect(learnFixes("we met Dana Walker yesterday", "we met Dana Falker yesterday")).toEqual([
      { heard: "walker", replacement: "Falker", capitalized: true },
    ]);
    expect(learnFixes("I put it over there", "I put it over their")).toEqual([]);
  });

  it("ignores case-only changes, deleted words and long rewrites", () => {
    expect(learnFixes("at varnoo we", "at Varnoo we")).toEqual([]);
    expect(learnFixes("so the the team", "so the team")).toEqual([]);
    expect(learnFixes("and then we did a lot of things there", "and then we rebuilt the entire billing platform from scratch")).toEqual([]);
  });

  it("checks a pair before keeping it", () => {
    expect(isUsefulFix("Varnu", "Varnoo")).toBe(true);
    expect(isUsefulFix("Varnu", "varnu.")).toBe(false);
    expect(isUsefulFix("one two three four", "x")).toBe(false);
    expect(normalizePhrase("Varnu's, ")).toBe("varnu's");
  });
});

describe("putting word fixes in", () => {
  const fixes = [
    { heard: "kestrel moor", replacement: "Kestrelmoor" },
    { heard: "varnu", replacement: "Varnoo" },
    { heard: "walker", replacement: "Falker", capitalized: true },
  ];

  it("fixes text, keeping trailing punctuation and paragraph breaks", () => {
    const out = fixText("At Kestrel Moor, we sold. Varnu, then varnu.\n\nA walker met Walker.", fixes);
    expect(out.text).toBe("At Kestrelmoor, we sold. Varnoo, then Varnoo.\n\nA walker met Falker.");
    expect(out.applied).toEqual([
      { heard: "varnu", replacement: "Varnoo", count: 2 },
      { heard: "kestrel moor", replacement: "Kestrelmoor", count: 1 },
      { heard: "walker", replacement: "Falker", count: 1 },
    ]);
  });

  it("gives a timed word the times of the words it replaces", () => {
    const words = [
      { word: "Kestrel", startMs: 100, endMs: 300 },
      { word: "Moor,", startMs: 350, endMs: 600 },
      { word: "yes", startMs: 900, endMs: 1000 },
    ];
    const out = fixWords(words, (w) => w.word, (word, span) => ({ word, startMs: span[0]!.startMs, endMs: span.at(-1)!.endMs }), fixes);
    expect(out.items).toEqual([
      { word: "Kestrelmoor,", startMs: 100, endMs: 600 },
      { word: "yes", startMs: 900, endMs: 1000 },
    ]);
  });

  it("leaves words that are already right alone", () => {
    expect(fixText("Varnoo and Kestrelmoor", fixes).applied).toEqual([]);
  });

  it("primes Whisper with the right spellings, within its prompt length", () => {
    expect(whisperPrompt()).toBe(FILLER_PRIMING_PROMPT);
    expect(whisperPrompt(["Varnoo", "Dana Falker"])).toBe(`${FILLER_PRIMING_PROMPT} Varnoo, Dana Falker.`);
    expect(whisperPrompt(Array.from({ length: 100 }, (_, i) => `Name${i}`)).length).toBeLessThanOrEqual(400);
  });
});

describe("the word-fix list", () => {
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

  async function job() {
    const roleId = await createJob(ctx, { company: "Varnoo", role: "Director", round: null });
    return { roleId, companyId: companyForImport(ctx.database.db, { roleId, company: null })! };
  }
  const fix = { heard: "varnu", replacement: "Varnoo", capitalized: true };

  it("uses a company's fix straight away, and one for every transcript once it is made in two", async () => {
    const { db } = ctx.database;
    const { companyId } = await job();
    expect(companyForImport(db, { roleId: null, company: "varnoo" })).toBe(companyId);
    expect(learnWordFixes(db, "doc-1", companyId, [fix])).toBe(1);
    expect(activeFixes(db, companyId)).toEqual([fix]);
    expect(activeFixes(db, null)).toEqual([]);

    const everyone = { heard: "kestrel moor", replacement: "Kestrelmoor" };
    learnWordFixes(db, "doc-1", null, [everyone]);
    learnWordFixes(db, "doc-1", null, [everyone]);
    expect(activeFixes(db, null)).toEqual([]);
    learnWordFixes(db, "doc-2", null, [everyone]);
    expect(activeFixes(db, null)).toEqual([everyone]);
    expect(activeFixes(db, companyId)).toEqual([fix, everyone]);
    expect(vocabulary(db, companyId, ["Varnoo", "Dana Falker", null])).toEqual(["Varnoo", "Kestrelmoor", "Dana Falker"]);
  });

  it("adds, approves, turns off and deletes fixes", async () => {
    const { db } = ctx.database;
    addWordFix(db, { heard: "Net Lumen", replacement: "Netlumen", companyId: null });
    expect(activeFixes(db, null)).toEqual([{ heard: "net lumen", replacement: "Netlumen" }]);
    expect(() => addWordFix(db, { heard: "same", replacement: "Same", companyId: null })).toThrow(WordFixError);

    learnWordFixes(db, "doc-1", null, [fix]);
    const waiting = listWordFixes(db).find((f) => f.heard === "varnu")!;
    expect(waiting.active).toBe(false);
    updateWordFix(db, waiting.id, { trusted: true });
    expect(listWordFixes(db).find((f) => f.heard === "varnu")?.active).toBe(true);
    updateWordFix(db, waiting.id, { enabled: false });
    // Fixing the same words again doesn't turn it back on.
    learnWordFixes(db, "doc-9", null, [fix]);
    expect(listWordFixes(db).find((f) => f.heard === "varnu")?.active).toBe(false);
    deleteWordFix(db, waiting.id);
    expect(listWordFixes(db).map((f) => f.heard)).toEqual(["net lumen"]);
    expect(() => updateWordFix(db, waiting.id, { enabled: true })).toThrow(WordFixError);
  });

  it("learns from words fixed on a transcript and puts the list into the next recording", async () => {
    const { db } = ctx.database;
    const { roleId } = await job();
    const text = "Thanks for joining. Tell me why Varnu? Sure. I have followed Varnu for two years and like how Varnu ships.";
    const docId = await importSource(ctx, { title: "Screen", kind: "transcript", text, fileName: null, interviewDate: null, consentConfirmed: true, roleId });
    startManualSpeakers(db, docId);
    const parts = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!.speakers!.parts;
    const learned = saveSpeakerEdit(db, docId, {
      speakers: [{ id: "s1", name: "Speaker 1" }],
      assign: parts.map(() => "s1"),
      texts: parts.map((p) => p.text.replaceAll("Varnu", "Varnoo")),
    });
    expect(learned).toBe(1);

    let hinted: SpeechHints | undefined;
    const words = "So why Varnu? Because Varnu ships weekly and I like the team a lot and the product is good too honestly".split(" ");
    const transcriber: SpeechTranscriber = {
      name: "fake transcriber",
      async transcribe(_path, _work, hints) {
        hinted = hints;
        return { text: words.join(" "), words: words.map((word, i) => ({ word, startMs: i * 300, endMs: i * 300 + 200 })), audioSeconds: 10, timing: "word", delivery: null };
      },
    };
    const rec = await importRecording(ctx, dir, transcriber, {
      audio: Buffer.from("FAKE-AUDIO"),
      mimeType: "audio/mpeg",
      fileName: "call.mp3",
      meta: { title: "Call", roleId, interviewDate: null, interviewers: ["Dana Falker"], consentConfirmed: true },
    });
    expect(hinted?.vocabulary).toEqual(["Varnoo", "Dana Falker"]);
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, rec.docId)).get()!;
    expect(doc.parsedText).toContain("So why Varnoo? Because Varnoo ships");
    expect(doc.parsedText).not.toContain("Varnu");
    expect(doc.fixesApplied).toEqual([{ heard: "varnu", replacement: "Varnoo", count: 2 }]);
    expect(doc.wordTimes).toHaveLength(doc.parsedText!.split(/\s+/).length);
  });

  it("puts the list into a labelled transcript on request, as the user's own edit", async () => {
    const { db } = ctx.database;
    const { roleId } = await job();
    addWordFix(db, { heard: "Varnu", replacement: "Varnoo", companyId: null });
    const docId = await importSource(ctx, { title: "Notes", kind: "transcript", text: "We talked about Varnu. Varnu ships weekly.", fileName: null, interviewDate: null, consentConfirmed: true, roleId });
    expect(() => fixTranscriptWords(db, docId)).toThrow(WordFixError);
    startManualSpeakers(db, docId);
    expect(fixTranscriptWords(db, docId)).toEqual([{ heard: "varnu", replacement: "Varnoo", count: 2 }]);
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc.speakers?.textEdited).toBe(true);
    expect(doc.parsedText).toContain("We talked about Varnoo. Varnoo ships weekly.");
    expect(doc.originalText).toBe("We talked about Varnu. Varnu ships weekly.");
    expect(doc.fixesApplied).toEqual([{ heard: "varnu", replacement: "Varnoo", count: 2 }]);
    expect(fixTranscriptWords(db, docId)).toEqual([]);
  });
});
