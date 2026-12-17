import { describe, expect, it } from "vitest";
import {
  ANY_STAGE,
  buildStageMap,
  groupByAudience,
  onList,
  orderStages,
  parseAskView,
  questionsForRound,
  questionsForStage,
  stageColor,
  STAGE_COLORS,
  themeGaps,
} from "@/lib/questions/ask-views";

// Synthetic data only.

describe("Questions to ask looks", () => {
  it("parses the look", () => {
    expect(parseAskView("stages")).toBe("stages");
    expect(parseAskView("lists")).toBe("lists");
    expect(parseAskView("grid")).toBeNull();
    expect(parseAskView(undefined)).toBeNull();
  });

  it("orders stages like the hiring process, then A to Z", () => {
    expect(
      orderStages([
        "Zeta round",
        "Final round",
        "Team panel",
        "Recruiter screen",
        "recruiter screen",
        "Hiring manager round",
        "Alpha chat",
      ]),
    ).toEqual([
      "Recruiter screen",
      "Hiring manager round",
      "Team panel",
      "Final round",
      "Alpha chat",
      "Zeta round",
    ]);
  });

  it("picks a stage's questions and groups them by who to ask", () => {
    const qs = [
      {
        id: "a",
        stages: ["Hiring manager round"],
        audiences: ["Hiring manager", "Executive"],
      },
      { id: "b", stages: [], audiences: [] },
      { id: "c", stages: ["hiring manager round"], audiences: [] },
      {
        id: "d",
        stages: ["Hiring manager round"],
        audiences: ["hiring manager"],
      },
    ];
    expect(
      questionsForStage(qs, "Hiring Manager Round").map((q) => q.id),
    ).toEqual(["a", "c", "d"]);
    expect(questionsForStage(qs, ANY_STAGE).map((q) => q.id)).toEqual(["b"]);
    const groups = groupByAudience(
      questionsForStage(qs, "Hiring manager round"),
    );
    expect(
      groups.map((g) => [g.audience, g.questions.map((q) => q.id)]),
    ).toEqual([
      ["Hiring manager", ["a", "d"]],
      ["Anyone", ["c"]],
    ]);
    const preferExec = groupByAudience(
      questionsForStage(qs, "Hiring manager round"),
      (a) => a === "Executive",
    );
    expect(
      preferExec.map((g) => [g.audience, g.questions.map((q) => q.id)]),
    ).toEqual([
      ["Executive", ["a"]],
      ["hiring manager", ["d"]],
      ["Anyone", ["c"]],
    ]);
  });

  it("finds a question on a list and the themes a list leaves out", () => {
    expect(
      onList("Why is this role open?", ["why is this role open", "Other"]),
    ).toBe(true);
    expect(onList("Why now?", ["Other"])).toBe(false);
    const library = [
      { text: "Why is this role open?", theme: "The role" },
      { text: "How is the team organized?", theme: "The team" },
      { text: "What does success look like?", theme: "the team" },
      { text: "Untagged?", theme: null },
    ];
    expect(themeGaps(library, ["How is the team organized?"])).toEqual([
      "The role",
    ]);
    expect(themeGaps(library, [])).toEqual(["The role", "The team"]);
  });

  it("fits each job's interviews into the stages", () => {
    const rounds = [
      {
        roundId: "r1",
        name: "Jordan Hale - Hiring manager interview",
        date: "2026-12-10",
        kind: null,
      },
      {
        roundId: "r2",
        name: "Panel with the SEs",
        date: "2026-12-30",
        kind: "panel",
      },
      { roundId: "r3", name: "Coffee chat", date: "2026-12-29", kind: null },
      {
        roundId: "r4",
        name: "Demo day",
        date: "2026-12-28",
        kind: "product-demo",
      },
      {
        roundId: "r5",
        name: "Old reference call",
        date: "2026-11-01",
        kind: "references",
      },
    ];
    const tags = [
      "Hiring manager round",
      "Jordan Hale - Hiring manager interview",
      "Team panel",
      "Recruiter screen",
    ];
    const map = buildStageMap(tags, rounds, "2026-12-17");
    expect(map.roundStage.get("r1")).toBe("Hiring manager round");
    expect(map.roundStage.get("r2")).toBe("Team panel");
    expect(map.roundStage.get("r3")).toBe("Coffee chat");
    expect(map.roundStage.get("r4")).toBe("Product demo");
    expect(map.stageOfTag("jordan hale - hiring manager interview")).toBe(
      "Hiring manager round",
    );
    // Past interviews with nothing tagged for them add no stage; upcoming ones do.
    expect(map.stages).toEqual([
      "Recruiter screen",
      "Hiring manager round",
      "Team panel",
      "Product demo",
      "Coffee chat",
    ]);
    const qs = [
      { id: "a", stages: ["Hiring manager round"] },
      { id: "b", stages: ["Jordan Hale - Hiring manager interview"] },
      { id: "c", stages: ["Team panel"] },
    ];
    expect(
      questionsForStage(qs, "Hiring manager round", map.stageOfTag).map(
        (q) => q.id,
      ),
    ).toEqual(["a", "b"]);
    expect(
      questionsForRound(qs, "jordan hale - hiring manager interview").map(
        (q) => q.id,
      ),
    ).toEqual(["b"]);
  });

  it("keeps a renamed stage on its kind of round", () => {
    const kindOf = (s: string) =>
      s.toLowerCase() === "hm chat" ? "hiring-manager" : null;
    const map = buildStageMap(
      ["HM chat"],
      [
        {
          roundId: "r1",
          name: "Round 2",
          date: "2026-12-20",
          kind: "hiring-manager",
        },
      ],
      "2026-12-17",
      kindOf,
    );
    expect(map.roundStage.get("r1")).toBe("HM chat");
    expect(map.stages).toEqual(["HM chat"]);
  });

  it("colors stages from the palette", () => {
    expect(stageColor(0)).toBe(STAGE_COLORS[0]);
    expect(stageColor(STAGE_COLORS.length)).toBe(STAGE_COLORS[0]);
  });
});
