"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { LESSON_CHECK_KINDS, type LessonCheckKind } from "@/lib/db/schema";
import { draftMissingChecks } from "@/lib/services/lesson-score";
import { addLesson, deleteLesson, saveLessonCheck, updateLesson } from "@/lib/services/lessons";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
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
  if (!client) redirect(`/lessons?error=${encodeURIComponent("Add a Claude API key in Settings to draft checks.")}`);
  const { db } = ctx.database;
  startBackgroundRun(ctx, { feature: "lesson-checks", key: "lesson-checks", label: "Draft checks for your lessons", href: "/lessons" }, async () => {
    const n = await draftMissingChecks(db, client);
    return { message: n ? `${n} ${n === 1 ? "check" : "checks"} drafted. Read each one, then turn scoring on.` : "Every lesson already has a check.", href: "/lessons" };
  });
  redirect("/lessons?drafting=1");
}
