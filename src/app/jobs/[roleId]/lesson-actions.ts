"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { jobLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { localIsoDate } from "@/lib/jobs/calendar";
import { listProcess } from "@/lib/services/hiring-process";
import { logJobActivity, logRoundActivity } from "@/lib/services/job-activity";
import { addLessonFromDebrief, checkJobRounds, keepDebriefPointForJob, matchDebriefPoint, reopenDebriefPoint } from "@/lib/services/job-lessons";
import { addPrepStep, roundPrep } from "@/lib/services/job-prep";
import { getLesson } from "@/lib/services/lessons";

/*
 * Server actions for the job page's Lessons tab. Debrief points are the
 * user's own words and are never logged or echoed in errors.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const tabPath = (roleId: string, query = "", anchor = "") => `/jobs/${encodeURIComponent(roleId)}?tab=lessons${query}${anchor}`;
const withError = (roleId: string, err: unknown, anchor = "") => tabPath(roleId, `&error=${encodeURIComponent(friendlyError(err))}`, anchor);

/** Checks every done round that has no current check; rounds already checked are skipped. */
export async function checkJobRoundsAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client) redirect(withError(roleId, new Error("Connect an AI service in Settings to check your calls."), "#lessons-rounds"));
  const { db } = ctx.database;
  const href = tabPath(roleId, "", "#lessons-rounds");
  startBackgroundRun(ctx, { feature: "lesson-score", key: `lesson-score-job:${roleId}`, label: `Lessons check: ${jobLabel(db, roleId)}`, href }, async () => {
    const r = await checkJobRounds(db, client, listProcess(db, roleId, localIsoDate(new Date())));
    if (r.checked) logJobActivity(db, roleId, `Checked ${r.checked} ${r.checked === 1 ? "round" : "rounds"} against your lessons learned`);
    const parts = [
      r.checked ? `Checked ${r.checked} ${r.checked === 1 ? "round" : "rounds"}` : "No round needed a check",
      r.skipped ? `skipped ${r.skipped} already checked` : "",
      r.failed ? `${r.failed} failed, try again` : "",
    ].filter(Boolean);
    return { message: `${parts.join(", ")}.`, href, failed: r.failed > 0 && r.checked === 0 };
  });
  redirect(href);
}

export async function addLessonFromDebriefAction(roleId: string, roundId: string, key: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    addLessonFromDebrief(ctx.database.db, roleId, roundId, key);
    logRoundActivity(ctx.database.db, roundId, "Made a debrief point a lesson");
  } catch (err) {
    redirect(withError(roleId, err, "#lessons-inbox"));
  }
  redirect(tabPath(roleId, `&ok=${encodeURIComponent("Added to your lessons learned. Turn on its check in Lessons learned to score it.")}`, "#lessons-inbox"));
}

export async function matchDebriefPointAction(roleId: string, roundId: string, key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const lessonId = str(form, "lesson");
    if (!lessonId) throw new Error("Pick the lesson this point is the same as.");
    matchDebriefPoint(ctx.database.db, roleId, roundId, key, lessonId);
  } catch (err) {
    redirect(withError(roleId, err, "#lessons-inbox"));
  }
  redirect(tabPath(roleId, "", "#lessons-inbox"));
}

export async function keepPointForJobAction(roleId: string, roundId: string, key: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    keepDebriefPointForJob(ctx.database.db, roleId, roundId, key);
  } catch (err) {
    redirect(withError(roleId, err, "#lessons-inbox"));
  }
  redirect(tabPath(roleId, "", "#lessons-inbox"));
}

export async function reopenPointAction(roleId: string, roundId: string, key: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    reopenDebriefPoint(ctx.database.db, roleId, roundId, key);
  } catch (err) {
    redirect(withError(roleId, err, "#lessons-inbox"));
  }
  redirect(tabPath(roleId, "", "#lessons-inbox"));
}

/** Adds "Lesson: <title>" to the next round's prep, once. */
export async function addLessonPrepAction(roleId: string, roundId: string, lessonId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let added = false;
  try {
    const lesson = getLesson(db, lessonId);
    if (!lesson) throw new Error("That lesson no longer exists.");
    const title = `Lesson: ${lesson.title}`.slice(0, 200);
    if (!roundPrep(db, roundId).some((s) => s.title === title)) {
      addPrepStep(db, roundId, { title, offsetDays: 1 });
      logRoundActivity(db, roundId, "Added a lesson to the prep");
      added = true;
    }
  } catch (err) {
    redirect(withError(roleId, err, "#lessons-focus"));
  }
  redirect(tabPath(roleId, `&ok=${encodeURIComponent(added ? "Added to the round's prep." : "It is already in the round's prep.")}`, "#lessons-focus"));
}
