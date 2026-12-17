import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { ClaudeClient } from "@/lib/ai/client";
import { AI_FEATURE_IDS } from "@/lib/ai/features";
import { GROUPED_FEATURES } from "@/lib/ai/providers";
import { personDetailsInput, PersonDetailsTooLongError, resolvePersonDetails } from "@/lib/ai/person-details";
import { thankYouInput } from "@/lib/ai/thank-you";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewers, personDetails, sourceDocuments } from "@/lib/db/schema";
import { peopleItems } from "@/lib/services/cheat-sheets";
import { addPerson, companyPeople, deletePerson, mergePerson } from "@/lib/services/companies";
import { createJob, getJob } from "@/lib/services/jobs";
import {
  addPersonDetail,
  deletePersonDetail,
  detailsForPeople,
  detailsFromSource,
  discardFindings,
  findingsView,
  matchPerson,
  noteDetails,
  PersonDetailsError,
  runPersonDetails,
  saveFindings,
  setDetailInNotes,
  sourceParts,
} from "@/lib/services/person-details";
import { saveSpeakerEdit, startManualSpeakers } from "@/lib/services/speakers";
import { importSource } from "@/lib/services/sources";
import { deleteSource } from "@/lib/services/source-delete";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

const PARTS = [
  { name: "Ana Ruiz", text: "Thanks for the time. I moved from support into presales in 2017 and built this team from three to twenty." },
  { name: "You", text: "I ran the billing migration at Ostrava Labs and I train for marathons too." },
  { name: "Ana Ruiz", text: "Sorry if I sound tired, still recovering from a twenty miler, the lakeside marathon is in October." },
  { name: "Ana Ruiz", text: "I would love to see that demo rubric if you can share it." },
];

describe("what interviewers shared, from Claude's answer", () => {
  it("keeps only real quotes from interviewers' parts, with a known kind and no repeats", () => {
    const found = resolvePersonDetails(
      {
        details: [
          { part: 0, speaker: "Ana Ruiz", kind: "background", detail: "Moved from support into presales in 2017", quote: "I moved from support into presales in 2017" },
          { part: 0, speaker: "Ana Ruiz", kind: "background", detail: "Moved from support into presales in 2017.", quote: "I moved from support into presales" },
          { part: 1, speaker: "Ana Ruiz", kind: "personal", detail: "Trains for marathons", quote: "I train for marathons too" },
          { part: 2, speaker: "", kind: "personal", detail: "Training for a marathon in October", quote: "the lakeside marathon is in October" },
          { part: 3, speaker: "Ana Ruiz", kind: "follow_up", detail: "Send her the demo rubric", quote: "see that demo rubric if you can share it" },
          { part: 3, speaker: "Ana Ruiz", kind: "health", detail: "Is tired", quote: "I would love" },
          { part: 2, speaker: "Ana Ruiz", kind: "priorities", detail: "Wants faster demos", quote: "We need faster demos" },
          { part: 9, speaker: "Ana Ruiz", kind: "background", detail: "Nowhere", quote: "Thanks" },
          { part: 0, speaker: "You", kind: "background", detail: "The candidate's line", quote: "Thanks for the time" },
        ],
      },
      PARTS,
    );
    expect(found.map((f) => [f.part, f.kind, f.speaker])).toEqual([
      [0, "background", "Ana Ruiz"],
      [2, "personal", "Ana Ruiz"],
      [3, "follow_up", "Ana Ruiz"],
    ]);
  });

  it("sends numbered parts with times and names, the panel, and refuses one too long", () => {
    const input = personDetailsInput({ parts: PARTS, startMs: [0, 65_000, 130_000, 200_000], exact: true, panel: ["Ana Ruiz"], round: "Hiring manager", company: "Larkspur Data" });
    expect(input).toContain("Interview: Hiring manager at Larkspur Data");
    expect(input).toContain("Interviewers expected: Ana Ruiz");
    expect(input).toContain("[1] (1:05) You: I ran the billing migration");
    expect(input).toContain('"You" is the candidate');
    const unlabeled = personDetailsInput({ parts: [{ name: "", text: "Hello" }], startMs: [0], exact: false, panel: [], round: null });
    expect(unlabeled).toContain("Speakers are not labeled.");
    expect(unlabeled).toContain("[0] (~0:00) Hello");
    expect(() => personDetailsInput({ parts: [{ name: "", text: "x".repeat(160_000) }], startMs: [0], exact: false, panel: [] })).toThrow(PersonDetailsTooLongError);
  });

  it("matches a speaker's name to one person, or leaves it for the user", () => {
    const people = [
      { id: "a", name: "Ana Ruiz", title: null },
      { id: "b", name: "Ben Okafor", title: null },
      { id: "c", name: "Ana Lind", title: null },
    ];
    expect(matchPerson("ana ruiz", people)).toBe("a");
    expect(matchPerson("Ben", people)).toBe("b");
    expect(matchPerson("Ana", people)).toBeNull();
    expect(matchPerson("You", people)).toBeNull();
    expect(matchPerson("Speaker 2", people)).toBeNull();
  });

  it("is a registered feature in a task group, with a SECURITY.md row", () => {
    expect(AI_FEATURE_IDS).toContain("person-details");
    expect(GROUPED_FEATURES).toContain("person-details");
    expect(readFileSync("SECURITY.md", "utf8")).toContain("| What interviewers shared |");
  });

  it("puts lines the user marked for notes in the thank-you prompt, per person", () => {
    const input = thankYouInput({
      roundName: "Hiring manager",
      date: "2026-12-04",
      interviewers: ["Ana Ruiz"],
      topics: "- Demo rubric",
      wentWell: "",
      nextSteps: "",
      jobBrief: null,
      shared: [{ name: "Ana Ruiz", lines: ["Follow-up: Send her the demo rubric"] }],
    });
    expect(input).toContain("<what_they_shared>\nAna Ruiz:\n- Follow-up: Send her the demo rubric\n</what_they_shared>");
    expect(thankYouInput({ roundName: "x", date: "y", interviewers: [], topics: "", wentWell: "", nextSteps: "", jobBrief: null })).not.toContain("what_they_shared");
  });

  it("prints shared lines on the cheat sheet's people section, whole lines only", () => {
    const items = peopleItems([
      { name: "Ana Ruiz", title: "VP", role: "Hiring manager", profile: null, shared: ["Follow-up: Send her the demo rubric", `Personal: ${"x".repeat(400)}`] },
    ]);
    expect(items.map((i) => [i.label, i.text])).toEqual([
      ["Ana Ruiz", "Hiring manager · VP"],
      ["Follow-up", "Send her the demo rubric"],
    ]);
  });
});

