import { describe, expect, it } from "vitest";
import { ANY_STAGE, groupByAudience, onList, orderStages, parseAskView, questionsForStage, themeGaps } from "@/lib/questions/ask-views";

// Synthetic data only.

describe("Questions to ask looks", () => {
  it("parses the look", () => {
    expect(parseAskView("stages")).toBe("stages");
    expect(parseAskView("lists")).toBe("lists");
    expect(parseAskView("grid")).toBeNull();
    expect(parseAskView(undefined)).toBeNull();
  });

  it("orders stages like the hiring process, then A to Z", () => {
    expect(orderStages(["Zeta round", "Final round", "Team panel", "Recruiter screen", "recruiter screen", "Hiring manager round", "Alpha chat"])).toEqual([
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
      { id: "a", stages: ["Hiring manager round"], audiences: ["Hiring manager", "Executive"] },
      { id: "b", stages: [], audiences: [] },
      { id: "c", stages: ["hiring manager round"], audiences: [] },
      { id: "d", stages: ["Hiring manager round"], audiences: ["hiring manager"] },
    ];
    expect(questionsForStage(qs, "Hiring Manager Round").map((q) => q.id)).toEqual(["a", "c", "d"]);
    expect(questionsForStage(qs, ANY_STAGE).map((q) => q.id)).toEqual(["b"]);
    const groups = groupByAudience(questionsForStage(qs, "Hiring manager round"));
    expect(groups.map((g) => [g.audience, g.questions.map((q) => q.id)])).toEqual([
      ["Hiring manager", ["a", "d"]],
      ["Anyone", ["c"]],
    ]);
    const preferExec = groupByAudience(questionsForStage(qs, "Hiring manager round"), (a) => a === "Executive");
    expect(preferExec.map((g) => [g.audience, g.questions.map((q) => q.id)])).toEqual([
      ["Executive", ["a"]],
      ["hiring manager", ["d"]],
      ["Anyone", ["c"]],
    ]);
  });

  it("finds a question on a list and the themes a list leaves out", () => {
    expect(onList("Why is this role open?", ["why is this role open", "Other"])).toBe(true);
    expect(onList("Why now?", ["Other"])).toBe(false);
    const library = [
      { text: "Why is this role open?", theme: "The role" },
      { text: "How is the team organized?", theme: "The team" },
      { text: "What does success look like?", theme: "the team" },
      { text: "Untagged?", theme: null },
    ];
    expect(themeGaps(library, ["How is the team organized?"])).toEqual(["The role"]);
    expect(themeGaps(library, [])).toEqual(["The role", "The team"]);
  });
});
