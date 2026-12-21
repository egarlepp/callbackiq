"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { setWordLists } from "@/lib/services/settings";

const lines = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

export async function saveWordListsAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    if (form.get("reset") === "1") setWordLists(ctx.database.db, null);
    else setWordLists(ctx.database.db, { fillers: lines(form.get("fillers")), hedges: lines(form.get("hedges")) });
  } catch (err) {
    redirect(`/settings/counted?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect("/settings/counted?saved=1");
}
