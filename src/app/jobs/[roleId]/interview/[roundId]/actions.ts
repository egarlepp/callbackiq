"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { roundLabel } from "@/lib/app/run-labels";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { formatTime } from "@/lib/jobs/calendar";
import { MAX_SEGMENTS } from "@/lib/jobs/run-of-show";
import { logRoundActivity } from "@/lib/services/job-activity";
import { addPrepStep, deletePrepStep, roundPrep, setPrepDone } from "@/lib/services/job-prep";
import { addAskToInterview, saveAskedBack, saveInterviewAsksToLibrary } from "@/lib/services/ask-library";
import { askListFor, editAskList, interviewPage, saveAskQuestions, saveLiveLayout, saveLiveNotes, saveRunOfShow } from "@/lib/services/interview-page";
import { markLiveUsed, readRoundOwnQuestions, setQuestionMatch } from "@/lib/services/after-call";
import { scoreRoundLessons } from "@/lib/services/lesson-score";
import {
  acceptChanges,
  addEarlier,
  addLikely,
  forgetRoleQuestion,
  LikelyError,
  matchLikely,
  putBackLikely,
  saveLikelyForRole,
  setLikelyAsker,
  setLikelyWording,
  skipChanges,
  skipEarlier,
  takeOffLikely,
  unlockLikely,
} from "@/lib/services/likely-questions";
import { readRoundInsights } from "@/lib/services/person-insights";
import type { LikelyEditResult } from "@/components/interview/likely-edit";
import type { SaveNotesResult } from "@/components/interview/live-cockpit";

/*
 * Server actions for the interview page. Notes and questions are the user's
 * own words and are never logged or echoed in errors.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const pagePath = (roleId: string, roundId: string) => `/jobs/${encodeURIComponent(roleId)}/interview/${encodeURIComponent(roundId)}`;
const withError = (roleId: string, roundId: string, err: unknown, tab: "before" | "live" | "after" = "before") =>
  `${pagePath(roleId, roundId)}?tab=${tab}&error=${encodeURIComponent(friendlyError(err))}`;

export async function togglePrepHereAction(roleId: string, roundId: string, stepId: string, done: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setPrepDone(ctx.database.db, roundId, stepId, done);
    const step = roundPrep(ctx.database.db, roundId).find((s) => s.id === stepId);
    if (step) logRoundActivity(ctx.database.db, roundId, `${done ? "Prep done" : "Prep reopened"}: ${step.title}`);
  } catch (err) {
    redirect(withError(roleId, roundId, err));
  }
  redirect(`${pagePath(roleId, roundId)}?tab=before#days`);
}

export async function addPrepStepHereAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    addPrepStep(ctx.database.db, roundId, { title: str(form, "title"), offsetDays: Number(str(form, "offsetDays") || "0") });
    logRoundActivity(ctx.database.db, roundId, "Added a prep step");
  } catch (err) {
    redirect(withError(roleId, roundId, err));
  }
  redirect(`${pagePath(roleId, roundId)}?tab=before#days`);
}

export async function deletePrepStepHereAction(roleId: string, roundId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  deletePrepStep(ctx.database.db, roundId, stepId);
  logRoundActivity(ctx.database.db, roundId, "Removed a prep step");
  redirect(`${pagePath(roleId, roundId)}?tab=before#days`);
}

export async function saveRunOfShowAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const titles = form.getAll("title").map(String);
  const minutes = form.getAll("minutes").map(String);
  const lands = form.getAll("land").map(String);
  const segments = titles
    .slice(0, MAX_SEGMENTS)
    .map((title, i) => ({ title: title.trim(), minutes: minutes[i] ?? "", land: (lands[i] ?? "").trim() }))
    .filter((s) => s.title);
  try {
    saveRunOfShow(ctx.database.db, roleId, roundId, segments);
    logRoundActivity(ctx.database.db, roundId, "Edited the run of show");
  } catch (err) {
    redirect(withError(roleId, roundId, err));
  }
  redirect(`${pagePath(roleId, roundId)}?tab=before&saved=1#run-of-show`);
}

export async function resetRunOfShowAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveRunOfShow(ctx.database.db, roleId, roundId, null);
  } catch (err) {
    redirect(withError(roleId, roundId, err));
  }
  redirect(`${pagePath(roleId, roundId)}?tab=before#run-of-show`);
}

export async function saveAskQuestionsAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveAskQuestions(ctx.database.db, roleId, roundId, str(form, "questions"));
  } catch (err) {
    redirect(withError(roleId, roundId, err));
  }
  redirect(`${pagePath(roleId, roundId)}?tab=before&saved=1#ask`);
}

/** Takes one question off this interview's list, found by its words so a list changed in another tab is not cut in the wrong place. */
export async function removeAskHereAction(roleId: string, roundId: string, question: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const { db } = ctx.database;
    editAskList(db, roleId, roundId, askListFor(db, roleId, roundId).indexOf(question), "remove");
  } catch (err) {
    redirect(`${withError(roleId, roundId, err)}#ask`);
  }
  redirect(`${pagePath(roleId, roundId)}?tab=before#ask`);
}

