"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { deleteView, saveView } from "@/lib/services/saved-views";

const safeBack = (v: FormDataEntryValue | null) => (typeof v === "string" && v.startsWith("/questions") ? v : "/questions");
const withParam = (back: string, key: string, value: string) => `${back}${back.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

/** Saves the Question bank list as it is now (filters, sort, grouping, rows per page) under a name, then opens it. */
export async function saveViewAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = safeBack(form.get("back"));
  const name = form.get("name");
  const query = form.get("query");
  let saved;
  try {
    saved = saveView(ctx.database.db, typeof name === "string" ? name : "", typeof query === "string" ? query : "");
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(withParam(saved.query ? `/questions?${saved.query}` : "/questions", "viewSaved", saved.name));
}

export async function deleteViewAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = safeBack(form.get("back"));
  try {
    deleteView(ctx.database.db, id);
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(withParam(back, "viewDeleted", "1"));
}
