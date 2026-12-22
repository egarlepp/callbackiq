"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { jobLabel } from "@/lib/app/run-labels";
import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import type { AppDatabase } from "@/lib/db/client";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { localIsoDate } from "@/lib/jobs/calendar";
import { roundKind } from "@/lib/jobs/round-catalog";
import { bookStepFromInvite, refreshFeeds } from "@/lib/services/calendar-sync";
import { logJobActivity, logRoundActivity } from "@/lib/services/job-activity";
import {
  addStep,
  addStepsByName,
  applyProposal,
  bookStep,
  deleteStep,
  discardProposal,
  getProposal,
  linkStepToInterview,
  markStepDone,
  moveStep,
  pauseStep,
  readProcessWithClaude,
  resolveStepWho,
  restoreStep,
  skipStep,
  updateStep,
  type ProposalPick,
  type StepPlacement,
} from "@/lib/services/hiring-process";

/*
 * Server actions for a job's hiring process (the Rounds section of the job
 * page). Every action returns to the job page at the round it touched.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const jobPath = (roleId: string) => `/jobs/${encodeURIComponent(roleId)}`;
const back = (roleId: string, stepId: string | null, note?: string) =>
  `${jobPath(roleId)}${note ? `?ok=${encodeURIComponent(note)}` : ""}#${stepId ? `step-${stepId}` : "rounds"}`;
const failed = (roleId: string, err: unknown) => `${jobPath(roleId)}?error=${encodeURIComponent(friendlyError(err))}#rounds`;

const all = (form: FormData, key: string): string[] => form.getAll(key).flatMap((v) => (typeof v === "string" && v.trim() ? [v] : []));

/**
 * A round's details from its form. "Who" comes from the people picker: names
 * picked, plus any to add to the company as new people first.
 */
function stepFrom(db: AppDatabase, roleId: string, form: FormData) {
  return {
    kind: str(form, "kind") || null,
    name: str(form, "name") || null,
    who: form.has("whoPicker") ? resolveStepWho(db, roleId, all(form, "whoName"), all(form, "whoNew")) : str(form, "who") || null,
    format: all(form, "format"),
    minutes: str(form, "minutes") || null,
    notes: str(form, "notes") || null,
    isFinal: form.get("isFinal") === "on",
  };
}

function placementFrom(value: string): StepPlacement {
  return value === "start" ? "start" : value && value !== "end" ? { after: value } : "end";
}

function interviewersFrom(form: FormData): { name: string; role: string | null }[] {
  const names = form.getAll("interviewerName").map((v) => (typeof v === "string" ? v.trim() : ""));
  const roles = form.getAll("interviewerRole").map((v) => (typeof v === "string" ? v.trim() : ""));
  return names.map((name, i) => ({ name, role: roles[i] || null })).filter((p) => p.name);
}

function bookingFrom(form: FormData) {
  return { date: str(form, "date"), time: str(form, "time") || null, durationMinutes: str(form, "durationMinutes") || null, interviewers: interviewersFrom(form), notes: str(form, "bookingNotes") || null };
}

export async function addStepAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let stepId: string;
  try {
    stepId = addStep(db, roleId, stepFrom(db, roleId, form), placementFrom(str(form, "placement")));
    if (str(form, "date")) {
      const roundId = bookStep(db, stepId, bookingFrom(form));
      logRoundActivity(db, roundId, "Added an interview");
    } else {
      logJobActivity(db, roleId, `Added a round: ${str(form, "name") || "new round"}`);
    }
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round added."));
}

export interface QuickAddState {
  /** Names of the rounds just added, for the confirmation line. */
  added?: string[];
  error?: string;
  /** Changes on every answer, so the form can clear itself after a save. */
  at?: number;
}

/**
 * Quick add: one round by name or catalog pick (`pick`), or several typed one
 * per line (`names`). Stays on the page without a redirect, so the box keeps
 * focus for the next round, and refreshes every page so the strip shows it.
 */
export async function quickAddStepsAction(roleId: string, _prev: QuickAddState, form: FormData): Promise<QuickAddState> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const pick = roundKind(str(form, "pick"));
  const names = pick ? [pick.label] : str(form, "names").split(/\r?\n/);
  try {
    const added = addStepsByName(db, roleId, names, placementFrom(str(form, "placement")), pick?.key ?? (str(form, "kind") || null)).map((s) => s.name);
    logJobActivity(db, roleId, added.length === 1 ? `Added a round: ${added[0]}` : `Added ${added.length} rounds: ${added.join(", ")}`);
    revalidatePath("/", "layout");
    return { added, at: Date.now() };
  } catch (err) {
    return { error: friendlyError(err), at: Date.now() };
  }
}