/** Called from the Live view as the user types; returns instead of redirecting. */
export async function saveLiveNotesAction(roleId: string, roundId: string, text: string): Promise<SaveNotesResult> {
  try {
    const ctx = await requireUnlocked();
    if (typeof text !== "string") return { ok: false, error: "Not saved." };
    const now = new Date();
    saveLiveNotes(ctx.database.db, roleId, roundId, text, now);
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    return { ok: true, at: formatTime(hhmm) ?? hhmm };
  } catch (err) {
    return { ok: false, error: `Not saved: ${friendlyError(err)}` };
  }
}

const okTo = (roleId: string, roundId: string, message: string, anchor: string, tab: "before" | "after" = "before") =>
  `${pagePath(roleId, roundId)}?tab=${tab}&ok=${encodeURIComponent(message)}#${anchor}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Puts the ticked library questions on this interview's list. */
export async function addAskFromLibraryAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let n = 0;
  try {
    const { db } = ctx.database;
    const current = interviewPage(db, roleId, roundId).askQuestions;
    n = addAskToInterview(db, roleId, roundId, form.getAll("askId").filter((v): v is string => typeof v === "string"), current);
  } catch (err) {
    redirect(`${withError(roleId, roundId, err)}#ask`);
  }
  redirect(okTo(roleId, roundId, `Added ${plural(n, "question", "questions")} from your library.`, "ask"));
}

/** Saves the ticked questions from this interview's list into the library. */
export async function saveAsksToLibraryAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let n = 0;
  try {
    n = saveInterviewAsksToLibrary(ctx.database.db, roleId, roundId, form.getAll("text").filter((v): v is string => typeof v === "string"));
  } catch (err) {
    redirect(`${withError(roleId, roundId, err)}#ask`);
  }
  redirect(okTo(roleId, roundId, `Saved ${plural(n, "question", "questions")} to your library.`, "ask"));
}

/** Which questions were asked in the call, and what the interviewer said. */
export async function saveAskedBackAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let n = 0;
  try {
    const questions = form.getAll("question").filter((v): v is string => typeof v === "string");
    const answers = form.getAll("answer").filter((v): v is string => typeof v === "string");
    const asked = new Set(form.getAll("asked").filter((v): v is string => typeof v === "string"));
    n = saveAskedBack(
      ctx.database.db,
      roleId,
      roundId,
      questions.map((question, i) => ({ question, answer: answers[i] ?? "", asked: asked.has(String(i)) })),
    );
    logRoundActivity(ctx.database.db, roundId, "Noted the answers to your questions");
  } catch (err) {
    redirect(`${withError(roleId, roundId, err, "after")}#asked-back`);
  }
  redirect(okTo(roleId, roundId, `Saved: ${plural(n, "question", "questions")} asked.`, "asked-back", "after"));
}

