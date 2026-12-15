import { describe, expect, it } from "vitest";
import { METHODOLOGIES, QUESTION_CATEGORIES } from "@/lib/db/schema";
import {
  bucketFor,
  gateDimensionsOf,
  getRubric,
  getRubricById,
  loadRubrics,
  overallScore,
  rubricIdFor,
  rubricSchema,
} from "@/lib/rubrics";

describe("rubrics", () => {
  const rubrics = loadRubrics();

  it("has a valid rubric for every question category under every methodology", () => {
    for (const methodology of METHODOLOGIES) {
      for (const category of QUESTION_CATEGORIES) {
        const r = getRubric(rubrics, category, { methodology });
        expect(r.category).toBe(category);
        expect(r.methodology).toBe(methodology);
        expect(r.id).toBe(rubricIdFor(category, methodology));
      }
    }
  });

  it("defaults to classic, so existing callers keep STAR scoring", () => {
    expect(getRubric(rubrics, "behavioral").id).toBe("behavioral");
    expect(getRubric(rubrics, "behavioral").methodology).toBe("classic");
    expect(getRubric(rubrics, "behavioral").framing).toBeUndefined();
  });

  it("scores demo answers headline first and keeps context-heavy dimensions out of the gate", () => {
    const demo = getRubric(rubrics, "behavioral", { methodology: "demo" });
    const keys = demo.dimensions.map((d) => d.key);
    expect(keys).toContain("headline");
    expect(keys).toContain("engagement");
    expect(keys).not.toContain("structure");
    expect(gateDimensionsOf(demo)).not.toContain("engagement");
    expect(gateDimensionsOf(getRubric(rubrics, "closing", { methodology: "demo" }))).not.toContain("callback");
    expect(gateDimensionsOf(getRubric(rubrics, "behavioral"))).toEqual(getRubric(rubrics, "behavioral").dimensions.map((d) => d.key));
  });

  it("finds the exact rubric a grade was made under", () => {
    expect(getRubricById(rubrics, "curveball_demo", 1).methodology).toBe("demo");
    expect(() => getRubricById(rubrics, "curveball_demo", 99)).toThrow(/no longer installed/);
  });

  it("rejects an id that does not match the category and methodology", () => {
    const bad = { ...structuredClone(getRubric(rubrics, "behavioral", { methodology: "demo" })), id: "behavioral" };
    expect(rubricSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects gate dimensions the rubric does not have", () => {
    const bad = { ...structuredClone(getRubric(rubrics, "behavioral", { methodology: "demo" })), gateDimensions: ["structure"] };
    expect(rubricSchema.safeParse(bad).success).toBe(false);
  });

  it("uses the agreed behavioral weights", () => {
    const weights = Object.fromEntries(getRubric(rubrics, "behavioral").dimensions.map((d) => [d.key, d.weight]));
    expect(weights).toEqual({ relevance: 0.15, structure: 0.2, specificity: 0.2, impact: 0.2, role_fit: 0.15, delivery: 0.1 });
  });

  it("rejects weights that do not sum to 1", () => {
    const bad = structuredClone(getRubric(rubrics, "behavioral"));
    bad.dimensions[0]!.weight = 0.5;
    expect(rubricSchema.safeParse(bad).success).toBe(false);
  });

  it("maps scores to Good, Bad and Ugly", () => {
    expect([1, 2, 3, 4, 5].map(bucketFor)).toEqual(["ugly", "bad", "bad", "good", "good"]);
    expect(() => bucketFor(0)).toThrow(RangeError);
    expect(() => bucketFor(3.5)).toThrow(RangeError);
  });

  it("computes a 0-100 overall score", () => {
    const rubric = getRubric(rubrics, "behavioral");
    const all = (s: number) => Object.fromEntries(rubric.dimensions.map((d) => [d.key, s]));
    expect(overallScore(rubric, all(1))).toBe(0);
    expect(overallScore(rubric, all(5))).toBe(100);
    expect(overallScore(rubric, all(3))).toBe(50);
    expect(() => overallScore(rubric, { relevance: 5 })).toThrow();
  });
});
