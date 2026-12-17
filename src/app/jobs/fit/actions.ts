"use server";

import { z } from "zod";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { jobLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { outcomeMessage } from "@/lib/app/phase3-errors";
import { extractDocumentText } from "@/lib/ingest/parse";
import { jobFitHref, jobHref } from "@/lib/links";
import { logJobActivity } from "@/lib/services/job-activity";
import { startSession } from "@/lib/services/practice";
import { IMPORT_EXTENSIONS, MAX_UPLOAD_BYTES } from "@/lib/services/sources";
import { analyzeRole, attachJobDescription, attachJobDescriptionSchema, organizeJobDescription, updateRoleCompetencyMarkdown } from "@/lib/services/targeting";

export interface JdFormState {
  error?: string;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withParam = (path: string, key: string, value: string) => {
  const [base = "", hash] = path.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}${hash ? `#${hash}` : ""}`;
};
const withError = (path: string, message: string) => withParam(path, "error", message);

export async function importJobDescriptionAction(_prev: JdFormState, form: FormData): Promise<JdFormState> {
  const ctx = await requireUnlocked();
  let text = str(form, "text");
  let fileName: string | null = null;
  let original: Buffer | undefined;
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES) return { error: "That file is over 20 MB." };
    if (!IMPORT_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      return { error: "Upload a .txt, .md, .docx or .pdf file, or paste the text." };
    }
    fileName = file.name;
    original = Buffer.from(await file.arrayBuffer());
    try {
      text = (await extractDocumentText(original, file.name)).text;
    } catch (err) {
      return { error: friendlyError(err) };
    }
  }
  const jobId = str(form, "roleId").trim();
  if (!jobId) return { error: "Choose the job this description is for, or add it with Add job." };
  const parsed = attachJobDescriptionSchema.safeParse({ text, fileName });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Some fields are not valid." };
  let roleId: string;
  try {
    roleId = await attachJobDescription(ctx, jobId, parsed.data, original);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  logJobActivity(ctx.database.db, roleId, "Added the job description");
  redirect(withParam(jobFitHref(roleId), "added", "1"));
}

export async function analyzeRoleAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  const href = jobFitHref(roleId);
  if (!client) redirect(withError(href, outcomeMessage("NO_API_KEY")));
  startBackgroundRun(ctx, { feature: "analyze-job", key: `analyze-job:${roleId}`, label: `Job targeting: ${jobLabel(ctx.database.db, roleId)}`, href }, async () => {
    const outcome = await analyzeRole(ctx, client, roleId);
    return outcome.ok
      ? { message: "The job description is analyzed.", href: withParam(href, "analyzed", "1") }
      : { failed: true, message: outcomeMessage(outcome.code), href: withError(href, outcomeMessage(outcome.code)) };
  });
  redirect(href);
}

export async function saveCompetenciesAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = jobFitHref(roleId, { hash: "job-description" });
  try {
    updateRoleCompetencyMarkdown(ctx.database.db, roleId, str(form, "competencies"));
  } catch (err) {
    redirect(withParam(withError(back, friendlyError(err)), "jd", "competencies"));
  }
  redirect(withParam(withParam(back, "saved", "1"), "jd", "competencies"));
}

const selectedSchema = z.array(z.string().uuid()).min(1, "Tick at least one question to practice.").max(10, "Practice at most 10 ticked questions at a time.");

/** Practice just the ticked questions of this job's list. */
export async function practiceSelectedAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    const ids = selectedSchema.parse(form.getAll("questionIds").map(String));
    id = startSession(ctx.database.db, {
      methodology: str(form, "methodology") === "demo" ? "demo" : "classic",
      filters: { targetRoleId: roleId, questionIds: ids },
    });
  } catch (err) {
    redirect(withError(jobFitHref(roleId, { hash: "fit-questions" }), friendlyError(err)));
  }
  redirect(`/practice/${id}`);
}

export async function startTargetedPracticeAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = startSession(ctx.database.db, {
      methodology: str(form, "methodology") === "demo" ? "demo" : "classic",
      filters: { targetRoleId: roleId },
    });
  } catch (err) {
    redirect(withError(jobFitHref(roleId, { hash: "practice" }), friendlyError(err)));
  }
  redirect(`/practice/${id}`);
}

/** Organizes a posting stored before postings were kept as Markdown, then returns to Job Fit or the job page. */
export async function organizeJobDescriptionAction(roleId: string, returnTo: "fit" | "job"): Promise<void> {
  const ctx = await requireUnlocked();
  const href = returnTo === "job" ? `${jobHref(roleId)}#files` : jobFitHref(roleId);
  let changed: boolean;
  try {
    changed = await organizeJobDescription(ctx, roleId);
  } catch (err) {
    redirect(withError(href, friendlyError(err)));
  }
  if (changed) logJobActivity(ctx.database.db, roleId, "Organized the job description as Markdown");
  redirect(withParam(href, "organized", changed ? "1" : "0"));
}
