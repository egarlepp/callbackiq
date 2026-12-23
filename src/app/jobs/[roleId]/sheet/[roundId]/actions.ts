"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { personLabel, roundLabel } from "@/lib/app/run-labels";
import type { ClaudeClient } from "@/lib/ai/client";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { normalizeExtras, type SheetExtras } from "@/lib/cheatsheet/extras";
import { SECTIONS, OTHER_SECTION } from "@/lib/cheatsheet/model";
import { NO_INSIGHTS, tryPersonInsights } from "@/lib/services/person-insights";
import {
  BUILD_WARNINGS,
  buildSheet,
  deleteSheet,
  importInterviewerProfile,
  importSheet,
  keepOriginal,
  removeInterviewerProfile,
  saveSheetEdits,
  saveSheetParts,
  undoSheet,
  withSheetFiles,
} from "@/lib/services/cheat-sheets";
import { logRoundActivity } from "@/lib/services/job-activity";

/*
 * Server actions for an interview's cheat sheet. Sheet text, profiles and
 * imported files are never logged or echoed in errors.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const sheetPath = (roleId: string, roundId: string) => `/jobs/${encodeURIComponent(roleId)}/sheet/${encodeURIComponent(roundId)}`;
const withParam = (path: string, key: string, value: string) => `${path}?${key}=${encodeURIComponent(value)}`;

async function fileOf(form: FormData, key: string): Promise<{ fileName: string; data: Buffer } | null> {
  const f = form.get(key);
  if (!(f instanceof File) || f.size === 0) return null;
  return { fileName: f.name, data: Buffer.from(await f.arrayBuffer()) };
}

/** The sections ticked on a build form, or undefined when the form has no picker (the sheet's own choice is then kept). */
function extrasOf(form: FormData): SheetExtras | undefined {
  if (str(form, "extrasForm") !== "1") return undefined;
  return normalizeExtras({ keys: form.getAll("extra"), custom: { title: str(form, "customTitle"), ask: str(form, "customAsk") } });
}

