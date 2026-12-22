"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { jobLabel, roundLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { shortenRunKey } from "@/lib/cheatsheet/shorten";
import { OTHER_SECTION, SECTIONS } from "@/lib/cheatsheet/model";
import {
  attachSheet,
  deleteAttachedSheet,
  editAttachedSheet,
  importSheet,
  keepOriginal,
  moveSheetToRound,
  discardOriginal,
  retieSheet,
  getSheetById,
  shortenSheet,
  undoAttachedSheet,
} from "@/lib/services/cheat-sheets";
import { logRoundActivity } from "@/lib/services/job-activity";

/*
 * Server actions for cheat sheets you attach: ones from earlier meetings or
 * built elsewhere, tied to a job or a company. Sheet text and files are never
 * logged or echoed in errors.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
function withParam(path: string, key: string, value: string): string {
  const [base = "", hash] = path.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}${hash ? `#${hash}` : ""}`;
}
const sheetPath = (id: string) => `/cheat-sheets/${encodeURIComponent(id)}`;

/** Only this app's own pages, so a form can't send the user elsewhere. */
function backPath(form: FormData): string {
  const back = str(form, "back");
  return /^\/(cheat-sheets|jobs\/[\w-]+)(\?[\w=&-]*)?(#[\w-]*)?$/.test(back) ? back : "/cheat-sheets";
}

/**
 * What a sheet is tied to. The job page's "Tie it to" list sends `tie` as
 * "job", "company", "step:<round id>" or "round:<interview id>"; the Cheat
 * sheets page sends a job plus `roundId`, an interview id or "step:<id>".
 */
function pickOf(form: FormData): { tie: "job" | "company"; roundId: string | null; stepId: string | null } {
  const tie = str(form, "tie");
  const sub = str(form, "roundId");
  const pick = tie.includes(":") ? tie : sub.includes(":") ? sub : sub ? `round:${sub}` : "";
  const [kind = "", id = ""] = pick.split(":", 2);
  return {
    tie: tie === "company" ? "company" : "job",
    roundId: kind === "round" && id ? id : null,
    stepId: kind === "step" && id ? id : null,
  };
}

async function fileOf(form: FormData, key: string): Promise<{ fileName: string; data: Buffer } | null> {
  const f = form.get(key);
  if (!(f instanceof File) || f.size === 0) return null;
  return { fileName: f.name, data: Buffer.from(await f.arrayBuffer()) };
}

/**
 * Attach from the job page or the Cheat sheets page. With an interview
 * picked, it becomes that interview's sheet (as an import there would);
 * otherwise it is tied to the job, or to the company alone.
 */
export async function attachSheetAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backPath(form);
  const text = str(form, "text");
  const file = text.trim() ? null : await fileOf(form, "file");
  const roleId = str(form, "roleId") || null;
  const sorter = str(form, "sort") === "1" ? await claudeClient({ roleId }) : null;
  const pick = pickOf(form);
  const roundId = pick.roundId;
  const details = {
    title: str(form, "title"),
    meetingDate: str(form, "meetingDate") || null,
    company: str(form, "company") || null,
  };
  let sorted = false;
  const run = async (): Promise<string> => {
    if (roundId && roleId) {
      const out = await importSheet(ctx.database.db, { roleId, roundId }, { text, file, title: details.title }, sorter);
      sorted = out.format === "sorted";
      if (out.original) await keepOriginal(ctx, out.id, out.original);
      logRoundActivity(ctx.database.db, roundId, "Attached a cheat sheet");
      const note = out.flagged ? ` ${out.flagged} ${out.flagged === 1 ? "line is" : "lines are"} marked for checking.` : "";
      return withParam(`/jobs/${encodeURIComponent(roleId)}/sheet/${encodeURIComponent(roundId)}`, "ok", `Sheet attached.${note}`);
    }
    const tieToCompany = pick.tie === "company";
    const out = await attachSheet(
      ctx,
      { ...details, roleId: tieToCompany ? null : roleId, hiringStepId: tieToCompany ? null : pick.stepId },
      { text, file },
      sorter,
    );
    sorted = out.format === "sorted";
    const note = out.flagged ? ` ${out.flagged} ${out.flagged === 1 ? "line is" : "lines are"} marked for checking.` : "";
    return withParam(sheetPath(out.id), "ok", `Sheet attached.${note}`);
  };
  // Without Claude sorting the attach is local and quick: no background run.
  if (!sorter) {
    let target: string;
    try {
      target = await run();
    } catch (err) {
      redirect(withParam(back, "error", friendlyError(err)));
    }
    redirect(target);
  }
  const label = details.title.trim() || (roleId ? jobLabel(ctx.database.db, roleId) : details.company?.trim() || "sheet");
  startBackgroundRun(
    ctx,
    { feature: "sheet-sort", key: `sheet-attach:${roundId ?? pick.stepId ?? roleId ?? details.company ?? "none"}`, label: `Cheat sheet import: ${label}`, href: back },
    async () => {
      const href = await run();
      return { message: sorted ? "The AI sorted the sheet into sections." : "The sheet is attached. It did not need sorting, or was too long to sort, so nothing was sent.", href };
    },
  );
  redirect(back);
}

