"use server";

import { revalidatePath } from "next/cache";
import { requireUnlocked } from "@/lib/app/server";
import { pauseStep, restoreStep } from "@/lib/services/hiring-process";
import { logJobActivity } from "@/lib/services/job-activity";
import { setJobPaused } from "@/lib/services/jobs";

/**
 * Pauses or resumes a round, or the whole job when stepId is null. It stays on
 * the page it was clicked on: the toggle sits in tables on several pages.
 */
export async function toggleHoldAction(roleId: string, stepId: string | null, pause: boolean): Promise<void> {
  const { db } = (await requireUnlocked()).database;
  if (stepId) {
    if (pause) pauseStep(db, stepId);
    else restoreStep(db, stepId);
  } else {
    setJobPaused(db, roleId, pause);
    logJobActivity(db, roleId, pause ? "Paused the job" : "Resumed the job");
  }
  revalidatePath("/", "layout");
}
