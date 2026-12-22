import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { hiringSteps, prepItems } from "@/lib/db/schema";
import { cleanKindSteps, kindStepKey, lineOffset, lineStepKey, prepPlan, type RoundPrepInput } from "@/lib/jobs/prep";
import { roundKind } from "@/lib/jobs/round-catalog";
import { addStep, bookStep } from "@/lib/services/hiring-process";
import { createJob } from "@/lib/services/jobs";
import {
  addPrepStep,
  editPrepStep,
  kindStepSettings,
  movePrepStep,
  resetKindSteps,
  resetPrepSteps,
  roundPrep,
  roundPrepPlan,
  savePrepStepsForKind,
  setPrepDone,
  setPrepStepHidden,
} from "@/lib/services/prep-steps";
import { kindEdits, roundState } from "@/lib/services/round-requirements";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only.
const TODAY = "2026-12-10";
const DATE = "2026-12-20";
const live: RoundPrepInput = {
  template: "live",
  lines: [
    { text: "Find out the format: how long, who plays what", origin: "kind", done: false },
    { text: "Build an eight-slide deck on the Q3 pipeline", origin: "document", done: true },
    { text: "Run it out loud against the clock", origin: "round", done: false },
  ],
  questions: 3,
};
const plan = (over: Partial<Parameters<typeof prepPlan>[0]> = {}) => prepPlan({ roundDate: DATE, today: TODAY, stored: [], auto: new Set(), round: live, ...over });
const ids = (steps: readonly { id: string }[]) => steps.map((s) => s.id);