/** Called by the Live view when its timer first starts, so the page can say the view was used. */
export async function markLiveUsedAction(roleId: string, roundId: string): Promise<void> {
  try {
    const ctx = await requireUnlocked();
    markLiveUsed(ctx.database.db, roleId, roundId);
  } catch {
    // The timer must keep running whatever happens here.
  }
}

/** Attaches a question asked in the call to a likely question, or marks it as not one of them. */
export async function attachAskedQuestionAction(roleId: string, roundId: string, tab: "before" | "after", form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const before = str(form, "before");
  try {
    setQuestionMatch(ctx.database.db, roleId, roundId, str(form, "askedId"), before === "auto" ? undefined : before === "" ? null : before);
  } catch (err) {
    redirect(`${withError(roleId, roundId, err, tab)}#likely`);
  }
  redirect(`${pagePath(roleId, roundId)}?tab=${tab}&view=compare#likely`);
}

/** Saves the ticked "you could have asked" questions to the Questions to ask library. */
export async function saveCouldAsksAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let n = 0;
  try {
    n = saveInterviewAsksToLibrary(ctx.database.db, roleId, roundId, form.getAll("text").filter((v): v is string => typeof v === "string"));
  } catch (err) {
    redirect(`${withError(roleId, roundId, err, "after")}#asked-back`);
  }
  redirect(okTo(roleId, roundId, `Saved ${plural(n, "question", "questions")} to your library.`, "asked-back", "after"));
}

/** Has Claude read this interview's transcript for the questions you asked and could have asked, in the background. */
export async function readOwnQuestionsAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  const href = `${pagePath(roleId, roundId)}?tab=after#asked-back`;
  if (!client) redirect(`${withError(roleId, roundId, new Error("Connect an AI service in Settings to read the transcript."), "after")}#asked-back`);
  const { db } = ctx.database;
  startBackgroundRun(ctx, { feature: "own-questions", key: `own-questions:${roundId}`, label: `Your questions: ${roundLabel(db, roundId)}`, href }, async () => {
    const n = await readRoundOwnQuestions(db, client, roundId);
    logRoundActivity(db, roundId, `Read your questions from the transcript (${n})`);
    return { message: `${plural(n, "question", "questions")} you asked found in the transcript.`, href };
  });
  redirect(href);
}

/** Checks this interview's labeled transcript against the lessons learned that have scoring on, in the background. */
export async function scoreLessonsAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  const href = `${pagePath(roleId, roundId)}?tab=after#lessons`;
  if (!client) redirect(`${withError(roleId, roundId, new Error("Connect an AI service in Settings to check the call."), "after")}#lessons`);
  const { db } = ctx.database;
  startBackgroundRun(ctx, { feature: "lesson-score", key: `lesson-score:${roundId}`, label: `Lessons followed: ${roundLabel(db, roundId)}`, href }, async () => {
    const followed = await scoreRoundLessons(db, client, roundId);
    logRoundActivity(db, roundId, "Checked the call against your lessons learned");
    return {
      message: followed.percent === null ? "None of your scored lessons came up in this call." : `Lessons followed: ${followed.percent}% (${followed.fullyKept} of ${followed.counted} fully kept).`,
      href,
    };
  });
  redirect(href);
}

/** Has the AI read the people on this interview (or one of them) into background, what they care about and common ground. */
export async function personInsightsAction(roleId: string, roundId: string, personId: string | null): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  const href = `${pagePath(roleId, roundId)}?tab=before#people`;
  if (!client) redirect(`${withError(roleId, roundId, new Error("Connect an AI service in Settings to read their profiles."))}#people`);
  const { db } = ctx.database;
  startBackgroundRun(ctx, { feature: "person-insights", key: `person-insights:${roundId}`, label: `Who you're meeting: ${roundLabel(db, roundId)}`, href }, async () => {
    const n = await readRoundInsights(db, client, roundId, personId);
    return { message: n === 1 ? "Their profile is up to date." : `${n} profiles are up to date.`, href };
  });
  redirect(href);
}

