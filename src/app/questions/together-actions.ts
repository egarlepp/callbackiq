"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { safeBack, withParam } from "@/lib/app/back-path";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { acceptSuggestion, dismissSuggestion, linkAskedTogether, unlinkAskedTogether } from "@/lib/services/asked-together";

/*
 * "Asked together": from the Question bank (bulk bar, suggestions, a row's
 * Answers) and from an interview's question list on the job page. Each action
 * returns to the page it came from.
 */

const strings = (form: FormData, name: string) => form.getAll(name).filter((v): v is string => typeof v === "string" && v.length > 0);
const back = (form: FormData) => safeBack(String(form.get("back") ?? "/questions"));

/** Links the ticked questions as asked together in the interview picked. */
export async function linkAskedTogetherAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(form);
  const ids = strings(form, "togetherQuestionId");
  try {
    linkAskedTogether(ctx.database.db, { questionIds: ids, key: String(form.get("togetherKey") ?? "") });
  } catch (err) {
    redirect(withParam(to, "error", friendlyError(err)));
  }
  redirect(withParam(to, "together", String(new Set(ids).size)));
}

/** Takes one question out of a group asked together. */
export async function unlinkAskedTogetherAction(questionId: string, groupId: string, backTo: string): Promise<void> {
  const ctx = await requireUnlocked();
  const to = safeBack(backTo);
  try {
    unlinkAskedTogether(ctx.database.db, questionId, groupId);
  } catch (err) {
    redirect(withParam(to, "error", friendlyError(err)));
  }
  redirect(withParam(to, "togetherDone", "unlinked"));
}

/** Accepts one "Possibly asked together" suggestion. */
export async function acceptTogetherAction(sourceId: string, withSourceId: string, backTo: string): Promise<void> {
  const ctx = await requireUnlocked();
  const to = safeBack(backTo);
  try {
    acceptSuggestion(ctx.database.db, sourceId, withSourceId);
  } catch (err) {
    redirect(withParam(to, "error", friendlyError(err)));
  }
  redirect(withParam(to, "together", "2"));
}

/** Accepts every suggestion listed on the page (pairs sent as "sourceId|withSourceId"). */
export async function acceptAllTogetherAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(form);
  let done = 0;
  try {
    for (const pair of strings(form, "pair").slice(0, 500)) {
      const [a, b] = pair.split("|");
      if (!a || !b) continue;
      acceptSuggestion(ctx.database.db, a, b);
      done += 1;
    }
  } catch (err) {
    redirect(withParam(to, "error", friendlyError(err)));
  }
  redirect(withParam(to, "togetherDone", `accepted:${done}`));
}

/** Turns one suggestion down so the bank stops offering it. */
export async function dismissTogetherAction(sourceId: string, backTo: string): Promise<void> {
  const ctx = await requireUnlocked();
  const to = safeBack(backTo);
  try {
    dismissSuggestion(ctx.database.db, sourceId);
  } catch (err) {
    redirect(withParam(to, "error", friendlyError(err)));
  }
  redirect(withParam(to, "togetherDone", "dismissed"));
}
