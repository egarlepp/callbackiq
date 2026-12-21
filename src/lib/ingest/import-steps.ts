/**
 * The order to work through one import (transcript, notes or recording), what
 * each step needs, and which pages each step feeds. Pure, so the source page
 * and its tests read the same list.
 */

export type ImportStepId = "file" | "speakers" | "times" | "sections" | "questions" | "lessons" | "people";
export type ImportStepState = "done" | "next" | "todo" | "waiting";

export interface ImportStepFacts {
  /** A transcript with text (a recording counts once it is transcribed); notes are not. */
  isTranscript: boolean;
  /** Filed under one interview of a job. */
  hasInterview: boolean;
  /** The import keeps its recording. */
  hasRecording: boolean;
  speakersLabeled: boolean;
  /** Each part has a time measured from the recording, not estimated. */
  exactTimes: boolean;
  /** Split into sections that still match the parts. */
  sectionsSplit: boolean;
  /** pending | parsed | reviewed | failed */
  status: string;
  lessonsChecked: boolean;
  /** Something the interviewers said about themselves was kept from this import. */
  peopleKept?: boolean;
}

/** Where a step's result shows up. `href` null: on this page. */
export interface ImportFeed {
  label: string;
  href: string | null;
}

export interface ImportStep {
  id: ImportStepId;
  title: string;
  /** Why it matters, in one sentence. */
  why: string;
  state: ImportStepState;
  /** What the step is waiting on, when it can't run yet. */
  needs?: string;
  optional?: boolean;
  /** Where the step is done: an anchor on the source page (#speakers) or another page. Null when it can't be reached yet. */
  href: string | null;
  feeds: ImportFeed[];
}

export interface ImportStepLinks {
  /** The interview page, when filed under one. */
  interview: string | null;
}

export function importSteps(f: ImportStepFacts, links: ImportStepLinks): ImportStep[] {
  const steps: Omit<ImportStep, "state">[] = [];
  const done = new Set<ImportStepId>();
  const waiting = new Map<ImportStepId, string>();
  const after = (tab: string, anchor: string) => (links.interview ? `${links.interview}?tab=${tab}#${anchor}` : null);

  steps.push({
    id: "file",
    title: "File it under its interview",
    why: "Puts the call on that interview's page, and lets the steps below compare it with what you planned.",
    href: "#manage",
    feeds: [{ label: "Interview page", href: links.interview }],
  });
  if (f.hasInterview) done.add("file");

  if (f.isTranscript) {
    steps.push({
      id: "speakers",
      title: "Label who said what",
      why: "Tells their questions from your answers, so extraction is cleaner and your answers can be timed and checked.",
      href: "#speakers",
      feeds: [
        { label: "Question extraction", href: null },
        { label: "Lessons check", href: after("after", "lessons") },
      ],
    });
    if (f.speakersLabeled) done.add("speakers");

    if (f.hasRecording) {
      steps.push({
        id: "times",
        title: "Get times from the recording",
        why: "Exact times for the time filter, the over-time marking and how long each answer ran.",
        optional: true,
        href: "#speakers",
        feeds: [{ label: "When it was said filter", href: null }],
      });
      if (f.exactTimes) done.add("times");
      else if (!f.speakersLabeled) waiting.set("times", "speakers labeled first");
    }

    steps.push({
      id: "sections",
      title: "Split the call into sections",
      why: "Shows what ran long, what was skipped and what came up that you didn't plan for.",
      optional: true,
      href: "#sections",
      feeds: [
        { label: "Part of the call filter", href: null },
        { label: "Run of show: planned and actual", href: after("after", "actual-run-of-show") },
      ],
    });
    if (f.sectionsSplit) done.add("sections");
    else if (!f.speakersLabeled) waiting.set("sections", "speakers labeled first");
  }

  steps.push({
    id: "questions",
    title: f.status === "parsed" ? "Review the questions and save them" : "Extract the questions",
    why:
      f.status === "parsed"
        ? "Nothing reaches your question bank until you save the review."
        : "Finds each question you were asked and your answer to it.",
    href: f.status === "parsed" ? "#review" : "#questions",
    feeds: [
      { label: "Question bank", href: "/questions" },
      { label: "Check the scorer", href: "/grading" },
      { label: "Practice", href: "/practice" },
      { label: "Asked during the call", href: after("after", "likely") },
    ],
  });
  if (f.status === "reviewed") done.add("questions");

  if (f.isTranscript) {
    steps.push({
      id: "lessons",
      title: "Check your lessons learned",
      why: "Scores the call against the lessons you set for yourself, from your own answers.",
      optional: true,
      href: after("after", "lessons"),
      feeds: [
        { label: "Lessons in this interview", href: after("after", "lessons") },
        { label: "Lessons learned", href: "/lessons" },
      ],
    });
    if (f.lessonsChecked) done.add("lessons");
    else if (!f.hasInterview) waiting.set("lessons", "filed under an interview first");
    else if (!f.speakersLabeled) waiting.set("lessons", "speakers labeled first");
  }

  steps.push({
    id: "people",
    title: "Keep what the interviewers shared",
    why: "Their background, priorities, common ground and the follow-ups you promised, kept on each person for the next call and your thank-you notes.",
    optional: true,
    href: "#people",
    feeds: [
      { label: "People on the company page", href: null },
      { label: "Who you're meeting", href: links.interview },
    ],
  });
  if (f.peopleKept) done.add("people");

  let nextGiven = false;
  return steps.map((s) => {
    if (done.has(s.id)) return { ...s, state: "done" as const };
    const need = waiting.get(s.id);
    if (need) return { ...s, state: "waiting" as const, needs: need };
    // The first open required step is next; an optional one is next only when every required step is done.
    const requiredOpen = steps.some((o) => !o.optional && !done.has(o.id) && !waiting.has(o.id));
    if (!nextGiven && (!s.optional || !requiredOpen)) {
      nextGiven = true;
      return { ...s, state: "next" as const };
    }
    return { ...s, state: "todo" as const };
  });
}

/** "3 of 5 done", counting required steps only. */
export function importProgress(steps: ImportStep[]): { done: number; total: number } {
  const required = steps.filter((s) => !s.optional);
  return { done: required.filter((s) => s.state === "done").length, total: required.length };
}
