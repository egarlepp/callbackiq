import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORD_LISTS,
  deliveryFacts,
  FACT_FILTERS,
  factsSourceOf,
  factsView,
  scorerCountsLine,
  summarizeFacts,
  wordListsSchema,
} from "@/lib/text/delivery-facts";

const TARGET = { durationSeconds: { min: 60, max: 120 }, wordsPerMinute: { min: 120, max: 170 }, maxFillersPerMinute: 3 };

describe("deliveryFacts", () => {
  it("counts fillers, hedges, pronouns and numbers", () => {
    const f = deliveryFacts("So um, I think we cut costs by 30% and I led two teams, you know, kind of fast.");
    expect(f.fillers.total).toBe(2);
    expect(f.fillers.byWord.map((w) => w.word).sort()).toEqual(["um", "you know"]);
    expect(f.hedges.byWord.map((w) => w.word).sort()).toEqual(["i think", "kind of"]);
    expect(f.self).toBe(1);
    expect(f.team).toBe(1);
    expect(f.numbers).toBe(2);
  });

  it("does not count 'like' after would, feel or looks", () => {
    expect(deliveryFacts("I would like to say it looks like a win and I feel like we did well").fillers.total).toBe(0);
    expect(deliveryFacts("It was, like, a big deal").fillers.total).toBe(1);
  });

  it("counts a run of number words once", () => {
    expect(deliveryFacts("We hired twenty five people").numbers).toBe(1);
  });

  it("counts the lead-in before the answer starts", () => {
    expect(deliveryFacts("That's a good question. So, um, I rebuilt the pipeline.").leadInWords).toBeGreaterThanOrEqual(6);
    expect(deliveryFacts("I rebuilt the pipeline.").leadInWords).toBe(0);
  });

  it("does not read all-caps US as 'us'", () => {
    expect(deliveryFacts("We sold in the US").team).toBe(1);
  });

  it("splits the text into segments that join back to the original", () => {
    const text = "Um, I think we grew 40%.";
    const f = deliveryFacts(text);
    expect(f.segments.map((s) => s.text).join("")).toBe(text);
    expect(f.segments.some((s) => s.kind === "filler")).toBe(true);
    expect(f.segments.some((s) => s.kind === "number")).toBe(true);
  });

  it("uses the lists it is given", () => {
    expect(deliveryFacts("Basically it worked", { fillers: ["basically"], hedges: [] }).fillers.total).toBe(1);
  });
});

describe("wordListsSchema", () => {
  it("lowercases and dedupes", () => {
    expect(wordListsSchema.parse({ fillers: ["Um", "um"], hedges: ["Maybe"] })).toEqual({ fillers: ["um"], hedges: ["maybe"] });
  });
  it("refuses a phrase in both lists", () => {
    expect(wordListsSchema.safeParse({ fillers: ["just"], hedges: ["just"] }).success).toBe(false);
  });
  it("keeps kind of and sort of as hedges by default", () => {
    expect(DEFAULT_WORD_LISTS.hedges).toEqual(expect.arrayContaining(["kind of", "sort of"]));
    expect(DEFAULT_WORD_LISTS.fillers).not.toContain("kind of");
  });
});

describe("factsView", () => {
  const words = (n: number, filler = 0) => [...Array(filler).fill("um"), ...Array(n - filler).fill("built")].join(" ");

  it("uses the measured length for a recording", () => {
    const v = factsView(words(150, 10), { transcriptSource: "whisper", durationSeconds: 60, wordsPerMinute: 150, longPauses: 2 }, TARGET);
    expect(v.source).toBe("measured");
    expect(v.length).toEqual({ seconds: 60, measured: true });
    expect(v.fillersPerMinute).toBe(10);
    expect(v.flags.fillers).toBe(true);
    expect(v.flags.length).toBeNull();
  });

  it("estimates the length of an imported answer and shows no pace", () => {
    const v = factsView(words(75), { transcriptSource: "imported", durationSeconds: null, wordsPerMinute: null, longPauses: null }, TARGET);
    expect(v.source).toBe("imported");
    expect(v.length.measured).toBe(false);
    expect(v.wordsPerMinute).toBeNull();
    expect(v.fillersPerMinute).toBeNull();
    expect(v.flags.length).toBe("short");
  });

  it("maps transcript sources", () => {
    expect(factsSourceOf("whisper")).toBe("measured");
    expect(factsSourceOf("edited")).toBe("measured");
    expect(factsSourceOf("captions")).toBe("captions");
    expect(factsSourceOf("typed")).toBe("typed");
    expect(factsSourceOf(null)).toBe("imported");
  });

  it("filters answers with no numbers", () => {
    const v = factsView("I led the team", { transcriptSource: "typed", durationSeconds: null, wordsPerMinute: null, longPauses: null }, null);
    expect(FACT_FILTERS.nonumbers.test(v)).toBe(true);
  });
});

describe("summarizeFacts", () => {
  it("rolls answers up", () => {
    const a = factsView("Um I grew sales 20%", { transcriptSource: "whisper", durationSeconds: 30, wordsPerMinute: 10, longPauses: 0 }, TARGET);
    const b = factsView("We built it, like, fast", { transcriptSource: "imported", durationSeconds: null, wordsPerMinute: null, longPauses: null }, TARGET);
    const s = summarizeFacts([
      { view: a, category: "behavioral" },
      { view: b, category: "behavioral" },
    ]);
    expect(s.answers).toBe(2);
    expect(s.measuredAnswers).toBe(1);
    expect(s.fillersPerMinute).toBe(2);
    expect(s.withNumberShare).toBe(0.5);
    expect(s.fillerShares.map((f) => f.word).sort()).toEqual(["like", "um"]);
    expect(s.longest).toEqual({ seconds: 30, measured: true });
    expect(s.averageSeconds).toBeCloseTo((30 + b.length.seconds) / 2);
    expect(s.allLengthsMeasured).toBe(false);
    expect(s.behavioralSelfShare).toBe(0.5);
  });
});

describe("scorerCountsLine", () => {
  it("says the counts and the caveat", () => {
    const line = scorerCountsLine("Um, we cut costs by 30%.");
    expect(line).toContain("1 filler word");
    expect(line).toMatch(/may leave out um and uh/);
  });
});

describe("summarizeFacts with no answers", () => {
  it("has no length figures", () => {
    const s = summarizeFacts([]);
    expect(s.averageSeconds).toBeNull();
    expect(s.longest).toBeNull();
    expect(s.allLengthsMeasured).toBe(false);
  });
});