/** Has the AI match the likely questions to the people on this interview, in the background. Its changes wait for a yes. */
export async function matchLikelyAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  const href = `${pagePath(roleId, roundId)}?tab=before#likely`;
  if (!client) redirect(`${withError(roleId, roundId, new Error("Connect an AI service in Settings to match the questions."))}#likely`);
  const { db } = ctx.database;
  startBackgroundRun(ctx, { feature: "question-match", key: `question-match:${roundId}`, label: `Likely questions: ${roundLabel(db, roundId)}`, href }, async () => {
    const n = await matchLikely(db, client, roleId, roundId);
    logRoundActivity(db, roundId, "Matched the likely questions with AI");
    return { message: n ? `${plural(n, "change", "changes")} suggested. Accept or skip each one.` : "The questions already fit. No changes suggested.", href };
  });
  redirect(href);
}

/**
 * One edit to the likely questions; the form's `op` says which. Returns
 * instead of redirecting, so the page stays where the user is.
 */
export async function editLikelyAction(roleId: string, roundId: string, _prev: LikelyEditResult, form: FormData): Promise<LikelyEditResult> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const ref = str(form, "ref");
  const id = str(form, "id");
  const key = str(form, "key");
  let result: LikelyEditResult = {};
  try {
    switch (str(form, "op")) {
      case "asker":
        setLikelyAsker(db, roleId, roundId, ref, str(form, "who") || null);
        break;
      case "wording":
        setLikelyWording(db, roleId, roundId, ref, str(form, "question"));
        break;
      case "off":
        result = { undo: { ref, question: takeOffLikely(db, roleId, roundId, ref) } };
        break;
      case "back":
        putBackLikely(db, roleId, roundId, ref);
        break;
      case "unlock":
        unlockLikely(db, roleId, roundId, ref);
        break;
      case "add":
        addLikely(db, roleId, roundId, str(form, "question"), str(form, "who") || null);
        result = { note: "Question added." };
        break;
      case "accept": {
        const n = acceptChanges(db, roleId, roundId, id ? [id] : null);
        result = id ? {} : { note: `${plural(n, "change", "changes")} accepted.` };
        break;
      }
      case "skip":
        skipChanges(db, roleId, roundId, id ? [id] : null);
        break;
      case "earlier-add":
        addEarlier(db, roleId, roundId, key);
        break;
      case "earlier-skip":
        skipEarlier(db, roleId, roundId, key);
        break;
      case "role-on":
        result = { note: `Saved for ${saveLikelyForRole(db, roleId, roundId, ref, true).join(" and ")}. It will be suggested when you meet that role again in this kind of round.` };
        break;
      case "role-off":
        saveLikelyForRole(db, roleId, roundId, ref, false);
        break;
      case "forget":
        forgetRoleQuestion(db, id);
        break;
      default:
        throw new LikelyError("That change is not known. Reload the page and try again.");
    }
  } catch (err) {
    result = { error: friendlyError(err) };
  }
  revalidatePath("/", "layout");
  return result;
}

/** Saves the Live view the user built for this interview. */
export async function saveLiveLayoutAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const raw = str(form, "layout");
    if (raw.length > 200_000) throw new Error("That layout is too large to save.");
    saveLiveLayout(ctx.database.db, roleId, roundId, JSON.parse(raw));
    logRoundActivity(ctx.database.db, roundId, "Built the Live view");
  } catch (err) {
    redirect(`${pagePath(roleId, roundId)}?tab=live&error=${encodeURIComponent(err instanceof SyntaxError ? "That layout could not be read. Try again." : friendlyError(err))}#live-builder`);
  }
  redirect(`${pagePath(roleId, roundId)}?tab=live&ok=${encodeURIComponent("Live view saved.")}`);
}

export async function resetLiveLayoutAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveLiveLayout(ctx.database.db, roleId, roundId, null);
  } catch (err) {
    redirect(`${withError(roleId, roundId, err, "live")}`);
  }
  redirect(`${pagePath(roleId, roundId)}?tab=live&ok=${encodeURIComponent("Back to the suggested Live view.")}`);
}