export async function updateStepAction(roleId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateStep(ctx.database.db, stepId, stepFrom(ctx.database.db, roleId, form));
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round saved."));
}

export async function moveStepAction(roleId: string, stepId: string, by: -1 | 1): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    moveStep(ctx.database.db, stepId, by === -1 ? -1 : 1);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId));
}

export async function doneStepAction(roleId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    markStepDone(ctx.database.db, stepId);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round marked as done."));
}

export async function pauseStepAction(roleId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    pauseStep(ctx.database.db, stepId);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round paused. Resume it when the process moves again."));
}

export async function resumeStepAction(roleId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    restoreStep(ctx.database.db, stepId);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round resumed."));
}

export async function skipStepAction(roleId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    skipStep(ctx.database.db, stepId, str(form, "reason") || null);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round marked as skipped. It stays in the process but does not count."));
}

export async function restoreStepAction(roleId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    restoreStep(ctx.database.db, stepId);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Round put back."));
}

export async function deleteStepAction(roleId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deleteStep(ctx.database.db, stepId, form.get("alsoInterview") === "on");
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, null, "Round removed."));
}

export async function bookStepAction(roleId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const roundId = bookStep(ctx.database.db, stepId, bookingFrom(form));
    logRoundActivity(ctx.database.db, roundId, "Added an interview");
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Booked. It is on your Interviews and calendar, with its own interview page."));
}

/** Books a round from a calendar invite picked in Book it; the date and time come from the invite. */
export async function bookStepFromInviteAction(roleId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    bookStepFromInvite(ctx, stepId, { uid: str(form, "uid"), interviewers: interviewersFrom(form), notes: str(form, "bookingNotes") || null });
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Booked from your calendar. If the invite moves or is cancelled, this interview follows it and is flagged."));
}

/** Reads the calendars again, then returns to the round with its calendar picker open. */
export async function refreshInvitesAction(roleId: string, stepId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const result = await refreshFeeds(ctx);
  const note = result.failed
    ? `error=${encodeURIComponent(`${result.failed} ${result.failed === 1 ? "calendar" : "calendars"} could not be read. See Settings, Calendars.`)}`
    : `ok=${encodeURIComponent("Calendars read.")}`;
  redirect(`${jobPath(roleId)}?step=${encodeURIComponent(stepId)}&pick=1&${note}#step-${stepId}`);
}

export async function linkStepAction(roleId: string, stepId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    linkStepToInterview(ctx.database.db, stepId, str(form, "roundId"));
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, stepId, "Linked to the interview."));
}

export async function readProcessAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client) redirect(`${jobPath(roleId)}?error=${encodeURIComponent("Add your Claude API key in Settings first.")}#rounds`);
  const db = ctx.database.db;
  const pasted = str(form, "pasted") || null;
  const today = localIsoDate(new Date());
  const href = back(roleId, null);
  startBackgroundRun(ctx, { feature: "hiring-process", key: `hiring-process:${roleId}`, label: `Hiring process read: ${jobLabel(db, roleId)}`, href }, async () => {
    const found = await readProcessWithClaude(db, client, roleId, pasted, today);
    const note = found
      ? `Claude found ${found} new ${found === 1 ? "round" : "rounds"}. Check them below, then add the ones you want.`
      : "Claude found no new rounds. Check what it matched below.";
    return { message: note, href: back(roleId, null, note) };
  });
  redirect(href);
}

export async function applyProposalAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let added: number;
  try {
    const proposal = getProposal(db, roleId);
    const picks: ProposalPick[] = (proposal?.steps ?? []).flatMap((_, index) =>
      form.get(`pick-${index}`) === "on"
        ? [{ index, kind: form.has(`kind-${index}`) ? str(form, `kind-${index}`) || null : undefined, name: form.has(`name-${index}`) ? str(form, `name-${index}`) : undefined, who: form.has(`who-${index}`) ? str(form, `who-${index}`) || null : undefined }]
        : [],
    );
    added = applyProposal(db, roleId, picks);
    if (added) logJobActivity(db, roleId, `Added ${added} ${added === 1 ? "round" : "rounds"} from Claude's read of the process`);
  } catch (err) {
    redirect(failed(roleId, err));
  }
  redirect(back(roleId, null, added ? `${added} ${added === 1 ? "round" : "rounds"} added.` : "Saved."));
}

export async function discardProposalAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  discardProposal(ctx.database.db, roleId);
  redirect(back(roleId, null));
}
