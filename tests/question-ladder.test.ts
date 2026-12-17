import { describe, expect, it } from "vitest";
import { ladderRank, PROVEN_SCORE, questionLadder } from "@/lib/services/question-ladder";
import { momentumLine, readinessLine } from "@/lib/services/home-metrics";

describe("question ladder", () => {
  it("reaches each rung on its own", () => {
    expect(questionLadder({ verifiedBest: false, seenCount: 0, bestScore: null })).toEqual({ prepared: false, practiced: false, proven: false });
    expect(questionLadder({ verifiedBest: true, seenCount: 0, bestScore: null })).toEqual({ prepared: true, practiced: false, proven: false });
    expect(questionLadder({ verifiedBest: false, seenCount: 2, bestScore: 60 })).toEqual({ prepared: false, practiced: true, proven: false });
    expect(questionLadder({ verifiedBest: true, seenCount: 1, bestScore: PROVEN_SCORE })).toEqual({ prepared: true, practiced: true, proven: true });
  });

  it("ranks more rungs later, practice above a verified answer alone", () => {
    const none = ladderRank({ prepared: false, practiced: false, proven: false });
    const prepared = ladderRank({ prepared: true, practiced: false, proven: false });
    const practiced = ladderRank({ prepared: false, practiced: true, proven: false });
    const all = ladderRank({ prepared: true, practiced: true, proven: true });
    expect(none).toBeLessThan(prepared);
    expect(prepared).toBeLessThan(practiced);
    expect(practiced).toBeLessThan(all);
  });
});

describe("Home numbers in one line", () => {
  const names = { sheet: "Cheat sheet" };
  it("sums up readiness", () => {
    expect(readinessLine({ interviews: [1, 2, 3], average: 40.4, weakest: "sheet" }, names)).toBe("Next 3 interviews 40% ready on average · Most missing: cheat sheet");
    expect(readinessLine({ interviews: [1], average: 100, weakest: null }, names)).toBe("Next interview 100% ready");
    expect(readinessLine({ interviews: [], average: null, weakest: null }, names)).toBe("No interviews booked");
  });
  it("sums up momentum", () => {
    expect(momentumLine({ repsThisWeek: 1, streak: 1, score: null })).toBe("1 practice rep this week");
    expect(momentumLine({ repsThisWeek: 6, streak: 3, score: 71.6 })).toBe("6 practice reps this week · 3-day streak · average score 72");
  });
});
