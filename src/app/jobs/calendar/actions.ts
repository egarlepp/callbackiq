"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { acknowledgeCalendarChange, assignEvent, setInviteHidden, undoAssign, unlinkCalendarEvent } from "@/lib/services/calendar-sync";
import { splitNames } from "@/lib/services/jobs";

/*
 * Actions for calendar invites. Assigning uses the event as last read from
 * the feed; the form only says which job, the round's name and who is
 * interviewing.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, message: string) => `${path}?error=${encodeURIComponent(message)}`;
const jobPath = (roleId: string) => `/jobs/${encodeURIComponent(roleId)}`;

/**
 * The invites page with the view the user was on (List or Calendar, the week
 * shown...), from the form's "view" field. Only this page's own settings are
 * kept, never a selected invite: the next one is picked after an add.
 */
const VIEW_KEYS = ["view", "span", "at", "tab", "day", "all"] as const;
function invitesPath(form: FormData, extra: Record<string, string> = {}): string {
  const from = new URLSearchParams(str(form, "view").replace(/^\?/, ""));
  const out = new URLSearchParams();
  for (const k of VIEW_KEYS) {
    const v = from.get(k);
    if (v && /^[\w-]{1,20}$/.test(v)) out.set(k, v);
  }
  for (const [k, v] of Object.entries(extra)) out.set(k, v);
  const q = out.toString();
  return q ? `/jobs/calendar?${q}` : "/jobs/calendar";
}

/** Adds an invite to a job, from the one-click Add or the full form, and stays on the invites page with an Undo. */
export async function assignEventAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const job = str(form, "roleId");
  const step = str(form, "stepId");
  let roundId: string;
  try {
    ({ roundId } = assignEvent(ctx, {
      uid: str(form, "uid"),
      roleId: job && job !== "new" ? job : null,
      company: job === "new" ? str(form, "company") || null : null,
      role: job === "new" ? str(form, "role") || null : null,
      roundName: str(form, "roundName") || "Interview",
      interviewers: splitNames(str(form, "interviewers")),
      stepId: job && job !== "new" && step && step !== "other" ? step : null,
    }));
  } catch (err) {
    redirect(invitesPath(form, { uid: str(form, "uid"), error: friendlyError(err) }));
  }
  revalidatePath("/", "layout");
  redirect(invitesPath(form, { added: roundId }));
}

/** Takes back an invite just added: its interview is deleted and the invite is selected again. */
export async function undoAssignAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let uid: string;
  try {
    uid = undoAssign(ctx.database.db, str(form, "roundId"));
  } catch (err) {
    redirect(invitesPath(form, { error: friendlyError(err) }));
  }
  revalidatePath("/", "layout");
  redirect(invitesPath(form, { uid }));
}

/** "Not an interview": hides an invite from the list, Home and the pickers. "Show again" undoes it. */
export async function hideInviteAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const hide = str(form, "hide") !== "0";
  try {
    await setInviteHidden(ctx, str(form, "uid"), hide);
  } catch (err) {
    redirect(invitesPath(form, { error: friendlyError(err) }));
  }
  revalidatePath("/", "layout");
  redirect(invitesPath(form, hide ? { hidden: "1" } : { uid: str(form, "uid") }));
}

/** Where to go back to after acting on a flagged interview: its job page or the invites page. */
const backTo = (roleId: string | null) => (roleId ? `${jobPath(roleId)}#interviews` : "/jobs/calendar");

export async function acknowledgeChangeAction(roleId: string | null, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    acknowledgeCalendarChange(ctx.database.db, roundId);
  } catch (err) {
    redirect(withError(roleId ? jobPath(roleId) : "/jobs/calendar", friendlyError(err)));
  }
  revalidatePath("/", "layout");
  redirect(backTo(roleId));
}

export async function unlinkEventAction(roleId: string | null, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    unlinkCalendarEvent(ctx.database.db, roundId);
  } catch (err) {
    redirect(withError(roleId ? jobPath(roleId) : "/jobs/calendar", friendlyError(err)));
  }
  revalidatePath("/", "layout");
  redirect(backTo(roleId));
}