export async function buildSheetAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  const client = await claudeClient({ roleId });
  if (!client) redirect(withParam(path, "error", "Connect an AI service in Settings first, or use the prompt pack."));
  const mode = str(form, "mode") === "app_data" ? "app_data" : "generate";
  const refreshResearch = str(form, "refresh") === "1";
  const extras = extrasOf(form);
  const source = str(form, "research") === "fresh" ? "fresh" : "brief";
  const db = ctx.database.db;
  startBackgroundRun(ctx, { feature: "sheet-compose", key: `sheet-build:${roundId}`, label: `Cheat sheet: ${roundLabel(db, roundId)}`, href: path }, async () => {
    const out = await withSheetFiles(ctx, { roundId }, () => buildSheet(db, client, { roleId, roundId }, mode, { refreshResearch, source, ...(extras ? { extras } : {}) }));
    logRoundActivity(db, roundId, mode === "generate" ? "Generated a cheat sheet" : "Built a cheat sheet from the app's data");
    const note = [
      out.warning
        ? ""
        : out.fromBrief
          ? `Company research came from the brief on file${out.newsSearched ? ", with a short search for what changed since" : ""}${out.toppedUp ? ", plus a search on the interviewers and their org" : ""}.`
          : out.toppedUp ? "Company research from earlier was reused, with a fresh search on the interviewers and their org." : out.reusedResearch ? "Research from earlier was reused." : mode === "generate" ? "Fresh research done." : "",
      out.extrasSearched ? "A short search ran for the sections you added." : "",
      out.emptyExtras.length ? `Nothing found for: ${out.emptyExtras.join(", ")}.` : "",
      out.flagged ? `${out.flagged} ${out.flagged === 1 ? "line needs" : "lines need"} a detail from you.` : "",
      out.problems ? `${out.problems} ${out.problems === 1 ? "warning" : "warnings"} from the check, listed above the sheet.` : "",
      out.checkFailed ? "The AI check could not run; the built-in checks still did." : "",
      out.dropped ? `${out.dropped} unsourced ${out.dropped === 1 ? "figure was" : "figures were"} left out.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const message = (out.warning ? `Sheet written without company sections. ${BUILD_WARNINGS[out.warning]} ${note}` : `Sheet ready. ${note}`).trim();
    return { message, href: withParam(path, "ok", message) };
  });
  redirect(path);
}

export async function importSheetAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  const db = ctx.database.db;
  let sorter: ClaudeClient | null;
  let input: { text: string; file: { fileName: string; data: Buffer } | null };
  try {
    sorter = str(form, "sort") === "1" ? await claudeClient({ roleId }) : null;
    input = { text: str(form, "text"), file: str(form, "text").trim() ? null : await fileOf(form, "file") };
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  const run = async (): Promise<string> => {
    const out = await withSheetFiles(ctx, { roundId }, async () => {
      const saved = await importSheet(db, { roleId, roundId }, input, sorter);
      if (saved.original) await keepOriginal(ctx, saved.id, saved.original);
      return saved;
    });
    logRoundActivity(db, roundId, "Imported a cheat sheet");
    const note = [
      out.flagged ? `${out.flagged} ${out.flagged === 1 ? "line is" : "lines are"} marked for checking.` : "",
      out.unsorted && !out.long ? `${out.unsorted} ${out.unsorted === 1 ? "line" : "lines"} went to Other notes.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `Sheet imported. ${note}`.trim();
  };
  // Without Claude sorting, the import is local and quick: no background run.
  if (!sorter) {
    let message: string;
    try {
      message = await run();
    } catch (err) {
      redirect(withParam(path, "error", friendlyError(err)));
    }
    redirect(withParam(path, "ok", message));
  }
  startBackgroundRun(ctx, { feature: "sheet-sort", key: `sheet-import:${roundId}`, label: `Cheat sheet import: ${roundLabel(db, roundId)}`, href: path }, async () => {
    const message = await run();
    return { message, href: withParam(path, "ok", message) };
  });
  redirect(path);
}

export async function editSheetAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  try {
    const sections: Record<string, string> = {};
    for (const def of [...SECTIONS, OTHER_SECTION]) {
      const v = form.get(`s_${def.key}`);
      if (typeof v === "string") sections[def.key] = v;
    }
    await withSheetFiles(ctx, { roundId }, () => saveSheetEdits(ctx.database.db, { roleId, roundId }, { headline: str(form, "headline"), pills: str(form, "pills"), sections }));
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  redirect(withParam(path, "ok", "Your changes are saved."));
}

export async function undoSheetAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  try {
    await withSheetFiles(ctx, { roundId }, () => undoSheet(ctx.database.db, { roleId, roundId }));
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  redirect(withParam(path, "ok", "Back to the previous version."));
}

export async function deleteSheetAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  try {
    await withSheetFiles(ctx, { roundId }, () => deleteSheet(ctx.database.db, { roleId, roundId }));
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  redirect(withParam(path, "ok", "Sheet deleted."));
}

export async function saveSheetPartsAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  let note = "";
  try {
    const nums = (key: string) => form.getAll(key).map((v) => Number(v)).filter((n) => Number.isInteger(n));
    const out = saveSheetParts(ctx.database.db, { roleId, roundId }, {
      questions: nums("question"),
      answers: nums("answer"),
      ask: str(form, "ask") === "1",
      company: str(form, "company") === "1",
      into: [...form.keys()]
        .filter((k) => /^into_\d+$/.test(k))
        .map((k) => ({ index: Number(k.slice(5)), questionId: str(form, k) }))
        .filter((p) => p.questionId),
    });
    const parts = [
      out.questions ? `${out.questions} ${out.questions === 1 ? "question" : "questions"} added to your bank` : "",
      out.answers ? `${out.answers} draft ${out.answers === 1 ? "answer" : "answers"} saved to the Library` : "",
      out.answersSkipped ? `${out.answersSkipped} skipped (already have a best answer)` : "",
      out.ask ? "questions to ask copied to the interview's notes" : "",
      out.company ? "company lines copied to its research notes" : "",
    ].filter(Boolean);
    note = parts.length ? `Saved: ${parts.join(", ")}.` : "Nothing was ticked.";
    if (parts.length) logRoundActivity(ctx.database.db, roundId, "Saved parts of the cheat sheet into the app");
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  redirect(withParam(path, "ok", note));
}

export async function interviewerProfileAction(roleId: string, roundId: string, interviewerId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  const client = await claudeClient({ roleId });
  if (!client) redirect(withParam(path, "error", "Connect an AI service in Settings first: the AI reads the profile PDF."));
  let file: { fileName: string; data: Buffer } | null;
  try {
    file = await fileOf(form, "file");
    if (!file) throw new Error("Choose the PDF you saved from their LinkedIn profile.");
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  const pdf = file;
  const db = ctx.database.db;
  startBackgroundRun(
    ctx,
    { feature: "interviewer-profile", key: `interviewer-profile:person:${interviewerId}`, label: `LinkedIn profile: ${personLabel(db, interviewerId)}`, href: path },
    async () => {
      await importInterviewerProfile(db, client, { roleId, roundId, interviewerId }, pdf);
      const full = await tryPersonInsights(db, client, interviewerId);
      const message = `Profile read. Only the summary is kept; the PDF was not stored.${full ? "" : ` ${NO_INSIGHTS}`}`;
      return { message, href: withParam(path, "ok", message) };
    },
  );
  redirect(path);
}

export async function removeInterviewerProfileAction(roleId: string, roundId: string, interviewerId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const path = sheetPath(roleId, roundId);
  try {
    removeInterviewerProfile(ctx.database.db, { roleId, roundId, interviewerId });
  } catch (err) {
    redirect(withParam(path, "error", friendlyError(err)));
  }
  redirect(withParam(path, "ok", "Profile removed."));
}
