"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { addLesson, deleteLesson, updateLesson } from "@/lib/services/lessons";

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
