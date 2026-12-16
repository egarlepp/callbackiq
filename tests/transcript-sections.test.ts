import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { AI_FEATURE_IDS } from "@/lib/ai/features";
import { resolveSections, sectionsInput, SectionsTooLongError } from "@/lib/ai/transcript-sections";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewRounds, sourceDocuments, type RunOfShowSegment } from "@/lib/db/schema";
import { deletePart } from "@/lib/ingest/speaker-edits";
import { compareRunOfShow, overtimeOf, sectionOfPart, sectionViews } from "@/lib/ingest/transcript-sections";
import { callLengthOf, callLengthPhrase } from "@/lib/jobs/call-length";
import { createJob, getJob } from "@/lib/services/jobs";
import { importSource } from "@/lib/services/sources";
import { clearSpeakers, saveSpeakerEdit, startManualSpeakers } from "@/lib/services/speakers";
import { roundShows, SectionsError, splitTranscriptSections } from "@/lib/services/transcript-sections";
import { readFileSync } from "node:fs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const PLAN: RunOfShowSegment[] = [
  { title: "Rapport and intro", minutes: 5, land: "Who you are in 20 seconds." },
  { title: "Their questions", minutes: 15, land: "Two numbers per answer." },
  { title: "Your questions and close", minutes: 10, land: "Next steps." },
];
const MIN = 60_000;
const parts = (starts: number[]) => starts.map((m, i) => ({ text: `part ${i} has five words`, startMs: m * MIN }));

describe("sections of a call", () => {
  it("keeps Claude's sections in order, starting at the first part, with real planned parts", () => {
    const req = { parts: [{ name: "Ana", text: "a" }, { name: "You", text: "b" }, { name: "Ana", text: "c" }, { name: "You", text: "d" }], planned: PLAN };
    const out = resolveSections(
      {
        sections: [
          { start: 2, title: "Pay and timing", planned: 7, summary: "They covered pay." },
          { start: 1, title: "Billing story", planned: 1, summary: "You told the billing story." },
          { start: 1, title: "Duplicate", planned: 1, summary: "" },
          { start: 99, title: "  ", planned: -1, summary: "x".repeat(400) },
        ],
      },
      req,
    );
    expect(out.map((s) => [s.startPart, s.title, s.plannedIndex])).toEqual([
      [0, "Billing story", 1],
      [2, "Pay and timing", null],
      [3, "Untitled section", null],
    ]);
    expect(out[2]?.summary).toHaveLength(300);
    expect(resolveSections({ sections: [] }, req)).toEqual([{ startPart: 0, title: "The whole call", plannedIndex: null, summary: "" }]);
  });

  it("sends numbered parts with times, speakers and the plan", () => {
    const input = sectionsInput({
      parts: [{ name: "Ana Ruiz", text: "Hello there." }, { name: "You", text: "Hi." }],
      startMs: [0, 65_000],
      exact: false,
      planned: PLAN,
      round: "Hiring manager",
    });
    expect(input).toContain("Interview: Hiring manager");
    expect(input).toContain("[1] Their questions, 15 min. Land: Two numbers per answer.");
    expect(input).toContain("[1] (~1:05) You: Hi.");
    expect(sectionsInput({ parts: [], startMs: [], exact: true, planned: [] })).toContain("Plan: none was made for this call.");
    expect(() => sectionsInput({ parts: [{ name: "x", text: "w ".repeat(80_000) }], startMs: [0], exact: true, planned: [] })).toThrow(SectionsTooLongError);
  });

  it("sets the plan beside what happened, with minutes over and under", () => {
    // Intro 0-3, questions 3-25, back to intro? no: tangent 25-28, questions again 28-31, close 31-.
    const p = parts([0, 3, 10, 25, 28, 31]);
    const { views, exact } = sectionViews(
      [
        { startPart: 0, title: "Intro", plannedIndex: 0, summary: "" },
        { startPart: 1, title: "Their questions", plannedIndex: 1, summary: "" },
        { startPart: 3, title: "Office move", plannedIndex: null, summary: "" },
        { startPart: 4, title: "More questions", plannedIndex: 1, summary: "" },
      ],
      p,
    );
    expect(exact).toBe(true);
    expect(views.map((v) => [v.startPart, v.endPart, v.startMs / MIN])).toEqual([
      [0, 1, 0],
      [1, 3, 3],
      [3, 4, 25],
      [4, 6, 28],
    ]);
    expect(sectionOfPart(views, 2)).toBe(1);
    expect(sectionOfPart(views, 5)).toBe(3);
    const { rows, plannedMinutes, actualMinutes, overtimeMinutes, slotEndMs } = compareRunOfShow(PLAN, views);
    expect(plannedMinutes).toBe(30);
    expect(actualMinutes).toBe(31);
    // The plan's 30 minutes is the call's length: the last section runs a minute past it.
    expect(overtimeMinutes).toBe(1);
    expect(slotEndMs).toBe(30 * MIN);
    expect(rows.map((r) => r.overtimeMs > 0)).toEqual([false, false, false, true, false]);
    expect(overtimeOf(25 * MIN, 35 * MIN, 30 * MIN)).toBe(5 * MIN);
    expect(overtimeOf(31 * MIN, 35 * MIN, 30 * MIN)).toBe(4 * MIN);
    expect(overtimeOf(0, 35 * MIN, null)).toBe(0);
    // A call booked for 25 minutes runs 6 over; one booked for 45 runs none, whatever the plan says.
    expect(compareRunOfShow(PLAN, views, 25)).toMatchObject({ plannedMinutes: 30, overtimeMinutes: 6, slotEndMs: 25 * MIN });
    expect(compareRunOfShow(PLAN, views, 45)).toMatchObject({ overtimeMinutes: 0, slotEndMs: 45 * MIN });
    expect(compareRunOfShow(PLAN, views, 45).rows.every((r) => r.overtimeMs === 0)).toBe(true);
    expect(rows.map((r) => [r.planned?.title ?? null, r.actual?.title ?? null, r.again, r.overMinutes])).toEqual([
      ["Rapport and intro", "Intro", false, -2],
      // 22 minutes plus the 3 + a few seconds when they came back to it.
      ["Their questions", "Their questions", false, 10],
      [null, "Office move", false, null],
      ["Their questions", "More questions", true, null],
      ["Your questions and close", null, false, -10],
    ]);
  });

  it("measures over time from the booked call length, else the plan's total", () => {
    expect(callLengthOf(60, true, 45)).toEqual({ minutes: 60, source: "invite" });
    expect(callLengthOf(50, false, 45)).toEqual({ minutes: 50, source: "set" });
    expect(callLengthOf(null, false, 45)).toEqual({ minutes: 45, source: "plan" });
    expect(callLengthOf(null, false, 0)).toBeNull();
    expect(callLengthPhrase({ minutes: 60, source: "invite" })).toContain("60-min slot on your calendar invite");
  });

  it("keeps each part's section with it when a part is deleted in the editor", () => {
    const state = { speakers: [{ id: "s1", name: "You" }], assign: ["s1", "s1", "s1"], texts: ["a", "b", "c"], sections: [0, 0, 1] };
    expect(deletePart(state, 0).sections).toEqual([0, 1]);
  });

  it("is listed with the other Claude calls", () => {
    expect(AI_FEATURE_IDS).toContain("transcript-sections");
    expect(readFileSync("SECURITY.md", "utf8")).toContain("| Run of show from a transcript |");
  });
});