export async function editAttachedAction(sheetId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const sections: Record<string, string> = {};
    for (const def of [...SECTIONS, OTHER_SECTION]) {
      const v = form.get(`s_${def.key}`);
      if (typeof v === "string") sections[def.key] = v;
    }
    editAttachedSheet(ctx.database.db, sheetId, { headline: str(form, "headline"), pills: str(form, "pills"), sections });
  } catch (err) {
    redirect(withParam(sheetPath(sheetId), "error", friendlyError(err)));
  }
  redirect(withParam(sheetPath(sheetId), "ok", "Your changes are saved."));
}

export async function retieSheetAction(sheetId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const roleId = str(form, "tie") === "company" ? null : str(form, "roleId") || null;
    const step = str(form, "hiringStepId");
    retieSheet(ctx.database.db, sheetId, {
      title: str(form, "title"),
      meetingDate: str(form, "meetingDate") || null,
      roleId,
      company: str(form, "company") || null,
      // A round only counts while its job is still the one picked.
      hiringStepId: roleId && step.startsWith(`${roleId}:`) ? step.slice(roleId.length + 1) : null,
    });
  } catch (err) {
    redirect(withParam(sheetPath(sheetId), "error", friendlyError(err)));
  }
  redirect(withParam(sheetPath(sheetId), "ok", "Saved."));
}

export async function moveToRoundAction(sheetId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let target = "";
  try {
    const moved = moveSheetToRound(ctx.database.db, sheetId, str(form, "roundId"));
    await discardOriginal(ctx, moved.discardFileId);
    logRoundActivity(ctx.database.db, moved.roundId, "Attached a cheat sheet");
    target = `/jobs/${encodeURIComponent(moved.roleId)}/sheet/${encodeURIComponent(moved.roundId)}`;
  } catch (err) {
    redirect(withParam(sheetPath(sheetId), "error", friendlyError(err)));
  }
  redirect(withParam(target, "ok", "The sheet is now this interview's sheet."));
}

/** Has the AI cut a long sheet to one page, for an attached sheet or an interview's own. */
export async function shortenSheetAction(sheetId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const sheet = getSheetById(db, sheetId);
  if (!sheet) redirect(withParam("/cheat-sheets", "error", "That cheat sheet no longer exists."));
  const { roleId, roundId } = sheet;
  const path = roleId && roundId ? `/jobs/${encodeURIComponent(roleId)}/sheet/${encodeURIComponent(roundId)}` : sheetPath(sheetId);
  const client = await claudeClient({ roleId });
  if (!client) redirect(withParam(path, "error", "Connect an AI service in Settings to shorten a sheet."));
  const label = roundId ? roundLabel(db, roundId) : sheet.title;
  startBackgroundRun(ctx, { feature: "sheet-shorten", key: shortenRunKey(sheetId), label: `Shorten to one page: ${label}`, href: path }, async () => {
    const out = await shortenSheet(ctx, sheetId, client);
    if (roundId) logRoundActivity(db, roundId, "Shortened the cheat sheet with AI");
    const left = out.dropped ? ` ${out.dropped} ${out.dropped === 1 ? "line was" : "lines were"} dropped for a figure your file does not have.` : "";
    const message = `Shortened from ${out.lines} lines to ${out.kept}. Your file is kept.${left}`;
    return { message, href: withParam(path, "ok", message) };
  });
  redirect(path);
}

export async function undoAttachedAction(sheetId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    undoAttachedSheet(ctx.database.db, sheetId);
  } catch (err) {
    redirect(withParam(sheetPath(sheetId), "error", friendlyError(err)));
  }
  redirect(withParam(sheetPath(sheetId), "ok", "Back to the previous version."));
}

export async function deleteAttachedAction(sheetId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await deleteAttachedSheet(ctx, sheetId);
  } catch (err) {
    redirect(withParam(sheetPath(sheetId), "error", friendlyError(err)));
  }
  redirect(withParam("/cheat-sheets", "ok", "Sheet deleted."));
}
