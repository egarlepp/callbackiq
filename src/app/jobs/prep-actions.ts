"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { jobLabel, roundLabel } from "@/lib/app/run-labels";
import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import {
  addPrepStep,
  deletePrepStep,
  roundPrep,
  saveDebrief,
  setPrepDone,
  BRIEF_USES,
  setBriefSectionUse,
  updateBriefSettings,
  type BriefUse,
} from "@/lib/services/job-prep";
import { logJobActivity, logRoundActivity } from "@/lib/services/job-activity";
import { editPrepStep, movePrepStep, resetKindSteps, resetPrepSteps, savePrepStepsForKind, setPrepStepHidden } from "@/lib/services/prep-steps";
import { writeDebriefSynopsis } from "@/lib/services/round-prep";
import { dueDigests, saveDigestEdit, writeBriefDigests } from "@/lib/services/brief-digests";
import { BRIEF_MODES, BRIEF_WEIGHTS, DIGEST_SECTIONS, OPTIONAL_BRIEF_SECTIONS } from "@/lib/jobs/brief";

/*
 * Server actions for a job's prep countdown, debriefs, thank-you drafts and
 * the job brief Claude sees. Thank-you notes: src/app/thank-you-notes/actions.ts. Debrief notes are the user's own words and are
 * never logged or echoed in errors.
 */

const strs = (form: FormData, key: string): string[] => form.getAll(key).filter((v): v is string => typeof v === "string");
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

/** Back to the round's prep steps; `edit` keeps the list in edit mode. */
const prepPath = (roleId: string, roundId: string, opts: { edit?: boolean; ok?: string; error?: string } = {}) =>
  `${jobPath(roleId)}?tab=prep&prep=${encodeURIComponent(roundId)}${opts.edit ? "&prepEdit=1" : ""}${opts.ok ? `&ok=${encodeURIComponent(opts.ok)}` : ""}${opts.error ? `&error=${encodeURIComponent(opts.error)}` : ""}#prep-${encodeURIComponent(roundId)}`;

export async function togglePrepAction(roleId: string, roundId: string, stepId: string, done: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const step = roundPrep(ctx.database.db, roundId).find((s) => s.id === stepId);
    setPrepDone(ctx.database.db, roundId, stepId, done);
    if (step) logRoundActivity(ctx.database.db, roundId, `${done ? "Prep done" : "Prep reopened"}: ${step.title}`);
  } catch (err) {
    redirect(prepPath(roleId, roundId, { error: friendlyError(err) }));
  }
  redirect(prepPath(roleId, roundId));
}

export async function addPrepStepAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const edit = str(form, "edit") === "1";
  try {
    addPrepStep(ctx.database.db, roundId, { title: str(form, "title"), offsetDays: Number(str(form, "offsetDays") || "0") });
    logRoundActivity(ctx.database.db, roundId, `Added a prep step: ${str(form, "title")}`);
  } catch (err) {
    redirect(prepPath(roleId, roundId, { edit, error: friendlyError(err) }));
  }
  redirect(prepPath(roleId, roundId, { edit }));
}

export async function deletePrepStepAction(roleId: string, roundId: string, stepId: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  deletePrepStep(ctx.database.db, roundId, stepId);
  logRoundActivity(ctx.database.db, roundId, "Removed a prep step");
  redirect(prepPath(roleId, roundId, { edit: form ? str(form, "edit") === "1" : false }));
}

/** Rewords a prep step or moves its day, on this round. */
export async function editPrepStepAction(roleId: string, roundId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    editPrepStep(ctx.database.db, roundId, stepId, { title: str(form, "title"), offsetDays: Number(str(form, "offsetDays") || "0") });
    logRoundActivity(ctx.database.db, roundId, "Changed a prep step");
  } catch (err) {
    redirect(prepPath(roleId, roundId, { edit: true, error: friendlyError(err) }));
  }
  redirect(prepPath(roleId, roundId, { edit: true }));
}

/** Takes a prep step off this round's list, or brings it back. */
export async function hidePrepStepAction(roleId: string, roundId: string, stepId: string, hidden: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setPrepStepHidden(ctx.database.db, roundId, stepId, hidden);
    logRoundActivity(ctx.database.db, roundId, hidden ? "Took a prep step off" : "Brought a prep step back");
  } catch (err) {
    redirect(prepPath(roleId, roundId, { edit: true, error: friendlyError(err) }));
  }
  redirect(prepPath(roleId, roundId, { edit: true }));
}

export async function movePrepStepAction(roleId: string, roundId: string, stepId: string, direction: "up" | "down"): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    movePrepStep(ctx.database.db, roundId, stepId, direction === "up" ? "up" : "down");
  } catch (err) {
    redirect(prepPath(roleId, roundId, { edit: true, error: friendlyError(err) }));
  }
  redirect(prepPath(roleId, roundId, { edit: true }));
}

/** Puts this round's prep steps back to the typical ones for its kind. Ticks and added steps stay. */
export async function resetPrepStepsAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    resetPrepSteps(ctx.database.db, roundId);
    logRoundActivity(ctx.database.db, roundId, "Reset the prep steps to the typical ones");
  } catch (err) {
    redirect(prepPath(roleId, roundId, { edit: true, error: friendlyError(err) }));
  }
  redirect(prepPath(roleId, roundId, { edit: true, ok: "This round is back on the typical steps. Your ticks and the steps you added are kept." }));
}

