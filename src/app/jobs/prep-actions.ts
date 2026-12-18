"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { roundLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import {
  addPrepStep,
  deletePrepStep,
  roundPrep,
  saveDebrief,
  setPrepDone,
  updateBriefSettings,
} from "@/lib/services/job-prep";
import { logJobActivity, logRoundActivity } from "@/lib/services/job-activity";
import { writeDebriefSynopsis } from "@/lib/services/round-prep";

/*
 * Server actions for a job's prep countdown, debriefs, thank-you drafts and
 * the job brief Claude sees. Thank-you notes: src/app/thank-you-notes/actions.ts. Debrief notes are the user's own words and are
 * never logged or echoed in errors.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const jobPath = (roleId: string) => `/jobs/${encodeURIComponent(roleId)}`;
const withError = (roleId: string, message: string, anchor = "") => `${jobPath(roleId)}?error=${encodeURIComponent(message)}${anchor}`;
/** The interview page a form came from, if it sent one for this job; only that exact path shape is trusted. */
const returnTo = (roleId: string, form?: FormData): string | null => {
  const v = form?.get("returnTo");
  if (typeof v !== "string") return null;
  const m = /^\/jobs\/([^/?#]+)\/interview\/[^/?#]+$/.exec(v);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1] as string) === roleId ? v : null;
  } catch {
    return null;
  }
};
/** After a debrief or thank-you step: the interview page's After tab, or the job page. */
const afterPath = (roleId: string, roundId: string, query: string, form?: FormData): string => {
  const page = returnTo(roleId, form);
  return page ? `${page}?tab=after&${query}#debrief` : `${jobPath(roleId)}?${query}&open=debrief-${roundId}#debrief-${roundId}`;
};
const errorPath = (roleId: string, message: string, form?: FormData): string => {
  const page = returnTo(roleId, form);
  return page ? `${page}?tab=after&error=${encodeURIComponent(message)}#debrief` : withError(roleId, message);
};

export async function togglePrepAction(roleId: string, roundId: string, stepId: string, done: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setPrepDone(ctx.database.db, roundId, stepId, done);
    const step = roundPrep(ctx.database.db, roundId).find((s) => s.id === stepId);
    if (step) logRoundActivity(ctx.database.db, roundId, `${done ? "Prep done" : "Prep reopened"}: ${step.title}`);
  } catch (err) {
    redirect(withError(roleId, friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?tab=prep&prep=${encodeURIComponent(roundId)}#prep-${encodeURIComponent(roundId)}`);
}

export async function addPrepStepAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    addPrepStep(ctx.database.db, roundId, { title: str(form, "title"), offsetDays: Number(str(form, "offsetDays") || "0") });
    logRoundActivity(ctx.database.db, roundId, `Added a prep step: ${str(form, "title")}`);
  } catch (err) {
    redirect(withError(roleId, friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?tab=prep&prep=${encodeURIComponent(roundId)}#prep-${encodeURIComponent(roundId)}`);
}

export async function deletePrepStepAction(roleId: string, roundId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  deletePrepStep(ctx.database.db, roundId, stepId);
  logRoundActivity(ctx.database.db, roundId, "Removed a prep step");
  redirect(`${jobPath(roleId)}?tab=prep&prep=${encodeURIComponent(roundId)}#prep-${encodeURIComponent(roundId)}`);
}

export async function saveDebriefAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const rating = Number(str(form, "rating"));
  let sourceId: string | null = null;
  try {
    ({ sourceId } = await saveDebrief(
      ctx,
      roundId,
      {
        rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
        topics: str(form, "topics"),
        wentWell: str(form, "wentWell"),
        improve: str(form, "improve"),
        nextSteps: str(form, "nextSteps"),
      },
      { importAsNotes: form.get("importAsNotes") === "on" },
    ));
    logRoundActivity(ctx.database.db, roundId, "Wrote the debrief");
  } catch (err) {
    redirect(errorPath(roleId, friendlyError(err), form));
  }
  redirect(sourceId ? `/sources/${sourceId}` : afterPath(roleId, roundId, "saved=1", form));
}

export async function saveBriefAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const sections = ["jd", "research", "debriefs", "notes"];
  try {
    updateBriefSettings(ctx.database.db, roleId, {
      notes: str(form, "notes"),
      excluded: sections.filter((k) => form.get(`include-${k}`) !== "on"),
    });
    logJobActivity(ctx.database.db, roleId, "Edited what Claude sees");
  } catch (err) {
    redirect(withError(roleId, friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?saved=1#brief`);
}

/** Has Claude read the round's transcript and fill in the debrief (topics, what went well, what to do better, next steps) as a draft. */
export async function debriefSynopsisAction(roleId: string, roundId: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client) redirect(errorPath(roleId, "Add a Claude API key in Settings to fill in the debrief.", form));
  const db = ctx.database.db;
  const page = returnTo(roleId, form);
  const href = page ? `${page}?tab=after#debrief` : `${jobPath(roleId)}?open=debrief-${roundId}#debrief-${roundId}`;
  startBackgroundRun(ctx, { feature: "debrief-synopsis", key: `debrief-synopsis:${roundId}`, label: `Debrief fill-in: ${roundLabel(db, roundId)}`, href }, async () => {
    const lines = await writeDebriefSynopsis(db, client, roundId);
    logRoundActivity(db, roundId, `Filled in the debrief from the transcript (${lines} ${lines === 1 ? "topic" : "topics"})`);
    return { message: `${lines} ${lines === 1 ? "topic" : "topics"} filled in from the transcript.`, href: afterPath(roleId, roundId, "synopsis=1", form) };
  });
  redirect(href);
}
