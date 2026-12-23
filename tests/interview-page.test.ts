import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { item } from "@/lib/cheatsheet/model";
import { loadConfig } from "@/lib/config";
import { answerLibrary, cheatSheets, companies, interviewers, interviewRounds, questions, questionSources, roles, sourceDocuments } from "@/lib/db/schema";
import { askLines, currentSegment, defaultRunOfShow, timeline, totalMinutes } from "@/lib/jobs/run-of-show";
import { interviewPage, InterviewPageError, questionCards, saveAskQuestions, saveLiveNotes, saveRunOfShow } from "@/lib/services/interview-page";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

describe("run of show", () => {
  it("suggests a plan from the interview's name", () => {
    expect(defaultRunOfShow("Recruiter screen")[0]?.title).toBe("Intro and your background");
    expect(totalMinutes(defaultRunOfShow("Recruiter screen"))).toBe(30);
    expect(defaultRunOfShow("Hiring manager").map((s) => s.title)).toContain("Deep dive: your first 90 days");
    expect(totalMinutes(defaultRunOfShow("Hiring manager"))).toBe(45);
    expect(totalMinutes(defaultRunOfShow("Final panel"))).toBe(60);
    expect(defaultRunOfShow("Demo presentation")[1]?.title).toBe("Understand the problem");
    expect(defaultRunOfShow("Coffee chat").length).toBe(3);
  });

  it("returns a fresh copy each time", () => {
    const a = defaultRunOfShow("Hiring manager");
    a[0]!.title = "Changed";
    expect(defaultRunOfShow("Hiring manager")[0]?.title).toBe("Rapport and intro");
  });

  it("times the parts and finds the current one", () => {
    const plan = [
      { title: "A", minutes: 5, land: "" },
      { title: "B", minutes: 15, land: "" },
      { title: "C", minutes: 10, land: "" },
    ];
    expect(timeline(plan).map((s) => [s.start, s.end])).toEqual([
      [0, 5],
      [5, 20],
      [20, 30],
    ]);
    expect(currentSegment(plan, 0)).toBe(0);
    expect(currentSegment(plan, 5 * 60)).toBe(1);
    expect(currentSegment(plan, 19 * 60 + 59)).toBe(1);
    expect(currentSegment(plan, 45 * 60)).toBe(2);
  });

  it("reads questions to ask one per line, without bullets or repeats", () => {
    expect(askLines("- Where do deals stall?\n\n2. What is next?\n• where do deals stall?\n  ")).toEqual(["Where do deals stall?", "What is next?"]);
    expect(askLines(Array.from({ length: 20 }, (_, i) => `Q${i}`).join("\n"))).toHaveLength(12);
  });
});