describe("the prep plan for a round", () => {
  it("lists the round's own lines with who wrote them, then the every-round set, and drops the general steps the round already covers", () => {
    const { steps, off } = plan();
    expect(off).toEqual([]);
    const own = steps.filter((s) => s.group === "round");
    expect(own.filter((s) => s.line).map((s) => [s.title, s.source, s.done])).toEqual([
      ["Find out the format: how long, who plays what", "kind", false],
      ["Build an eight-slide deck on the Q3 pipeline", "document", true],
      ["Run it out loud against the clock", "yours", false],
    ]);
    expect(steps.find((s) => s.id === "practice")).toMatchObject({ title: "Drill the 3 questions to expect", link: "drill", group: "round" });
    expect(steps.find((s) => s.id === "mock")).toMatchObject({ title: "Run a full mock of this round", link: "round-mock" });
    expect(ids(steps.filter((s) => s.group === "every"))).toEqual(["sheet", "logistics", "debrief", "thanks"]);
    expect(ids(steps.filter((s) => s.group === "job"))).toEqual(["cv", "analyze", "research"]);
    for (const gone of ["stories", "ask", "reread"]) expect(ids(steps)).not.toContain(gone);
    // Soonest due last.
    expect(steps.map((s) => s.offsetDays)).toEqual([...steps.map((s) => s.offsetDays)].sort((a, b) => b - a));
  });

  it("gives a short screen and a closing round a shorter list, and an interview with no round the general one", () => {
    const short = plan({ round: { template: "screen", lines: [], questions: 0 } });
    expect(ids(short.steps)).toEqual(["cv", "analyze", "research", "practice", "logistics", "debrief", "thanks"]);
    // What a short round skips starts taken off, so it can be brought back.
    expect(ids(short.off)).toEqual(["mock", "sheet"]);
    expect(short.steps.find((s) => s.id === "practice")).toMatchObject({ title: "Practice the questions this round is likely to ask", link: "practice" });
    const closing = plan({ round: { template: "closing", lines: [], questions: 0 } });
    expect(ids(closing.steps)).toEqual(["cv", "analyze", "research", "logistics", "debrief"]);
    expect(ids(closing.off)).toEqual(["practice", "mock", "sheet", "thanks"]);
    expect(ids(plan({ round: { template: "screen", lines: [], questions: 0 }, kind: cleanKindSteps({ on: ["sheet"] }) }).off)).toEqual(["mock"]);
    expect(plan({ round: null }).steps).toHaveLength(12);
  });

  it("puts each line on a day that fits what it says", () => {
    expect(lineOffset("Confirm the room and the screen", 0, 4)).toBe(1);
    expect(lineOffset("Present it out loud to time", 0, 4)).toBe(2);
    expect(lineOffset("Ask about anything the brief leaves open", 3, 4)).toBe(6);
    expect(lineOffset("Read the brief twice", 3, 4)).toBe(5);
    expect(lineOffset("Draft it, then cut it to what matters", 0, 4)).toBe(3);
    expect([0, 1, 2, 3].map((i) => lineOffset("Something else", i, 4))).toEqual([6, 5, 3, 2]);
  });

  it("counts the job-wide steps on the first booked round, and shows them later only while open", () => {
    const later = plan({ laterRound: true, auto: new Set(["cv", "analyzed"]) }).steps;
    expect(ids(later.filter((s) => s.group === "job"))).toEqual(["research"]);
    expect(ids(plan({ auto: new Set(["cv", "analyzed"]) }).steps.filter((s) => s.group === "job"))).toEqual(["cv", "analyze", "research"]);
  });

  it("applies the kind's saved steps, then the round's own edits on top", () => {
    const line = lineStepKey("Run it out loud against the clock");
    const kind = cleanKindSteps({ days: { sheet: 4, [line]: 3 }, off: ["mock"], titles: { logistics: "Check the train times" }, extra: [{ title: "Print the deck", offsetDays: 1 }] })!;
    const a = plan({ kind });
    expect(ids(a.off)).toEqual(["mock"]);
    expect(a.steps.find((s) => s.id === "sheet")).toMatchObject({ offsetDays: 4, typicalOffset: 4, changed: false });
    expect(a.steps.find((s) => s.id === line)?.offsetDays).toBe(3);
    expect(a.steps.find((s) => s.id === "logistics")?.title).toBe("Check the train times");
    expect(a.steps.find((s) => s.id === kindStepKey("Print the deck"))).toMatchObject({ source: "yours", group: "round", offsetDays: 1 });

    const stored = [
      { id: "1", key: "mock", title: null, offsetDays: null, doneAt: null, hidden: false },
      { id: "2", key: "sheet", title: "Build the one-pager", offsetDays: 2, doneAt: new Date(), hidden: null },
      { id: "3", key: "thanks", title: null, offsetDays: null, doneAt: null, hidden: true },
      { id: "4", key: null, title: "Print the deck", offsetDays: 2, doneAt: null },
    ];
    const b = plan({ kind, stored });
    expect(ids(b.off)).toEqual(["thanks"]);
    expect(ids(b.steps)).toContain("mock");
    expect(b.steps.find((s) => s.id === "sheet")).toMatchObject({ title: "Build the one-pager", offsetDays: 2, done: true, changed: true, typicalTitle: "Build the cheat sheet for this interview" });
    // The user's own copy of a saved step wins; it is not listed twice.
    expect(b.steps.filter((s) => s.title === "Print the deck").map((s) => s.custom)).toEqual([true]);
  });

  it("throws away unusable saved steps", () => {
    expect(cleanKindSteps(null)).toBeNull();
    expect(cleanKindSteps({ days: { a: 999, b: "2" }, off: [], extra: [{ title: " ", offsetDays: 1 }] })).toBeNull();
    expect(cleanKindSteps({ days: { sheet: 3 }, extra: [{ title: "A", offsetDays: 1 }, { title: "a", offsetDays: 2 }] })).toEqual({ days: { sheet: 3 }, off: [], on: [], titles: {}, order: {}, extra: [{ title: "A", offsetDays: 1 }] });
  });
});

