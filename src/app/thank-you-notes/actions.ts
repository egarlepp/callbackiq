"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { roundLabel } from "@/lib/app/run-labels";
import { eq } from "drizzle-orm";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { interviewRounds } from "@/lib/db/schema";
import { localIsoDate } from "@/lib/jobs/calendar";
import { logRoundActivity } from "@/lib/services/job-activity";
import {
  deleteThankYou,
  saveThankYouEdits,
  setThankYouSent,
  startThankYouNotes,
  writeThankYou,
} from "@/lib/services/thank-you-notes";
import { withParam } from "@/lib/app/back-path";

/*
 * Server actions for thank-you notes, shared by the job page, the Thank-you
 * notes page and any page that shows an interview's notes. Each takes the
 * path to return to (`back`), which is checked to be a path in this app.
 * Note text is the user's own and is never logged or echoed in errors.
 */

const edits = (form: FormData) => {
  const subjects = form.getAll("subject").map(String);
  const bodies = form.getAll("body").map(String);
  return subjects.map((subject, i) => ({ subject, body: bodies[i] ?? "" }));
};

/** Saves any edits in the submitted form first, so a button inside the edit form never loses typing. */
function saveFormEdits(
  db: Parameters<typeof saveThankYouEdits>[0],
  roundId: string,
  form: FormData | undefined,
): void {
  if (form && form.getAll("subject").length)
    saveThankYouEdits(db, roundId, edits(form));
}

export async function draftThankYouAction(roundId: string, back: string): Promise<void> {
  const ctx = await requireUnlocked();
  const db = ctx.database.db;
  const roleId = db.select({ roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()?.roleId ?? null;
  const client = await claudeClient({ roleId });
  if (!client) redirect(withParam(back, "error", "Connect an AI service in Settings to draft thank-you notes."));
  startBackgroundRun(ctx, { feature: "thank-you", key: `thank-you:${roundId}`, label: `Thank-you notes: ${roundLabel(db, roundId)}`, href: back }, async () => {
    const n = await writeThankYou(db, client, roundId);
    logRoundActivity(db, roundId, `Drafted ${n} thank-you ${n === 1 ? "note" : "notes"}`);
    const message = "Thank-you notes drafted. Check them, then copy each into your own mail.";
    return { message, href: withParam(back, "ok", message) };
  });
  redirect(back);
}

export async function startThankYouAction(
  roundId: string,
  back: string,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    startThankYouNotes(ctx.database.db, roundId);
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(back);
}

export async function saveThankYouAction(
  roundId: string,
  back: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveThankYouEdits(ctx.database.db, roundId, edits(form));
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(withParam(back, "ok", "Thank-you notes saved."));
}

/** Marks one note sent (or back to a draft). Used as a button's formAction inside the edit form, or as its own form. */
export async function markThankYouSentAction(
  roundId: string,
  index: number,
  sent: boolean,
  back: string,
  form?: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveFormEdits(ctx.database.db, roundId, form);
    const to = setThankYouSent(
      ctx.database.db,
      roundId,
      index,
      sent,
      localIsoDate(new Date()),
    );
    logRoundActivity(
      ctx.database.db,
      roundId,
      sent
        ? `Sent the thank-you note to ${to}`
        : `Thank-you note to ${to} back to a draft`,
    );
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(back);
}

export async function deleteThankYouAction(
  roundId: string,
  index: number,
  back: string,
  form?: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveFormEdits(ctx.database.db, roundId, form);
    deleteThankYou(ctx.database.db, roundId, index);
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(back);
}