describe("keeping what interviewers shared on people", () => {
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

  const fakeClient = (details: unknown[], seen: { input?: string } = {}) =>
    ({
      async generateStructured(req: { input: string; feature: string }) {
        expect(req.feature).toBe("person-details");
        seen.input = req.input;
        return { data: { details }, model: "test", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 } };
      },
    }) as unknown as ClaudeClient;

  async function setup() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Hiring manager", date: "2026-12-04", time: "14:00", interviewers: [{ name: "Ana Ruiz", role: "Hiring manager" }], notes: null },
    });
    const job = getJob(db, roleId);
    const roundId = job?.rounds[0]?.id ?? "";
    const companyId = job?.companyId ?? "";
    const docId = await importSource(ctx, {
      title: "HM call",
      kind: "transcript",
      text: PARTS.map((p) => p.text).join("\n\n"),
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
      roleId,
      roundId,
    });
    startManualSpeakers(db, docId);
    saveSpeakerEdit(db, docId, {
      speakers: [
        { id: "s1", name: "Ana Ruiz" },
        { id: "s2", name: "You" },
      ],
      assign: PARTS.map((p) => (p.name === "You" ? "s2" : "s1")),
      texts: PARTS.map((p) => p.text),
    });
    const ana = db.select().from(interviewers).where(eq(interviewers.name, "Ana Ruiz")).get();
    return { db, roleId, roundId, companyId, docId, anaId: ana?.id ?? "" };
  }

  it("finds details, matches them to the panel, and keeps only what is ticked", async () => {
    const { db, docId, companyId, anaId, roundId } = await setup();
    const benId = addPerson(db, companyId, { name: "Ben Okafor", title: "SE manager", interviewRole: null, team: null, linkedinUrl: null, notes: null });
    const seen: { input?: string } = {};
    const n = await runPersonDetails(
      db,
      fakeClient(
        [
          { part: 0, speaker: "Ana Ruiz", kind: "background", detail: "Moved from support into presales in 2017", quote: "I moved from support into presales in 2017" },
          { part: 2, speaker: "Ana Ruiz", kind: "personal", detail: "Training for a marathon in October", quote: "the lakeside marathon is in October" },
          { part: 3, speaker: "Ana Ruiz", kind: "follow_up", detail: "Send her the demo rubric", quote: "see that demo rubric if you can share it" },
        ],
        seen,
      ),
      docId,
    );
    expect(n).toBe(3);
    expect(seen.input).toContain("Interviewers expected: Ana Ruiz, Ben Okafor");
    expect(seen.input).toContain("[1] (~");
    const view = findingsView(db, docId);
    expect(view?.people.map((p) => p.name)).toEqual(["Ana Ruiz", "Ben Okafor"]);
    expect(view?.items.map((i) => i.interviewerId)).toEqual([anaId, anaId, anaId]);

    // A ticked line needs a person from this source; nothing is saved when one is missing.
    expect(() =>
      saveFindings(db, docId, [{ index: 0, keep: true, interviewerId: null, kind: "background", detail: "Moved from support into presales in 2017" }]),
    ).toThrow(PersonDetailsError);
    expect(detailsFromSource(db, docId)).toHaveLength(0);

    const saved = saveFindings(db, docId, [
      { index: 0, keep: true, interviewerId: anaId, kind: "background", detail: "Support to presales, 2017" },
      { index: 1, keep: false, interviewerId: anaId, kind: "personal", detail: "Training for a marathon in October" },
      { index: 2, keep: true, interviewerId: anaId, kind: "follow_up", detail: "Send her the demo rubric" },
    ]);
    expect(saved).toBe(2);
    expect(findingsView(db, docId)).toBeNull();
    const kept = detailsForPeople(db, [anaId]).get(anaId) ?? [];
    expect(kept.map((d) => [d.kind, d.detail, d.useInNotes])).toEqual([
      ["follow_up", "Send her the demo rubric", true],
      ["background", "Support to presales, 2017", false],
    ]);
    expect(kept[0]?.round?.id).toBe(roundId);
    expect(kept[0]?.quote).toBe("see that demo rubric if you can share it");
    expect(companyPeople(db, companyId).find((p) => p.id === anaId)?.details).toHaveLength(2);

    // Only lines marked for notes reach a thank-you note.
    expect(noteDetails(db, [anaId]).get(anaId)).toEqual(["Follow-up: Send her the demo rubric"]);
    const background = kept.find((d) => d.kind === "background")?.id ?? "";
    setDetailInNotes(db, companyId, background, true);
    expect(noteDetails(db, [anaId]).get(anaId)).toHaveLength(2);

    // Hand-added lines: no repeats, only people this source (or company) has.
    expect(addPersonDetail(db, { interviewerId: anaId, kind: "follow_up", detail: "send her the demo rubric" }, { docId })).toBe(false);
    expect(addPersonDetail(db, { interviewerId: benId, kind: "priorities", detail: "Wants SEs in deals earlier" }, { companyId })).toBe(true);
    expect(() => addPersonDetail(db, { interviewerId: benId, kind: "priorities", detail: "x" }, { companyId: "other" })).toThrow(PersonDetailsError);

    // Merging moves the lines; removing a person takes theirs with them.
    mergePerson(db, companyId, benId, anaId);
    expect(detailsForPeople(db, [anaId]).get(anaId)).toHaveLength(3);
    deletePersonDetail(db, companyId, background);
    expect(detailsForPeople(db, [anaId]).get(anaId)).toHaveLength(2);
    deletePerson(db, companyId, anaId);
    expect(db.select().from(personDetails).all()).toHaveLength(0);
  });

  it("keeps the lines when the transcript is deleted, and can discard findings", async () => {
    const { db, docId, anaId } = await setup();
    await runPersonDetails(db, fakeClient([{ part: 3, speaker: "Ana Ruiz", kind: "follow_up", detail: "Send her the demo rubric", quote: "demo rubric" }]), docId);
    discardFindings(db, docId);
    expect(findingsView(db, docId)).toBeNull();
    await runPersonDetails(db, fakeClient([{ part: 3, speaker: "Ana Ruiz", kind: "follow_up", detail: "Send her the demo rubric", quote: "demo rubric" }]), docId);
    saveFindings(db, docId, [{ index: 0, keep: true, interviewerId: anaId, kind: "follow_up", detail: "Send her the demo rubric" }]);
    await deleteSource(ctx, docId, "everything");
    const [d] = detailsForPeople(db, [anaId]).get(anaId) ?? [];
    expect(d).toMatchObject({ detail: "Send her the demo rubric", sourceDocId: null });
  });

  it("reads an unlabeled transcript by its paragraphs", async () => {
    const { db, docId } = await setup();
    db.update(sourceDocuments).set({ speakers: null }).where(eq(sourceDocuments.id, docId)).run();
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
    const { parts, exact } = sourceParts(doc ?? { speakers: null, parsedText: "" });
    expect(parts).toHaveLength(4);
    expect(parts.every((p) => p.name === "")).toBe(true);
    expect(exact).toBe(false);
    const seen: { input?: string } = {};
    await runPersonDetails(db, fakeClient([], seen), docId);
    expect(seen.input).toContain("Speakers are not labeled.");
    expect(findingsView(db, docId)?.items).toEqual([]);
  });
});
