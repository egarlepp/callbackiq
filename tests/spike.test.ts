import { describe, expect, it } from "vitest";
import { agreementRange, measureAgreement } from "@/lib/spike/agreement";
import { coverage, measureRecall } from "@/lib/spike/matching";

describe("extraction recall matching", () => {
  it("matches reworded questions and reports misses and extras", () => {
    const expected = [
      "Tell me about a time you had to get several teams to agree on a decision",
      "Why Fernbrook, and why now",
      "How many refrigerated trucks are on the road",
    ];
    const extracted = [
      "Describe a time you got several teams to agree on a contested decision.",
      "Why do you want to join Fernbrook now?",
      "What is your greatest weakness?",
    ];
    const report = measureRecall(expected, extracted);
    expect(report.matched).toHaveLength(2);
    expect(report.recall).toBeCloseTo(2 / 3);
    expect(report.missed).toEqual(["How many refrigerated trucks are on the road"]);
    expect(report.extra).toEqual(["What is your greatest weakness?"]);
  });

  it("matches one-to-one", () => {
    const report = measureRecall(["Why Fernbrook", "Why Fernbrook"], ["Why Fernbrook?"]);
    expect(report.matched).toHaveLength(1);
    expect(report.missed).toHaveLength(1);
  });

  it("ignores stopwords and punctuation", () => {
    expect(coverage("What is the metric?", "metric")).toBe(1);
    expect(coverage("", "anything")).toBe(0);
  });
});

describe("scorer agreement", () => {
  it("applies the ±1 gate per answer and per dimension", () => {
    const report = measureAgreement([
      { id: "a", human: { relevance: 4, structure: 3 }, model: { relevance: 5, structure: 3, delivery: 2 } },
      { id: "b", human: { relevance: 2 }, model: { relevance: 5, structure: 1 } },
    ]);
    expect(report.answerAgreement).toBe(0.5);
    expect(report.dimensionAgreement).toBeCloseTo(2 / 3);
    expect(report.disagreements).toEqual([{ id: "b", key: "relevance", human: 2, model: 5 }]);
    expect(report.perDimension.relevance?.meanDifference).toBe(2);
  });

  it("counts only gated dimensions toward answer agreement but still reports the rest", () => {
    const report = measureAgreement([
      { id: "a", human: { headline: 5, engagement: 1 }, model: { headline: 5, engagement: 5 }, gate: ["headline"] },
      { id: "b", human: { engagement: 2 }, model: { engagement: 2 }, gate: ["headline"] },
    ]);
    expect(report.answerAgreement).toBe(1);
    expect(report.gatedAnswers).toBe(1);
    expect(report.disagreements).toEqual([{ id: "a", key: "engagement", human: 1, model: 5 }]);
    expect(report.perDimension.engagement?.count).toBe(2);
  });

  it("rejects grades for dimensions the scorer did not return", () => {
    expect(() => measureAgreement([{ id: "x", human: { nope: 3 }, model: { relevance: 3 } }])).toThrow();
  });
});

describe("agreement range", () => {
  it("is wide for a handful of answers and narrows as more are graded", () => {
    const few = agreementRange(8, 10);
    expect(few.low).toBeGreaterThan(0.5);
    expect(few.low).toBeLessThan(0.6);
    expect(few.high).toBeGreaterThan(0.9);
    const many = agreementRange(80, 100);
    expect(many.low).toBeGreaterThan(0.72);
    expect(many.high - many.low).toBeLessThan(few.high - few.low);
    expect(agreementRange(0, 0)).toEqual({ low: 0, high: 1 });
  });
});
