import { describe, expect, it } from "vitest";
import { importProgress, importSteps, type ImportStepFacts } from "@/lib/ingest/import-steps";
import { activeHref } from "@/components/nav";

const FRESH: ImportStepFacts = {
  isTranscript: true,
  hasInterview: true,
  hasRecording: true,
  speakersLabeled: false,
  exactTimes: false,
  sectionsSplit: false,
  status: "pending",
  lessonsChecked: false,
};
const INTERVIEW = "/jobs/r1/interview/i1";

const states = (facts: ImportStepFacts, interview: string | null = INTERVIEW) =>
  Object.fromEntries(importSteps(facts, { interview }).map((s) => [s.id, s.state]));

describe("steps for an import", () => {
  it("lists a recorded transcript's steps in working order, speakers next", () => {
    const steps = importSteps(FRESH, { interview: INTERVIEW });
    expect(steps.map((s) => s.id)).toEqual(["file", "speakers", "times", "sections", "questions", "lessons", "people"]);
    expect(states(FRESH)).toEqual({ file: "done", speakers: "next", times: "waiting", sections: "waiting", questions: "todo", lessons: "waiting", people: "todo" });
    expect(importProgress(steps)).toEqual({ done: 1, total: 3 });
  });

  it("asks to file it first when it isn't under an interview, and holds the lessons check", () => {
    const s = states({ ...FRESH, hasInterview: false }, null);
    expect(s.file).toBe("next");
    expect(s.lessons).toBe("waiting");
    const lessons = importSteps({ ...FRESH, hasInterview: false }, { interview: null }).find((x) => x.id === "lessons");
    expect(lessons?.needs).toMatch(/interview/);
    expect(lessons?.href).toBeNull();
  });

  it("moves to reviewing once extraction found questions, and optional steps come next only when the required ones are done", () => {
    const labeled = { ...FRESH, speakersLabeled: true, exactTimes: true, status: "parsed" };
    expect(states(labeled)).toMatchObject({ speakers: "done", times: "done", sections: "todo", questions: "next", lessons: "todo" });
    const q = importSteps(labeled, { interview: INTERVIEW }).find((x) => x.id === "questions");
    expect(q).toMatchObject({ title: "Review the questions and save them", href: "#review" });
    expect(states({ ...labeled, status: "reviewed" })).toMatchObject({ questions: "done", sections: "next", lessons: "todo" });
  });

  it("points the lessons and run-of-show feeds at the interview's After tab", () => {
    const steps = importSteps(FRESH, { interview: INTERVIEW });
    expect(steps.find((s) => s.id === "lessons")?.href).toBe(`${INTERVIEW}?tab=after#lessons`);
    expect(steps.find((s) => s.id === "sections")?.feeds.map((f) => f.href)).toContain(`${INTERVIEW}?tab=after#actual-run-of-show`);
  });

  it("gives notes only the filing, question and people steps", () => {
    const steps = importSteps({ ...FRESH, isTranscript: false, hasRecording: false }, { interview: INTERVIEW });
    expect(steps.map((s) => s.id)).toEqual(["file", "questions", "people"]);
    expect(steps[1]?.state).toBe("next");
  });

  it("marks what the interviewers shared as an optional step, done once something is kept", () => {
    const people = (f: ImportStepFacts) => importSteps(f, { interview: INTERVIEW }).find((s) => s.id === "people");
    expect(people(FRESH)).toMatchObject({ optional: true, state: "todo", href: "#people" });
    expect(people({ ...FRESH, peopleKept: true })?.state).toBe("done");
  });

  it("keeps the menu on Imports for both tabs and every import", () => {
    expect(activeHref("/import")).toBe("/import");
    expect(activeHref("/sources")).toBe("/import");
    expect(activeHref("/sources/abc")).toBe("/import");
  });
});
