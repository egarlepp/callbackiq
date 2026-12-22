import { describe, expect, it } from "vitest";
import { prepPlan, type RoundPrepInput } from "@/lib/jobs/prep";
import { boardColumnKey, boardFilterKey, boardFilters, doNow, prepBoard } from "@/lib/jobs/prep-board";

// Synthetic data only.
const DATE = "2026-12-20";
const round: RoundPrepInput = {
  template: "live",
  lines: [
    { text: "Read the brief twice", origin: "kind", done: true },
    { text: "Build an eight-slide deck on the Q3 pipeline", origin: "document", done: false },
    { text: "Run it out loud against the clock", origin: "round", done: false },
  ],
  questions: 3,
};
const steps = (today: string) => prepPlan({ roundDate: DATE, today, stored: [], auto: new Set(), round }).steps;

describe("prep board", () => {
  it("puts five or more days in the first column and the day and after in the last", () => {
    expect([9, 5, 4, 3, 2, 1, 0, -1].map(boardColumnKey)).toEqual(["early", "early", "d4", "d3", "d2", "d1", "day", "day"]);
  });

  it("keeps every step, in day order, and only the columns that have steps", () => {
    const list = steps("2026-12-10");
    const board = prepBoard(list, "2026-12-10", DATE);
    expect(board.flatMap((c) => c.steps).length).toBe(list.length);
    expect(board.every((c) => c.steps.length > 0)).toBe(true);
    const order = ["early", "d4", "d3", "d2", "d1", "day"];
    const keys = board.map((c) => order.indexOf(c.key));
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
    for (const c of board) expect(c.done).toBe(c.steps.filter((s) => s.done).length);
  });

  it("marks today's column, and none once today has no column", () => {
    const list = steps("2026-12-18");
    const board = prepBoard(list, "2026-12-18", DATE);
    expect(board.filter((c) => c.today).map((c) => c.key)).toEqual(list.some((s) => s.offsetDays === 2) ? ["d2"] : []);
    const far = prepBoard(list, "2026-12-01", DATE);
    expect(far.filter((c) => c.today).map((c) => c.key)).toEqual(far.some((c) => c.key === "early") ? ["early"] : []);
    const last = prepBoard(list, "2026-12-21", DATE).at(-1);
    expect(last?.key).toBe("day");
    expect(last?.today).toBe(true);
    expect(last?.date).toBe(DATE);
  });

  it("calls a column complete only when all its steps are ticked", () => {
    const list = steps("2026-12-10").map((s) => ({ ...s, done: s.offsetDays >= 5 }));
    const board = prepBoard(list, "2026-12-10", DATE);
    for (const c of board) expect(c.complete).toBe(c.key === "early");
  });

  it("names a one-day column by its day and a mixed one by its stretch", () => {
    const list = steps("2026-12-10");
    const one = list.filter((s) => s.offsetDays === 0);
    expect(prepBoard(one, "2026-12-10", DATE)[0]?.label).toBe("Day of");
    const mixed = list.filter((s) => s.offsetDays <= 0);
    expect(new Set(mixed.map((s) => s.offsetDays)).size).toBeGreaterThan(1);
    expect(prepBoard(mixed, "2026-12-10", DATE)[0]?.label).toBe("Day of and after");
  });

  it("counts each kind of step for the filter and leaves out the empty ones", () => {
    const list = steps("2026-12-10");
    const filters = boardFilters(list);
    expect(filters.reduce((n, f) => n + f.count, 0)).toBe(list.length);
    expect(filters.every((f) => f.count > 0)).toBe(true);
    expect(filters.map((f) => f.key)).toContain("document");
    expect(boardFilterKey({ source: null, group: "round" })).toBe("kind");
    expect(boardFilterKey({ source: null, group: "every" })).toBe("every");
    expect(boardFilterKey({ source: "yours", group: "round" })).toBe("yours");
  });

  it("names the earliest open step to do now and the one after it", () => {
    const list = steps("2026-12-10");
    const open = list.filter((s) => !s.done).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const next = doNow(list, "2026-12-10");
    expect(next?.step.dueDate).toBe(open[0]?.dueDate);
    expect(next?.step.done).toBe(false);
    expect(next?.then?.id).not.toBe(next?.step.id);
    expect(next?.due).toBe((next?.step.dueDate ?? "") <= "2026-12-10" || Boolean(next?.step.dueNow));
    expect(doNow(list.map((s) => ({ ...s, done: true })), "2026-12-10")).toBeNull();
  });
});
