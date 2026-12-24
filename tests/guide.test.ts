import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDE_STEPS, guideCounts, guideProgress, homeSetupShown, nextSteps, phaseProgress, type GuideSnapshot } from "@/lib/guide/steps";

const EMPTY: GuideSnapshot = {
  unlocked: true,
  ai: "none",
  speechModel: null,
  calendars: 0,
  jobs: 0,
  upcomingInterviews: 0,
  pastInterviews: 0,
  debriefedInterviews: 0,
  sources: 0,
  sourcesWaiting: 0,
  questions: 0,
  facts: 0,
  verifiedFacts: 0,
  analyzedRoles: 0,
  briefs: 0,
  scoredAnswers: false,
  libraryAnswers: 0,
  verifiedLibraryAnswers: 0,
  finishedMocks: 0,
  calibrationPassed: false,
};

const stateOf = (snapshot: GuideSnapshot) => Object.fromEntries(guideProgress(snapshot).map((s) => [s.id, s.state]));

describe("in-app guide", () => {
  it("links every step to a page that exists", () => {
    for (const { href } of GUIDE_STEPS) {
      expect(existsSync(path.join(process.cwd(), "src/app", href.split("?")[0] ?? href, "page.tsx")), href).toBe(true);
    }
    expect(new Set(GUIDE_STEPS.map((s) => s.id)).size).toBe(GUIDE_STEPS.length);
  });

  it("knows nothing but the vault while locked", () => {
    const steps = guideProgress({ ...EMPTY, unlocked: false, ai: "claude", sources: 3 });
    expect(steps.every((s) => s.state === "todo")).toBe(true);
    expect(steps.filter((s) => s.status !== null).map((s) => s.id)).toEqual(["vault"]);
  });

  it("starts a fresh vault with only the vault done", () => {
    const states = stateOf(EMPTY);
    expect(states.vault).toBe("done");
    expect(states.claude).toBe("todo");
    expect(states.speech).toBe("warn");
    expect(states.calibrate).toBe("optional");
    expect(states.insights).toBe("anytime");
  });

  it("counts any AI service, not only a Claude key", () => {
    const ai = (value: GuideSnapshot["ai"]) => guideProgress({ ...EMPTY, ai: value }).find((s) => s.id === "claude");
    expect(ai("none")).toMatchObject({ state: "todo", status: "No AI service yet" });
    expect(ai("claude")).toMatchObject({ state: "done", status: "Claude key set" });
    expect(ai("other")).toMatchObject({ state: "done", status: "Using another AI service" });
  });

  it("flags half-finished steps and completes finished ones", () => {
    const partial = guideProgress({ ...EMPTY, sources: 2, sourcesWaiting: 1, questions: 9, facts: 20, verifiedFacts: 12, libraryAnswers: 3 });
    const byId = Object.fromEntries(partial.map((s) => [s.id, s]));
    expect(byId.import?.state).toBe("warn");
    expect(byId.import?.status).toBe("1 source waiting for review");
    expect(byId.profile?.status).toBe("12 of 20 facts verified");
    expect(byId.library?.state).toBe("warn");
    expect(byId.job?.state).toBe("todo");
    expect(guideProgress({ ...EMPTY, jobs: 2, upcomingInterviews: 1 }).find((s) => s.id === "job")?.status).toBe("1 interview coming up");

    const finished = stateOf({
      ...EMPTY,
      ai: "claude",
      speechModel: "Parakeet unified-en-0.6b",
      calendars: 1,
      jobs: 1,
      upcomingInterviews: 0,
      pastInterviews: 2,
      debriefedInterviews: 2,
      sources: 2,
      questions: 9,
      facts: 20,
      verifiedFacts: 20,
      analyzedRoles: 1,
      briefs: 1,
      scoredAnswers: true,
      libraryAnswers: 3,
      verifiedLibraryAnswers: 1,
      finishedMocks: 1,
      calibrationPassed: true,
    });
    expect(Object.entries(finished).filter(([, s]) => s !== "done").map(([id]) => id)).toEqual(["insights", "progress", "offer"]);
  });

  it("asks for a debrief after each past interview", () => {
    const view = guideProgress({ ...EMPTY, pastInterviews: 3, debriefedInterviews: 1 }).find((s) => s.id === "debrief");
    expect(view).toMatchObject({ state: "warn", status: "1 of 3 interviews debriefed" });
  });

  it("starts the working order with the job and its interview date", () => {
    expect(GUIDE_STEPS.filter((s) => s.section === "use")[0]?.id).toBe("job");
  });

  it("rejects impossible counts", () => {
    expect(() => guideProgress({ ...EMPTY, sources: -1 })).toThrow();
  });

  it("keeps the full guide in the repository, free of personal paths", () => {
    const guide = readFileSync(path.join(process.cwd(), "docs/GUIDE.md"), "utf8");
    expect(guide).toContain("## Part 1. Install");
    expect(guide).not.toMatch(/C:\\_Projects|C:\\Users\\/i);
  });
});

describe("guide progress helpers", () => {
  const steps = guideProgress({ ...EMPTY, ai: "claude", sources: 2, sourcesWaiting: 1, questions: 4, facts: 10, verifiedFacts: 4 });

  it("gives every step a short label and what it unlocks", () => {
    for (const step of GUIDE_STEPS) {
      expect(step.short.length, step.id).toBeGreaterThan(0);
      expect(step.short.length, step.id).toBeLessThanOrEqual(14);
      expect(step.unlocks.length, step.id).toBeGreaterThan(0);
    }
  });

  it("puts steps that need attention first, then the ones not started, in guide order", () => {
    const order = nextSteps(steps).map((s) => s.id);
    expect(order.slice(0, 3)).toEqual(["speech", "import", "profile"]);
    expect(order[3]).toBe("job");
    expect(order).not.toContain("calendar");
    expect(order).not.toContain("insights");
    expect(order).not.toContain("vault");
  });

  it("counts only required steps toward done", () => {
    const counts = guideCounts(steps);
    expect(counts.required).toBe(GUIDE_STEPS.length - 5);
    expect(counts.done).toBe(2);
    expect(counts.warn).toBe(3);
    expect(counts.optional).toBe(2);
  });

  it("reports each phase in order", () => {
    const phases = phaseProgress(steps);
    expect(phases.map((p) => p.phase)).toEqual(["setup", "prepare", "practice", "prove"]);
    expect(phases[0]).toMatchObject({ done: 2, total: 3 });
    expect(phases.reduce((n, p) => n + p.steps.length, 0)).toBe(GUIDE_STEPS.length);
  });

  it("hides Home's setup row once Set up and Prepare are done, whatever is left in Practice and Prove", () => {
    expect(homeSetupShown(steps)).toBe(true);
    const prepared = guideProgress({
      ...EMPTY,
      ai: "claude",
      speechModel: "Parakeet",
      jobs: 1,
      sources: 1,
      questions: 3,
      facts: 2,
      verifiedFacts: 2,
      analyzedRoles: 1,
      briefs: 1,
      libraryAnswers: 1,
      verifiedLibraryAnswers: 1,
    });
    expect(nextSteps(prepared).length).toBeGreaterThan(0);
    expect(homeSetupShown(prepared)).toBe(false);
    expect(homeSetupShown(guideProgress({ ...EMPTY, unlocked: false }))).toBe(true);
  });
});
