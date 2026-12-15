"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { setPracticeTimer } from "@/lib/services/settings";

export async function savePracticeTimerAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    if (form.get("reset") === "1") setPracticeTimer(ctx.database.db, null);
    else setPracticeTimer(ctx.database.db, { warnSeconds: form.get("warnSeconds") as string, limitSeconds: form.get("limitSeconds") as string });
  } catch (err) {
    redirect(`/settings/practice?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect("/settings/practice?saved=1");
}