describe("splitting a transcript against the interview's plan", () => {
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

  const SPEECH =
    "Thanks for making time today. Can you walk me through a launch you led? Sure. At Ostrava Labs I led the billing migration for forty customers. We cut failed invoices by half in one quarter. What would you do differently? I would bring finance in earlier. Do you have questions for me? What does the team need most this year?";
  const LONG = Array.from({ length: 6 }, (_, i) => `${SPEECH} That was round ${i}.`).join(" ");

  it("asks Claude with the plan, stores the sections, and shows them on the interview", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Hiring manager", date: "2026-12-04", time: "14:00", interviewers: [], notes: null },
    });
    const roundId = getJob(db, roleId)?.rounds[0]?.id ?? "";
    db.update(interviewRounds).set({ runOfShow: PLAN }).where(eq(interviewRounds.id, roundId)).run();
    const docId = await importSource(ctx, { title: "HM call", kind: "transcript", text: LONG, fileName: null, interviewDate: null, consentConfirmed: true, roleId, roundId });

    let sent = "";
    const client = {
      async generateStructured(req: { input: string; feature: string }) {
        sent = req.input;
        expect(req.feature).toBe("transcript-sections");
        return {
          data: {
            sections: [
              { start: 0, title: "Rapport and intro", planned: 0, summary: "Greetings." },
              { start: 1, title: "Their questions", planned: 1, summary: "The launch story." },
            ],
          },
          model: "test",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
        };
      },
    } as unknown as ClaudeClient;

    await expect(splitTranscriptSections(db, client, docId)).rejects.toBeInstanceOf(SectionsError);
    expect(roundShows(db, roundId)[0]).toMatchObject({ labelled: false, sections: null });

    startManualSpeakers(db, docId);
    expect(await splitTranscriptSections(db, client, docId)).toBe(2);
    expect(sent).toContain("Interview: Hiring manager");
    expect(sent).toContain("[2] Your questions and close, 10 min");
    const [show] = roundShows(db, roundId);
    expect(show?.sections?.map((s) => s.title)).toEqual(["Rapport and intro", "Their questions"]);
    expect(show?.rows.at(-1)).toMatchObject({ planned: { title: "Your questions and close" }, actual: null });
    expect(show).toMatchObject({ outdated: false, planChanged: false, exact: false });
    expect(show?.call).toEqual({ minutes: 30, source: "plan" });
    db.update(interviewRounds).set({ durationMinutes: 60 }).where(eq(interviewRounds.id, roundId)).run();
    expect(roundShows(db, roundId)[0]?.call).toEqual({ minutes: 60, source: "set" });
    expect(roundShows(db, roundId)[0]?.slotEndMs).toBe(60 * MIN);

    // Editing the transcript or the plan marks the comparison as out of date.
    const speakers = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()?.speakers;
    saveSpeakerEdit(db, docId, { speakers: [{ id: "s1", name: "You" }], assign: speakers?.parts.map(() => "s1") ?? [], texts: speakers?.parts.map((p, i) => (i === 0 ? "Thanks for the time." : p.text)) });
    db.update(interviewRounds).set({ runOfShow: PLAN.slice(0, 2) }).where(eq(interviewRounds.id, roundId)).run();
    expect(roundShows(db, roundId)[0]).toMatchObject({ outdated: true, planChanged: true });

    // Taking the labels off takes the sections with them.
    clearSpeakers(db, docId);
    expect(db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()?.sections).toBeNull();
  });
});
