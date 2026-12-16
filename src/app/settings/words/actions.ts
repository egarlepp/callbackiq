"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { addWordFix, deleteWordFix, updateWordFix } from "@/lib/services/word-fixes";

const PAGE = "/settings/words";
const field = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/** Adds a word fix by hand; it is used straight away. */
export async function addWordFixAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    addWordFix(ctx.database.db, {
      heard: field(form, "heard"),
      replacement: field(form, "replacement"),
      companyId: field(form, "companyId") || null,
    });
  } catch (err) {
    redirect(`${PAGE}?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect(`${PAGE}?saved=added`);
}

/** Approves a fix (use it now), turns it on or off, or deletes it. */
export async function changeWordFixAction(id: string, change: "approve" | "on" | "off" | "delete"): Promise<void> {
  const ctx = await requireUnlocked();
  const db = ctx.database.db;
  try {
    if (change === "delete") deleteWordFix(db, id);
    else updateWordFix(db, id, change === "approve" ? { trusted: true, enabled: true } : { enabled: change === "on" });
  } catch (err) {
    redirect(`${PAGE}?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect(`${PAGE}?saved=${change}`);
}