describe("prep steps of a booked round", () => {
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

  async function setup(kind = "case-study") {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Northwind Ledger", role: "Director of Solutions Engineering" });
    const stepId = addStep(db, roleId, { kind });
    const roundId = bookStep(db, stepId, { date: DATE, time: "10:00", interviewers: [], notes: null });
    return { db, roleId, stepId, roundId };
  }
  const state = (stepId: string, kind: string) => {
    const row = ctx.database.db.select().from(hiringSteps).where(eq(hiringSteps.id, stepId)).get()!;
    return roundState(roundKind(kind), row.requirements, kindEdits(ctx.database.db));
  };
  const get = (roundId: string) => roundPrepPlan(ctx.database.db, roundId, TODAY);

  it("builds the list from the round's kind and differs between kinds", async () => {
    const a = await setup("case-study");
    const b = await setup("recruiter-screen");
    const lines = (roundId: string) => get(roundId).steps.filter((s) => s.line).map((s) => s.title);
    expect(lines(a.roundId).sort()).toEqual([...state(a.stepId, "case-study").playbook.prep].sort());
    expect(lines(b.roundId).sort()).toEqual([...state(b.stepId, "recruiter-screen").playbook.prep].sort());
    expect(lines(a.roundId)).not.toEqual(lines(b.roundId));
    expect(get(a.roundId).round).toMatchObject({ stepId: a.stepId, kindKey: "case-study", kindSaved: false, documents: 0 });
    expect(ids(get(b.roundId).steps)).not.toContain("mock");
    expect(ids(get(b.roundId).off)).toEqual(["mock", "sheet"]);
  });

  it("ticks a round's own line on the round, so the round's structure and the list agree", async () => {
    const { db, roleId, stepId, roundId } = await setup();
    const line = get(roundId).steps.find((s) => s.line)!;
    expect(setPrepDone(db, roundId, line.id, true)).toBe(roleId);
    expect(state(stepId, "case-study").prep.find((p) => p.text === line.title)?.done).toBe(true);
    expect(get(roundId).steps.find((s) => s.id === line.id)?.done).toBe(true);
    setPrepDone(db, roundId, line.id, false);
    expect(state(stepId, "case-study").prep.some((p) => p.done)).toBe(false);
    // A built-in step keeps its tick in the prep items.
    setPrepDone(db, roundId, "logistics", true);
    expect(get(roundId).steps.find((s) => s.id === "logistics")?.done).toBe(true);
    expect(() => setPrepDone(db, roundId, "no-such-step", true)).toThrow();
  });

  it("rewords a step and moves its day, keeping ticks; a reworded line changes on the round too", async () => {
    const { db, stepId, roundId } = await setup();
    setPrepDone(db, roundId, "logistics", true);
    editPrepStep(db, roundId, "logistics", { title: "Check the train times", offsetDays: 2 });
    expect(get(roundId).steps.find((s) => s.id === "logistics")).toMatchObject({ title: "Check the train times", offsetDays: 2, done: true, changed: true });

    const line = get(roundId).steps.find((s) => s.line)!;
    setPrepDone(db, roundId, line.id, true);
    editPrepStep(db, roundId, line.id, { title: line.title, offsetDays: 9 });
    expect(get(roundId).steps.find((s) => s.id === line.id)?.offsetDays).toBe(9);
    editPrepStep(db, roundId, line.id, { title: "Email the recruiter for the brief", offsetDays: 9 });
    const moved = get(roundId).steps.find((s) => s.title === "Email the recruiter for the brief")!;
    expect(moved).toMatchObject({ id: lineStepKey("Email the recruiter for the brief"), offsetDays: 9, done: true, source: "yours" });
    expect(state(stepId, "case-study").playbook.prep).toContain("Email the recruiter for the brief");
    expect(state(stepId, "case-study").playbook.prep).not.toContain(line.title);
    expect(db.select().from(prepItems).where(eq(prepItems.key, line.id)).all()).toEqual([]);

    const custom = addPrepStep(db, roundId, { title: "Print the deck", offsetDays: 1 });
    editPrepStep(db, roundId, custom, { title: "Print two copies of the deck", offsetDays: 2 });
    expect(get(roundId).steps.find((s) => s.id === custom)).toMatchObject({ title: "Print two copies of the deck", offsetDays: 2, custom: true });
    expect(() => editPrepStep(db, roundId, custom, { title: " ", offsetDays: 2 })).toThrow();
  });

  it("takes a step off and brings it back, moves a step among the same day's steps, and resets", async () => {
    const { db, roundId } = await setup();
    const before = get(roundId).steps.length;
    setPrepStepHidden(db, roundId, "sheet", true);
    expect(ids(get(roundId).off)).toEqual(["sheet"]);
    expect(get(roundId).steps).toHaveLength(before - 1);
    expect(roundPrep(db, roundId, TODAY).some((s) => s.id === "sheet")).toBe(false);
    setPrepStepHidden(db, roundId, "sheet", false);
    expect(get(roundId).off).toEqual([]);

    const a = addPrepStep(db, roundId, { title: "A", offsetDays: 8 });
    const b = addPrepStep(db, roundId, { title: "B", offsetDays: 8 });
    const day8 = () => ids(get(roundId).steps.filter((s) => s.offsetDays === 8));
    expect(day8()).toEqual([a, b]);
    movePrepStep(db, roundId, b, "up");
    expect(day8()).toEqual([b, a]);
    movePrepStep(db, roundId, b, "up");
    expect(day8()).toEqual([b, a]);
    movePrepStep(db, roundId, b, "down");
    expect(day8()).toEqual([a, b]);
    expect(() => setPrepStepHidden(db, roundId, a, true)).toThrow();

    setPrepDone(db, roundId, "logistics", true);
    editPrepStep(db, roundId, "logistics", { title: "Check the train times", offsetDays: 3 });
    setPrepStepHidden(db, roundId, "thanks", true);
    resetPrepSteps(db, roundId);
    const after = get(roundId);
    expect(after.off).toEqual([]);
    expect(after.steps.find((s) => s.id === "logistics")).toMatchObject({ title: "Confirm the time, the link or address, and who you will meet", offsetDays: 1, done: true });
    // The steps the user added stay.
    expect(day8()).toEqual([a, b]);
  });

  it("saves a round's steps for every round of its kind, and forgets them again", async () => {
    const one = await setup("case-study");
    const { db } = one;
    const line = get(one.roundId).steps.find((s) => s.line)!;
    editPrepStep(db, one.roundId, line.id, { title: line.title, offsetDays: 9 });
    editPrepStep(db, one.roundId, "sheet", { title: "Build the one-pager", offsetDays: 2 });
    setPrepStepHidden(db, one.roundId, "thanks", true);
    addPrepStep(db, one.roundId, { title: "Print the deck", offsetDays: 1 });
    expect(savePrepStepsForKind(db, one.roundId)).toBe("Case study");
    expect(kindStepSettings(db).get("case-study")).toMatchObject({ days: { [line.id]: 9 }, off: ["thanks"], titles: { sheet: "Build the one-pager" }, extra: [{ title: "Print the deck", offsetDays: 1 }] });

    const two = await setup("case-study");
    const other = await setup("recruiter-screen");
    const p = get(two.roundId);
    expect(p.round?.kindSaved).toBe(true);
    expect(ids(p.off)).toEqual(["thanks"]);
    expect(p.steps.find((s) => s.id === line.id)).toMatchObject({ offsetDays: 9, changed: false });
    expect(p.steps.find((s) => s.id === "sheet")?.title).toBe("Build the one-pager");
    expect(p.steps.find((s) => s.id === kindStepKey("Print the deck"))).toMatchObject({ source: "yours", done: false });
    // A saved step is ticked like a built-in one, and another kind is untouched.
    setPrepDone(db, two.roundId, kindStepKey("Print the deck"), true);
    expect(get(two.roundId).steps.find((s) => s.id === kindStepKey("Print the deck"))?.done).toBe(true);
    expect(ids(get(other.roundId).off)).toEqual(["mock", "sheet"]);
    // The round it was saved from does not list its own added step twice.
    expect(get(one.roundId).steps.filter((s) => s.title === "Print the deck")).toHaveLength(1);

    resetKindSteps(db, "case-study");
    expect(kindStepSettings(db).has("case-study")).toBe(false);
    expect(get(two.roundId).round?.kindSaved).toBe(false);
    expect(get(two.roundId).steps.find((s) => s.id === "sheet")?.title).toBe("Build the cheat sheet for this interview");
  });

  it("counts the job-wide steps once: on the job's first booked round", async () => {
    const { db, roleId, roundId } = await setup();
    const laterStep = addStep(db, roleId, { kind: "panel" });
    const later = bookStep(db, laterStep, { date: "2026-12-28", time: null, interviewers: [], notes: null });
    setPrepDone(db, roundId, "cv", true);
    setPrepDone(db, later, "cv", true);
    expect(ids(get(roundId).steps.filter((s) => s.group === "job"))).toEqual(["cv", "analyze", "research"]);
    expect(ids(get(later).steps.filter((s) => s.group === "job"))).toEqual(["analyze", "research"]);
  });
});
