import { describe, expect, it } from "vitest";
import { currentRoundId, roundPhase } from "@/lib/jobs/round-phase";

describe("round phase", () => {
  it("puts done rounds in Prove, today's in Practice and the rest in Prepare", () => {
    expect(roundPhase("done", "2026-12-10", "2026-12-18")).toBe("prove");
    expect(roundPhase("scheduled", "2026-12-18", "2026-12-18")).toBe("practice");
    expect(roundPhase("scheduled", "2026-12-20", "2026-12-18")).toBe("prepare");
    expect(roundPhase("to-schedule", null, "2026-12-18")).toBe("prepare");
    expect(roundPhase("paused", "2026-12-10", "2026-12-18")).toBe("prepare");
    expect(roundPhase("skipped", null, "2026-12-18")).toBeNull();
  });

  it("finds the current round: booked first, then the next to book, then the last", () => {
    expect(currentRoundId([{ id: "a", state: "done" }, { id: "b", state: "to-schedule" }, { id: "c", state: "scheduled" }])).toBe("c");
    expect(currentRoundId([{ id: "a", state: "done" }, { id: "b", state: "to-schedule" }])).toBe("b");
    expect(currentRoundId([{ id: "a", state: "done" }, { id: "b", state: "skipped" }])).toBe("a");
    expect(currentRoundId([{ id: "a", state: "done" }, { id: "b", state: "paused" }, { id: "c", state: "to-schedule" }])).toBe("b");
    expect(currentRoundId([{ id: "a", state: "paused" }, { id: "b", state: "scheduled" }])).toBe("b");
    expect(currentRoundId([])).toBeNull();
  });
});