/** Saves this round's prep steps as the steps for every round of its kind. */
export async function savePrepStepsForKindAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let kind: string;
  try {
    kind = savePrepStepsForKind(ctx.database.db, roundId);
    logRoundActivity(ctx.database.db, roundId, `Saved the prep steps for every ${kind} round`);
  } catch (err) {
    redirect(prepPath(roleId, roundId, { edit: true, error: friendlyError(err) }));
  }
  revalidatePath("/roles/rounds");
  redirect(prepPath(roleId, roundId, { edit: true, ok: `Every ${kind} round now starts from these days, this order and the steps you added or took off.` }));
}

/** Forgets the prep steps saved for a kind of round (Roles, Rounds). */
export async function resetKindStepsAction(kindKey: string): Promise<void> {
  const ctx = await requireUnlocked();
  resetKindSteps(ctx.database.db, kindKey);
  redirect(`/roles/rounds?open=${encodeURIComponent(kindKey)}&ok=${encodeURIComponent("Rounds of this kind are back on the typical prep steps.")}#kind-${encodeURIComponent(kindKey)}`);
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
  // The debrief's digest for What Claude sees is rewritten in the background.
  await startDigestRun(ctx, roleId);
  redirect(sourceId ? `/sources/${sourceId}` : afterPath(roleId, roundId, "saved=1", form));
}

export async function saveBriefAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const pick = <T extends string>(key: string, allowed: readonly T[]): T | undefined => {
    const v = form.get(key);
    return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
  };
  try {
    updateBriefSettings(ctx.database.db, roleId, {
      notes: str(form, "notes"),
      weights: Object.fromEntries(OPTIONAL_BRIEF_SECTIONS.flatMap((k) => (pick(`weight-${k}`, BRIEF_WEIGHTS) ? [[k, pick(`weight-${k}`, BRIEF_WEIGHTS)]] : []))),
      modes: Object.fromEntries(DIGEST_SECTIONS.flatMap((k) => (pick(`mode-${k}`, BRIEF_MODES) ? [[k, pick(`mode-${k}`, BRIEF_MODES)]] : []))),
      // The company brief's sections: every one the form listed, less the ones still ticked.
      ...(form.has("research-key") ? { researchOff: strs(form, "research-key").filter((k) => !strs(form, "research-on").includes(k)) } : {}),
    });
    logJobActivity(ctx.database.db, roleId, "Edited what the AI sees");
  } catch (err) {
    redirect(withError(roleId, friendlyError(err)));
  }
  // Sections just switched to digest get theirs written in the background.
  await startDigestRun(ctx, roleId);
  redirect(`${jobPath(roleId)}?saved=1#brief`);
}

/**
 * Turns one company brief section on or off for this job, from a switch on the
 * This company tab: in what Claude sees ("claude") or as material for its
 * cheat sheets ("sheet"). Saves at once and stays on the page.
 */
export async function setBriefSectionUseAction(roleId: string, use: BriefUse, key: string, on: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  if (!(BRIEF_USES as readonly string[]).includes(use) || typeof key !== "string" || key.length > 80) return;
  setBriefSectionUse(ctx.database.db, roleId, use, key, on === true);
  revalidatePath("/", "layout");
}

/** Starts writing the job's missing or out-of-date digests in the background, when there are any and Claude is set up. */
async function startDigestRun(ctx: Awaited<ReturnType<typeof requireUnlocked>>, roleId: string): Promise<"started" | "nothing due" | "no claude"> {
  const db = ctx.database.db;
  let due: number;
  try {
    due = dueDigests(db, roleId).length;
  } catch {
    return "nothing due";
  }
  if (!due) return "nothing due";
  const client = await claudeClient({ roleId });
  if (!client) return "no claude";
  startBackgroundRun(ctx, { feature: "brief-digest", key: `brief-digest:${roleId}`, label: `Digests for What the AI sees: ${jobLabel(db, roleId)}`, href: `${jobPath(roleId)}#brief` }, async () => {
    const n = await writeBriefDigests(db, client, roleId);
    if (n) logJobActivity(db, roleId, `Wrote ${n} ${n === 1 ? "digest" : "digests"} for What the AI sees`);
    return { message: n ? `${n} ${n === 1 ? "digest" : "digests"} written.` : "Nothing new to digest.", href: `${jobPath(roleId)}#brief` };
  });
  return "started";
}

/** Writes the missing and out-of-date digests now (the Write digests button). */
export async function writeDigestsAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  if ((await startDigestRun(ctx, roleId)) === "no claude") redirect(withError(roleId, "Connect an AI service in Settings to write digests.", "#brief"));
  redirect(`${jobPath(roleId)}#brief`);
}

/** Saves the user's own wording of one digest. */
export async function editDigestAction(roleId: string, key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveDigestEdit(ctx.database.db, roleId, key, str(form, "digest"));
    logJobActivity(ctx.database.db, roleId, "Edited a digest in What the AI sees");
  } catch (err) {
    redirect(withError(roleId, friendlyError(err), "#brief"));
  }
  redirect(`${jobPath(roleId)}?saved=1#brief`);
}

/** Has Claude read the round's transcript and fill in the debrief (topics, what went well, what to do better, next steps) as a draft. */
export async function debriefSynopsisAction(roleId: string, roundId: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client) redirect(errorPath(roleId, "Connect an AI service in Settings to fill in the debrief.", form));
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
