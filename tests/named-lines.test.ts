import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { labelMessage } from "@/lib/app/speaker-run";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import { partsText, speakersFromNamedLines } from "@/lib/ingest/transcript-speakers";
import { importSource } from "@/lib/services/sources";
import {
  applyNamedLines,
  clearSpeakers,
  hasNamedLines,
  labelTranscriptSpeakers,
  SpeakerError,
} from "@/lib/services/speakers";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const COLON_STYLE = [
  "Panel interview, Larkspur Data",
  "Ana Ruiz: Thanks for joining. How are you doing?",
  "You: Doing well, thanks.",
  "Ana Ruiz: Great. Walk me through a launch you led.",
  "[00:01:12] You: At Ostrava Labs I led the billing migration.",
  "We cut failed invoices by half.",
  "Ben Okafor (00:02:40): What would you do differently?",
  "you: Bring finance in earlier.",
].join("\n");

const HEADER_STYLE = [
  "03:45 Ana Ruiz - Larkspur",
  "Hello there.",
  "05:13 Priya Nair",
  "Hi Ana, how are you?",
  "05:17 Priya Nair",
  "Doing well.",
  "05:22 Ana Ruiz - Larkspur",
  "Are you based in Austin?",
].join("\n");

const words = (s: string) => s.split(/\s+/).filter(Boolean);

describe("speaker names already in a transcript", () => {
  it("reads \"Name: words\" lines, takes the names and times out and keeps every other word", () => {
    const value = speakersFromNamedLines(COLON_STYLE)!;
    expect(value.labeledBy).toBe("text");
    expect(value.speakers.map((s) => s.name)).toEqual(["Notes", "Ana Ruiz", "You", "Ben Okafor"]);
    // The lines above the first turn are kept, under Notes.
    expect(value.parts.slice(0, 2)).toEqual([
      { speaker: "s0", text: "Panel interview, Larkspur Data" },
      { speaker: "s1", text: "Thanks for joining. How are you doing?" },
    ]);
    // A line with no name carries on the turn above it; "you" is the user.
    expect(value.parts.filter((p) => p.speaker === "s2").map((p) => p.text)).toEqual([
      "Doing well, thanks.",
      "At Ostrava Labs I led the billing migration. We cut failed invoices by half.",
      "Bring finance in earlier.",
    ]);
    expect(words(partsText(value))).not.toContain("Ruiz:");
    expect(partsText(value)).not.toMatch(/00:0/);
  });

  it("treats a named-looking line at the top whose name never comes back as part of the heading", () => {
    const value = speakersFromNamedLines(`Recorded with: a speech model on this computer\n${COLON_STYLE}`)!;
    expect(value.speakers[0]).toEqual({ id: "s0", name: "Notes" });
    expect(value.parts[0]!.text).toBe("Recorded with: a speech model on this computer Panel interview, Larkspur Data");
  });

  it("reads a time and a name above each turn, joining one person's lines into one turn", () => {
    const value = speakersFromNamedLines(HEADER_STYLE)!;
    expect(value.speakers.map((s) => s.name)).toEqual(["Ana Ruiz - Larkspur", "Priya Nair"]);
    expect(value.parts.map((p) => [p.speaker, p.text])).toEqual([
      ["s1", "Hello there."],
      ["s2", "Hi Ana, how are you? Doing well."],
      ["s1", "Are you based in Austin?"],
    ]);
  });

  it("leaves ordinary text alone", () => {
    expect(speakersFromNamedLines("Thanks for making time today. Can you walk me through a launch?")).toBeNull();
    // One name only is not a conversation.
    expect(speakersFromNamedLines("Note: one.\nNote: two.\nNote: three.")).toBeNull();
    // Too much text before the first name.
    expect(
      speakersFromNamedLines(["a", "b", "c", "d", "e", "f", "g", "Ana: hi", "Ben: hi", "Ana: bye"].join("\n")),
    ).toBeNull();
    // Too few named lines.
    expect(speakersFromNamedLines("Ana: hi\nBen: hello")).toBeNull();
  });
});

describe("using the names on a saved transcript", () => {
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

  const importText = (text: string) =>
    importSource(ctx, {
      title: "Panel transcript",
      kind: "transcript",
      text,
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
      roleId: null,
      roundId: null,
      panel: [],
    });
  const row = (docId: string) =>
    ctx.database.db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;

  it("labels from the names with no Claude key, and Undo puts back the text as imported", async () => {
    const { db } = ctx.database;
    const docId = await importText(HEADER_STYLE);
    expect(hasNamedLines(db, docId)).toBe(true);
    const outcome = applyNamedLines(db, docId);
    expect(labelMessage(outcome)).toBe(
      "Speakers labeled from the names in the transcript: 2 people. Check the names on the transcript.",
    );
    const labeled = row(docId);
    expect(labeled.speakers?.labeledBy).toBe("text");
    expect(labeled.speakers?.textEdited).toBe(true);
    expect(labeled.parsedText).toBe(
      "Ana Ruiz - Larkspur: Hello there.\n\nPriya Nair: Hi Ana, how are you? Doing well.\n\nAna Ruiz - Larkspur: Are you based in Austin?",
    );
    expect(labeled.originalText).toBe(HEADER_STYLE);
    clearSpeakers(db, docId);
    expect(row(docId).parsedText).toBe(HEADER_STYLE);
  });

  it("says there are no names to use on plain text, and without a key or recording points to a cleaned transcript", async () => {
    const { db } = ctx.database;
    const docId = await importText("Thanks for making time today. Can you walk me through a launch?");
    expect(hasNamedLines(db, docId)).toBe(false);
    expect(() => applyNamedLines(db, docId)).toThrow(SpeakerError);
    await expect(labelTranscriptSpeakers(db, null, docId)).rejects.toThrow(/already names who said what/);
  });
});
