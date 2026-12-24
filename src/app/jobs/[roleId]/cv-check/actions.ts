"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { outcomeMessage } from "@/lib/app/phase3-errors";
import { jobLabel } from "@/lib/app/run-labels";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { cvCheckHref, jobHref } from "@/lib/links";
import { cvCheckRunKey, runCvCheck } from "@/lib/services/cv-check";
import { logJobActivity } from "@/lib/services/job-activity";
import { updateJobStatus } from "@/lib/services/jobs";
import { setJobCv } from "@/lib/services/profile-imports";

const withNote = (href: string, key: "ok" | "error", message: string) => `${href}${href.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(message)}`;

/** Sends the picked CV, the posting and the verified facts to the AI service, in the background. */
export async function runCvCheckAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const picked = form.get("cvDocId");
  const cvDocId = typeof picked === "string" ? picked : "";
  if (!cvDocId) redirect(withNote(cvCheckHref(roleId), "error", "Pick the CV to check."));
  const href = cvCheckHref(roleId, cvDocId);
  const client = await claudeClient({ roleId });
  if (!client) redirect(withNote(href, "error", outcomeMessage("NO_API_KEY")));
  startBackgroundRun(ctx, { feature: "cv-check", key: cvCheckRunKey(roleId), label: `CV check: ${jobLabel(ctx.database.db, roleId)}`, href }, async () => {
    const count = await runCvCheck(ctx.database.db, client, roleId, cvDocId);
    return { message: `Your CV is checked against ${count} ${count === 1 ? "requirement" : "requirements"}.` };
  });
  redirect(href);
}

/** Picks the CV being looked at as the one for this job. */
export async function pickCvForJobAction(roleId: string, cvDocId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const href = cvCheckHref(roleId, cvDocId);
  try {
    setJobCv(ctx.database.db, roleId, cvDocId);
    logJobActivity(ctx.database.db, roleId, "Picked the CV for this job");
  } catch (err) {
    redirect(withNote(href, "error", friendlyError(err)));
  }
  redirect(withNote(href, "ok", "This CV is picked for the job."));
}

/** Moves a saved job on to Applied, dated today. */
export async function markAppliedAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateJobStatus(ctx.database.db, roleId, { stage: "applied", outcome: null });
  } catch (err) {
    redirect(withNote(jobHref(roleId), "error", friendlyError(err)));
  }
  redirect(withNote(jobHref(roleId), "ok", "Marked as applied today. Good luck!"));
}
