"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { claudeClient, friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { COUNT_METRICS, type CountMetric, LESSON_CHECK_KINDS, type LessonCheckKind } from "@/lib/db/schema";
import { addLessonFromDebrief, keepDebriefPointForJob, matchDebriefPoint } from "@/lib/services/job-lessons";
import { draftMissingChecks } from "@/lib/services/lesson-score";
import { addLesson, deleteLesson, saveLessonCheck, updateLesson } from "@/lib/services/lessons";
import { addSuggestedLesson, dismissSuggestedLesson, findLessonsWithAi, matchSuggestedLesson, reopenSuggestedLesson } from "@/lib/services/possible-lessons";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/** A number typed in a form, or null when there is none. */
const num = (form: FormData, key: string): number | null => {
  const v = str(form, key).trim();
  return v && Number.isFinite(Number(v)) ? Number(v) : null;
};

export async function addLessonAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    addLesson(ctx.database.db, { title: str(form, "title"), text: str(form, "text") });
  } catch (err) {
    redirect(`/lessons?error=${encodeURIComponent(friendlyError(err))}`);
  }
  revalidatePath("/lessons");
  redirect("/lessons?added=1");
}

export async function updateLessonAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateLesson(ctx.database.db, id, { title: str(form, "title"), text: str(form, "text") });
  } catch (err) {
    redirect(`/lessons?error=${encodeURIComponent(friendlyError(err))}`);
  }
  revalidatePath("/lessons");
  redirect("/lessons?saved=1");
}

export async function deleteLessonAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteLesson(ctx.database.db, id);
  revalidatePath("/lessons");
  redirect("/lessons?deleted=1");
}

/** Saves how a lesson is checked in calls, and whether it is scored. */
export async function saveLessonCheckAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const kind = str(form, "kind");
  try {
    if (!(LESSON_CHECK_KINDS as readonly string[]).includes(kind)) throw new Error("Pick how this lesson is checked.");
    saveLessonCheck(ctx.database.db, id, {
      kind: kind as LessonCheckKind,
      keptWhen: str(form, "keptWhen"),
      missedWhen: str(form, "missedWhen"),
      appliesTo: str(form, "appliesTo"),
      metric: (COUNT_METRICS as readonly string[]).includes(str(form, "metric")) ? (str(form, "metric") as CountMetric) : null,
      target: num(form, "target"),
      on: form.get("on") === "on",
    });
  } catch (err) {
    redirect(`/lessons?error=${encodeURIComponent(friendlyError(err))}&open=${encodeURIComponent(id)}#lesson-${encodeURIComponent(id)}`);
  }
  revalidatePath("/lessons");
  redirect(`/lessons?check=1&open=${encodeURIComponent(id)}#lesson-${encodeURIComponent(id)}`);
}

/** Drafts a check for every lesson that has none, in the background. Drafts are saved switched off. */
export async function draftChecksAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect(`/lessons?error=${encodeURIComponent("Connect an AI service in Settings to draft checks.")}`);
  const { db } = ctx.database;
  startBackgroundRun(ctx, { feature: "lesson-checks", key: "lesson-checks", label: "Draft checks for your lessons", href: "/lessons" }, async () => {
    const n = await draftMissingChecks(db, client);
    return { message: n ? `${n} ${n === 1 ? "check" : "checks"} drafted. Read each one, then turn scoring on.` : "Every lesson already has a check.", href: "/lessons" };
  });
  redirect("/lessons?drafting=1");
}

// ── Possible lessons ────────────────────────────────────────────────────────

/** Where a debrief point sits; its decisions are shared with the job's Lessons tab. */
type Point = { roleId: string; roundId: string; pointKey: string } | null;

const possibleError = (err: unknown) => `/lessons?error=${encodeURIComponent(friendlyError(err))}#possible`;

/** Makes a possible lesson one of the user's lessons, with its check. */
export async function addPossibleLessonAction(key: string, point: Point, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    if (point) addLessonFromDebrief(db, point.roleId, point.roundId, point.pointKey);
    else addSuggestedLesson(db, rubrics(), key, num(form, "target") ?? undefined);
  } catch (err) {
    redirect(possibleError(err));
  }
  redirect(`/lessons?added=${key.startsWith("count:") ? "counted" : "1"}`);
}

export async function matchPossibleLessonAction(key: string, point: Point, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    const lessonId = str(form, "lesson");
    if (!lessonId) throw new Error("Pick the lesson this is the same as.");
    if (point) matchDebriefPoint(db, point.roleId, point.roundId, point.pointKey, lessonId);
    else matchSuggestedLesson(db, rubrics(), key, lessonId);
  } catch (err) {
    redirect(possibleError(err));
  }
  redirect("/lessons#possible");
}

export async function dismissPossibleLessonAction(key: string, point: Point): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    if (point) keepDebriefPointForJob(db, point.roleId, point.roundId, point.pointKey);
    else dismissSuggestedLesson(db, rubrics(), key);
  } catch (err) {
    redirect(possibleError(err));
  }
  redirect("/lessons#possible");
}

/** Puts a dismissed suggestion back, or suggests a pattern on its own that was taken as covered by a lesson. */
export async function reopenPossibleLessonAction(key: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    reopenSuggestedLesson(ctx.database.db, rubrics(), key);
  } catch (err) {
    redirect(possibleError(err));
  }
  redirect("/lessons#possible");
}

/** Has Claude read the newest labeled calls for lessons counting can't find, in the background. */
export async function lookDeeperAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect(possibleError(new Error("Connect an AI service in Settings to look deeper with AI.")));
  const { db } = ctx.database;
  const href = "/lessons#possible";
  startBackgroundRun(ctx, { feature: "lesson-suggestions", key: "lesson-suggestions", label: "Look for lessons in your calls", href }, async () => {
    const { found, calls } = await findLessonsWithAi(db, client);
    const read = `${calls} ${calls === 1 ? "call" : "calls"} read`;
    return { message: found ? `${read}: ${found} possible ${found === 1 ? "lesson" : "lessons"} found.` : `${read}: nothing new worth a lesson.`, href };
  });
  redirect("/lessons?looking=1#possible");
}
