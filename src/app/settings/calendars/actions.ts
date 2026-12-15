"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { addFeed, refreshFeeds, removeFeed } from "@/lib/services/calendar-sync";

/*
 * Settings > Calendars. The pasted link is passed straight to the sealed
 * store; it is never logged, echoed back to the page or put in a message.
 */

export interface CalendarFormState {
  error?: string;
  ok?: string;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/** Only these pages may be returned to after a refresh. */
const RETURN_PATHS = ["/settings/calendars", "/jobs/calendar"] as const;
type ReturnPath = (typeof RETURN_PATHS)[number];

export async function addFeedAction(_prev: CalendarFormState, form: FormData): Promise<CalendarFormState> {
  const ctx = await requireUnlocked();
  try {
    const { events, likely } = await addFeed(ctx, { name: str(form, "name"), url: str(form, "url") });
    revalidatePath("/", "layout");
    const found = `${events} upcoming ${events === 1 ? "event" : "events"}`;
    return { ok: `Connected. Found ${found}, ${likely} that ${likely === 1 ? "looks" : "look"} like an interview.` };
  } catch (err) {
    return { error: `Not connected. ${friendlyError(err)}` };
  }
}

export async function removeFeedAction(feedId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let message: string | null = null;
  try {
    await removeFeed(ctx, feedId);
  } catch (err) {
    message = friendlyError(err);
  }
  revalidatePath("/", "layout");
  redirect(message ? `/settings/calendars?error=${encodeURIComponent(message)}` : "/settings/calendars?removed=1");
}

export async function refreshFeedsAction(returnTo: ReturnPath): Promise<void> {
  const ctx = await requireUnlocked();
  const path: ReturnPath = RETURN_PATHS.includes(returnTo) ? returnTo : "/settings/calendars";
  const result = await refreshFeeds(ctx);
  revalidatePath("/", "layout");
  redirect(`${path}?refreshed=${result.feeds - result.failed}&failed=${result.failed}&changed=${result.changed}`);
}