describe("interview page service", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  function seed() {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Northwind Ledger" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Director of Solutions Engineering" }).returning().get();
    const other = db.insert(roles).values({ companyId: co.id, title: "Other job" }).returning().get();
    const screen = db.insert(interviewRounds).values({ roleId: job.id, name: "Recruiter screen", date: "2026-12-01" }).returning().get();
    const hm = db.insert(interviewRounds).values({ roleId: job.id, name: "Hiring manager", date: "2026-12-17", time: "14:00" }).returning().get();
    const otherRound = db.insert(interviewRounds).values({ roleId: other.id, name: "Panel", date: "2026-12-20" }).returning().get();
    const doc = db
      .insert(sourceDocuments)
      .values({ kind: "transcript", format: "pasted", title: "Screen", roleId: job.id, roundId: screen.id, consentConfirmed: true })
      .returning()
      .get();
    const lost = db.insert(questions).values({ text: "Tell me about a deal you lost.", category: "behavioral" }).returning().get();
    db.insert(questionSources).values({ questionId: lost.id, sourceDocId: doc.id, roleId: job.id }).run();
    db.insert(answerLibrary)
      .values({
        questionId: lost.id,
        methodology: "classic",
        status: "verified",
        answer: [
          { text: "Insurance renewal, missed the controller.", factIds: [], gap: null, framing: false },
          { text: "Now I map every buyer in week one.", factIds: [], gap: null, framing: false },
        ],
      })
      .run();
    db.insert(cheatSheets)
      .values({
        roundId: hm.id,
        roleId: job.id,
        mode: "prompt_pack",
        content: {
          headline: "Hiring manager round",
          pills: [],
          sections: {
            intro: [item("I lead SE teams that get finance software through security review.")],
            expected: [item("Hire two seniors first.", { label: "How would you build the team?" }), item("", { label: "Tell me about a deal you lost!" })],
            risks: [item("Bridge from audit buyers.", { label: "No accounting background" })],
            ask: [item("Where do deals stall today?"), item("What is next?")],
          },
        },
        sources: [],
      })
      .run();
    return { job, other, screen, hm, otherRound, lost };
  }

  it("gathers the page for one interview of the job", () => {
    const s = seed();
    const p = interviewPage(ctx.database.db, s.job.id, s.hm.id, "2026-12-14");
    expect(p.round.name).toBe("Hiring manager");
    expect(p.number).toBe(2);
    expect(p.isPast).toBe(false);
    expect(p.runOfShowIsDefault).toBe(true);
    expect(p.runOfShow[0]?.title).toBe("Rapport and intro");
    expect(p.askQuestions).toEqual(["Where do deals stall today?", "What is next?"]);
    expect(p.askFromSheet).toBe(true);
    expect(p.prep.length).toBeGreaterThan(0);
  });

  it("builds question cards: earlier rounds first with their best answer, then the sheet, deduplicated by wording", () => {
    const s = seed();
    const p = interviewPage(ctx.database.db, s.job.id, s.hm.id, "2026-12-14");
    const first = p.cards[0]!;
    expect(first.source).toBe("asked_before");
    expect(first.questionId).toBe(s.lost.id);
    expect(first.best?.status).toBe("verified");
    expect(first.best?.text).toBe("Insurance renewal, missed the controller. Now I map every buyer in week one.");
    // The sheet's "deal you lost!" is the same question: dropped.
    expect(p.cards.filter((c) => c.question.toLowerCase().includes("deal you lost"))).toHaveLength(1);
    const sheetCard = p.cards.find((c) => c.source === "cheat_sheet");
    expect(sheetCard?.question).toBe("How would you build the team?");
    expect(sheetCard?.sheetText).toBe("Hire two seniors first.");
    expect(p.cards.find((c) => c.source === "knockout")?.question).toBe("They may push on: No accounting background");
  });

  it("matches a question to the person on the panel who asked it before, whatever the capitals, and leaves the rest open", () => {
    const s = seed();
    const { db } = ctx.database;
    const asker = db.insert(interviewers).values({ name: "jordan HALE" }).returning().get();
    db.update(questionSources).set({ interviewerId: asker.id }).run();
    const people = [
      { id: "p-casey", name: "Casey Brandt" },
      { id: "p-jordan", name: "Jordan Hale" },
    ];
    const input = { roleId: s.job.id, roundId: s.hm.id, earlierRoundIds: [s.screen.id], sheet: null };
    expect(questionCards(db, { ...input, people })[0]?.personIds).toEqual(["p-jordan"]);
    // Someone who is not on this interview: anyone may ask it.
    expect(questionCards(db, { ...input, people: people.slice(0, 1) })[0]?.personIds).toEqual([]);
    expect(questionCards(db, input)[0]?.personIds).toEqual([]);
  });

  it("does not show later or other jobs' questions as asked before", () => {
    const s = seed();
    const p = interviewPage(ctx.database.db, s.job.id, s.screen.id, "2026-12-14");
    expect(p.cards.some((c) => c.source === "asked_before")).toBe(false);
  });

  it("refuses an interview that belongs to another job", () => {
    const s = seed();
    expect(() => interviewPage(ctx.database.db, s.job.id, s.otherRound.id)).toThrow(InterviewPageError);
    expect(() => saveLiveNotes(ctx.database.db, s.job.id, s.otherRound.id, "x")).toThrow(InterviewPageError);
    expect(() => saveRunOfShow(ctx.database.db, s.other.id, s.hm.id, null)).toThrow(InterviewPageError);
    expect(() => saveAskQuestions(ctx.database.db, s.other.id, s.hm.id, "Q")).toThrow(InterviewPageError);
  });

  it("saves, validates and resets the run of show", () => {
    const s = seed();
    const { db } = ctx.database;
    saveRunOfShow(db, s.job.id, s.hm.id, [
      { title: "Intro", minutes: "5", land: "Two lines" },
      { title: "Questions", minutes: 25, land: "" },
    ]);
    let p = interviewPage(db, s.job.id, s.hm.id, "2026-12-14");
    expect(p.runOfShowIsDefault).toBe(false);
    expect(p.runOfShow).toEqual([
      { title: "Intro", minutes: 5, land: "Two lines" },
      { title: "Questions", minutes: 25, land: "" },
    ]);
    expect(() => saveRunOfShow(db, s.job.id, s.hm.id, [{ title: "Too long", minutes: 999, land: "" }])).toThrow();
    expect(() => saveRunOfShow(db, s.job.id, s.hm.id, Array.from({ length: 9 }, () => ({ title: "x", minutes: 1, land: "" })))).toThrow();
    saveRunOfShow(db, s.job.id, s.hm.id, null);
    p = interviewPage(db, s.job.id, s.hm.id, "2026-12-14");
    expect(p.runOfShowIsDefault).toBe(true);
  });

  it("keeps the user's own questions to ask, and goes back to the sheet's when cleared", () => {
    const s = seed();
    const { db } = ctx.database;
    expect(saveAskQuestions(db, s.job.id, s.hm.id, "Mine one\nMine two")).toBe(2);
    let p = interviewPage(db, s.job.id, s.hm.id, "2026-12-14");
    expect(p.askQuestions).toEqual(["Mine one", "Mine two"]);
    expect(p.askFromSheet).toBe(false);
    saveAskQuestions(db, s.job.id, s.hm.id, "  \n ");
    p = interviewPage(db, s.job.id, s.hm.id, "2026-12-14");
    expect(p.askQuestions).toEqual(["Where do deals stall today?", "What is next?"]);
  });

  it("saves live notes with a time, clears them when emptied, and caps their length", () => {
    const s = seed();
    const { db } = ctx.database;
    const at = new Date("2026-12-17T19:12:00Z");
    saveLiveNotes(db, s.job.id, s.hm.id, "06:10 asked about team size", at);
    let p = interviewPage(db, s.job.id, s.hm.id, "2026-12-18");
    expect(p.liveNotes).toBe("06:10 asked about team size");
    expect(p.liveNotesAt?.getTime()).toBe(at.getTime());
    expect(p.isPast).toBe(true);
    saveLiveNotes(db, s.job.id, s.hm.id, "   ");
    p = interviewPage(db, s.job.id, s.hm.id, "2026-12-18");
    expect(p.liveNotes).toBe("");
    expect(p.liveNotesAt).toBeNull();
    expect(() => saveLiveNotes(db, s.job.id, s.hm.id, "x".repeat(20_001))).toThrow();
  });
});
