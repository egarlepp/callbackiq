import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, parsePageSize } from "@/lib/questions/bank-view";
import { titleCase } from "@/lib/text/title-case";
import { competenciesToMarkdown, parseCompetencyMarkdown } from "@/lib/jobs/competency-markdown";
import {
  filterFitQuestions,
  fitListCounts,
  fitQuestionPage,
  fitQuestionParams,
  groupByCompetency,
  parseFitQuestionState,
  type FitQuestionLike,
} from "@/lib/jobs/fit-questions";

describe("competencies as Markdown", () => {
  const list = [
    { name: "Team building & hiring", weight: 3, evidence: "build and scale a team" },
    { name: "POC strategy", weight: 2, evidence: "Design and run proofs of concept" },
    { name: "Partner ecosystem", weight: 1, evidence: null },
    { name: "Data migrations", weight: null, evidence: null },
  ];

  it("writes a heading per weight with evidence quoted, and reads it back unchanged", () => {
    const md = competenciesToMarkdown(list);
    expect(md).toBe(
      "## Core\n- **Team building & hiring**\n  > build and scale a team\n\n## Important\n- **POC strategy**\n  > Design and run proofs of concept\n\n## Nice to have\n- **Partner ecosystem**\n\n## Yours\n- **Data migrations**",
    );
    const parsed = parseCompetencyMarkdown(md);
    expect(parsed).toEqual({ ok: true, competencies: list });
  });

  it("moves a weight with the heading, keeps the first of repeats and joins wrapped evidence", () => {
    const parsed = parseCompetencyMarkdown("- Own idea\n## Important\n* **Hiring**\n  > first line\n  second line\n- hiring\n### Nice to have:\n1. Partners");
    expect(parsed).toEqual({
      ok: true,
      competencies: [
        { name: "Own idea", weight: null, evidence: null },
        { name: "Hiring", weight: 2, evidence: "first line second line" },
        { name: "Partners", weight: 1, evidence: null },
      ],
    });
  });

  it("refuses an unknown heading, stray text and too many competencies", () => {
    expect(parseCompetencyMarkdown("## Musts\n- A").ok).toBe(false);
    expect(parseCompetencyMarkdown("just some text").ok).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `- C${i}`).join("\n");
    expect(parseCompetencyMarkdown(many)).toEqual({ ok: false, error: "Keep it to 20 competencies or fewer." });
  });
});

describe("Job Fit question list", () => {
  const q = (id: string, over: Partial<FitQuestionLike> = {}): FitQuestionLike => ({
    id,
    text: `Question ${id}`,
    relevance: 3,
    competencies: [],
    predicted: false,
    seenCount: 0,
    library: {},
    ...over,
  });
  const qs = [
    q("a", { competencies: ["POC strategy"], seenCount: 2, library: { classic: { status: "verified", stale: false } } }),
    q("b", { competencies: ["Hiring"], predicted: true, relevance: 2 }),
    q("c", { competencies: ["Hiring", "POC strategy"], seenCount: 1, library: { demo: { status: "draft", stale: false } } }),
    q("d", { text: "How do you coach?", competencies: [] }),
  ];
  const order = ["Hiring", "POC strategy"];

  it("reads the URL, keeps the old Matrix filter and writes only what differs from the defaults", () => {
    const s = parseFitQuestionState({ fq: " coach ", rel: "2", pr: "no", ba: "none", group: "1", page: "3", size: "50", comp: "Hiring" });
    expect(s).toMatchObject({ search: "coach", relevance: 2, practiced: "no", best: "none", grouped: true, page: 3, size: 50, comp: "Hiring", list: "all" });
    expect(parseFitQuestionState({ mx: "nobest" }).list).toBe("nobest");
    expect(parseFitQuestionState({ rel: "7", pr: "maybe", list: "odd" })).toMatchObject({ relevance: null, practiced: null, list: "all" });
    expect(fitQuestionParams(parseFitQuestionState({}))).toEqual({});
    expect(fitQuestionParams(s)).toEqual({ comp: "Hiring", fq: "coach", rel: "2", pr: "no", ba: "none", group: "1", page: "3", size: "50" });
  });

  it("filters by list, competency, practice, best answer and search words", () => {
    const base = parseFitQuestionState({});
    expect(fitListCounts(qs)).toEqual({ all: 4, never: 2, nobest: 3, predicted: 1 });
    expect(filterFitQuestions(qs, { ...base, list: "never" }).map((x) => x.id)).toEqual(["b", "d"]);
    expect(filterFitQuestions(qs, { ...base, comp: "poc strategy" }).map((x) => x.id)).toEqual(["a", "c"]);
    expect(filterFitQuestions(qs, { ...base, best: "draft" }).map((x) => x.id)).toEqual(["c"]);
    expect(filterFitQuestions(qs, { ...base, practiced: "yes", relevance: 3 }).map((x) => x.id)).toEqual(["a", "c"]);
    expect(filterFitQuestions(qs, { ...base, search: "do COACH" }).map((x) => x.id)).toEqual(["d"]);
  });

  it("groups by the first competency in the job's order and pages the grouped list", () => {
    const s = { ...parseFitQuestionState({ group: "1" }), size: 25 as const };
    const page = fitQuestionPage(qs, s, order);
    expect(page.items.map((x) => x.id)).toEqual(["b", "c", "a", "d"]);
    expect(groupByCompetency(page.items, order).map((g) => [g.competency, g.items.map((x) => x.id)])).toEqual([
      ["Hiring", ["b", "c"]],
      ["POC strategy", ["a"]],
      [null, ["d"]],
    ]);
    expect(fitQuestionPage(qs, { ...s, grouped: false, page: 9 }, order)).toMatchObject({ page: 1, pages: 1, total: 4, from: 1, to: 4 });
  });
});

describe("paged tables and competency names", () => {
  it("start at 10 rows a page and offer 25, 50 and 100", () => {
    expect(PAGE_SIZES).toEqual([10, 25, 50, 100]);
    expect(DEFAULT_PAGE_SIZE).toBe(10);
    expect(parsePageSize(undefined)).toBe(10);
    expect(parsePageSize("25")).toBe(25);
    expect(parseFitQuestionState({}).size).toBe(10);
    expect(fitQuestionParams({ ...parseFitQuestionState({}), size: 25 }).size).toBe("25");
  });

  it("capitalizes the first letter of every word and leaves the rest alone", () => {
    expect(titleCase("stakeholder management")).toBe("Stakeholder Management");
    expect(titleCase("team building & hiring")).toBe("Team Building & Hiring");
    expect(titleCase("go-to-market (GTM) for SaaS")).toBe("Go-To-Market (GTM) For SaaS");
    expect(titleCase("POC strategy")).toBe("POC Strategy");
  });
});
