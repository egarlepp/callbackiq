"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { acknowledgeCalendarChange, assignEvent, unlinkCalendarEvent } from "@/lib/services/calendar-sync";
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

export async function assignEventAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const job = str(form, "roleId");
  let roleId: string;
  try {
    ({ roleId } = assignEvent(ctx, {
      uid: str(form, "uid"),
      roleId: job && job !== "new" ? job : null,
      company: job === "new" ? str(form, "company") || null : null,
      role: job === "new" ? str(form, "role") || null : null,
      roundName: str(form, "roundName"),
      interviewers: splitNames(str(form, "interviewers")),
    }));
  } catch (err) {
    redirect(withError("/jobs/calendar", friendlyError(err)));
  }
  revalidatePath("/", "layout");
  redirect(`${jobPath(roleId)}?fromCalendar=1#interviews`);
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
