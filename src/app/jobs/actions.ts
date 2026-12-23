"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { roundLabel } from "@/lib/app/run-labels";
import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { extractDocumentText } from "@/lib/ingest/parse";
import { JOB_FILE_KINDS, JOB_OUTCOMES, JOB_STAGES, WORK_ARRANGEMENTS, type JobFileKind, type JobOutcome, type JobStage, type WorkArrangement } from "@/lib/db/schema";
import { ADD_FILE, ADD_LINK, CV_ITEM, JD_ITEM } from "@/lib/jobs/artifact-item";
import { JOB_FILE_KIND_LABELS } from "@/lib/jobs/labels";
import { addJobLink, deleteJobLink, updateJobLink } from "@/lib/services/job-links";
import {
  addJobFile,
  setJobFileLinks,
  addJobMeeting,
  addRound,
  createJob,
  deleteJobEvent,
  deleteJobFile,
  deleteRound,
  replaceJobFile,
  setJobAddress,
  jobOptions,
  jobRef,
  setCompanyLook,
  splitNames,
  updateJobDetails,
  updateJobPay,
  type JobOption,
  updateJobStatus,
  updateRound,
  type JobUpload,
} from "@/lib/services/jobs";
import { IMPORT_EXTENSIONS, MAX_UPLOAD_BYTES } from "@/lib/services/sources";
import { addPerson, companyOptions, type CompanyOption } from "@/lib/services/companies";
import { companyColorSchema, companyIconSchema, type CompanyLookInput } from "@/lib/jobs/company-look";
import { attachJobDescription, removeJobDescription } from "@/lib/services/targeting";
import { deletePackItem, replacePackItem } from "@/lib/services/company-pack";
import { replaceSource } from "@/lib/services/source-replace";
import { cleanRegions } from "@/lib/questions/regions";
import { setJobRegions } from "@/lib/jobs/job-regions";
import { addCv, setJobCv } from "@/lib/services/profile-imports";
import { logJobActivity, logRoundActivity } from "@/lib/services/job-activity";
import { acceptRoundPrepQuestions, attachRoundTranscript, draftRoundBestAnswers, writeRoundPrepQuestions } from "@/lib/services/round-prep";

/*
 * Server actions for job projects. Pay and cover letters are sensitive: they
 * are passed straight to the encrypted store and never logged or echoed in
 * error messages.
 */

export interface JobFormState {
  error?: string;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, message: string) => `${path}?error=${encodeURIComponent(message)}`;
const jobPath = (roleId: string) => `/jobs/${encodeURIComponent(roleId)}`;
/** The job page's Artifacts tab with one item open, saying it was saved or what went wrong. */
const itemPath = (roleId: string, item: string, error?: string) =>
  `${jobPath(roleId)}?item=${encodeURIComponent(item)}&${error ? `error=${encodeURIComponent(error)}` : "saved=1"}#files`;
const uploadMessage = (err: unknown) => (err instanceof UploadError ? err.message : friendlyError(err));
/** Back to the Artifacts tab, saying what was done; with `item`, that item stays open. */
const donePath = (roleId: string, message: string, item?: string) =>
  `${jobPath(roleId)}?tab=artifacts${item ? `&item=${encodeURIComponent(item)}` : ""}&ok=${encodeURIComponent(message)}#files`;
const isText = (name: string) => IMPORT_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

class UploadError extends Error {}

/**
 * Reads an optional document from a file input, or the matching pasted text.
 * With `anyType`, files that are not text documents are kept as they are.
 */
async function readUpload(form: FormData, fileKey: string, textKey: string, anyType = false): Promise<JobUpload | null> {
  const file = form.get(fileKey);
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("That file is over 20 MB.");
    const original = Buffer.from(await file.arrayBuffer());
    if (!isText(file.name)) {
      if (!anyType) throw new UploadError("Upload a .txt, .md, .docx or .pdf file, or paste the text.");
      return { text: "", fileName: file.name, original, mimeType: file.type || null };
    }
    try {
      return { text: (await extractDocumentText(original, file.name)).text, fileName: file.name, original, mimeType: file.type || null };
    } catch (err) {
      throw new UploadError(friendlyError(err));
    }
  }
  const text = str(form, textKey).trim();
  return text ? { text, fileName: null } : null;
}

/**
 * Interviewers from the per-person rows (name + role), or from the older
 * single comma-separated field.
 */
function interviewersFrom(form: FormData): { name: string; role: string | null }[] {
  const names = form.getAll("interviewerName").map((v) => (typeof v === "string" ? v.trim() : ""));
  if (!names.length) return splitNames(str(form, "interviewers")).map((name) => ({ name, role: null }));
  const roles = form.getAll("interviewerRole").map((v) => (typeof v === "string" ? v.trim() : ""));
  return names.map((name, i) => ({ name, role: roles[i] || null })).filter((p) => p.name);
}

function roundFrom(form: FormData) {
  return {
    name: str(form, "roundName") || "Interview",
    date: str(form, "date"),
    time: str(form, "time") || null,
    durationMinutes: str(form, "durationMinutes") || null,
    interviewers: interviewersFrom(form),
    notes: str(form, "notes") || null,
  };
}

const stageOf = (v: string): JobStage => ((JOB_STAGES as readonly string[]).includes(v) ? (v as JobStage) : "applied");
const arrangementOf = (v: string): WorkArrangement | null =>
  (WORK_ARRANGEMENTS as readonly string[]).includes(v) ? (v as WorkArrangement) : null;

/**
 * Regions ticked on a RegionCheckboxes list plus any typed in "Other
 * regions". Null when the form had no region list (marked by regionsShown),
 * so forms without one never clear a job's regions.
 */
function regionsFrom(form: FormData): string[] | null {
  if (!form.get("regionsShown")) return null;
  return cleanRegions([...form.getAll("regions"), ...str(form, "regionsOther").split(",")]);
}

function detailsFrom(form: FormData) {
  return {
    regions: regionsFrom(form),
    workArrangement: arrangementOf(str(form, "workArrangement")),
    companyUrl: str(form, "companyUrl") || null,
    roleUrl: str(form, "roleUrl") || null,
    about: str(form, "about") || null,
    whatsInItForMe: str(form, "whatsInItForMe") || null,
  };
}

/**
 * The company icon and color from a CompanyLookPicker, or null when the user
 * left it alone (so an existing company's look is never overwritten by
 * defaults). Unknown values become "automatic".
 */
function lookFrom(form: FormData): CompanyLookInput | null {
  if (str(form, "companyLookSet") !== "1") return null;
  return lookOf(str(form, "companyIcon"), str(form, "companyColor"));
}

const lookOf = (icon: string, color: string): CompanyLookInput => ({
  icon: companyIconSchema.safeParse(icon).data ?? null,
  color: companyColorSchema.safeParse(color).data ?? null,
});

/** A date passed from the Home calendar, carried to the job page to prefill its first interview. */
const isoDateOrNull = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const outcomeOf = (v: string): JobOutcome | null => ((JOB_OUTCOMES as readonly string[]).includes(v) ? (v as JobOutcome) : null);

export async function createJobAction(_prev: JobFormState, form: FormData): Promise<JobFormState> {
  const ctx = await requireUnlocked();
  let roleId: string;
  try {
    const jobDescription = await readUpload(form, "jdFile", "jdText");
    const coverLetter = await readUpload(form, "coverFile", "coverText");
    roleId = await createJob(
      ctx,
      {
        companyId: str(form, "companyId") || null,
        company: str(form, "company"),
        role: str(form, "role"),
        pay: str(form, "pay") || null,
        stage: stageOf(str(form, "stage")),
        ...detailsFrom(form),
        companyLook: lookFrom(form),
      },
      { jobDescription, coverLetter },
    );
  } catch (err) {
    return { error: err instanceof UploadError ? err.message : friendlyError(err) };
  }
  const date = isoDateOrNull(str(form, "date"));
  redirect(`${jobPath(roleId)}?created=1${date ? `&date=${date}` : ""}#interviews`);
}

export interface QuickJobInput {
  /** An existing company picked from the list; `company` is a new name when this is empty. */
  companyId?: string | null;
  company: string;
  role: string;
  stage: string;
  workArrangement: string;
  /** Only sent when the user picked an icon or color in the dialog. */
  companyLook?: { icon: string | null; color: string | null } | null;
}

export type QuickJobResult = { ok: true; job: JobOption; jobs: JobOption[]; companies: CompanyOption[] } | { ok: false; error: string };

/** Your companies, for the Add job dialog's company list. */
export async function companyChoicesAction(): Promise<CompanyOption[]> {
  const ctx = await requireUnlocked();
  return companyOptions(ctx.database.db);
}

/**
 * Adds a job from a picker on another page (Import, Targeting, Research)
 * without leaving it, so nothing typed there is lost. Returns the new job and
 * the refreshed list. An existing job with the same company and title is
 * reused rather than duplicated.
 */
export async function quickAddJobAction(input: QuickJobInput): Promise<QuickJobResult> {
  const ctx = await requireUnlocked();
  try {
    const roleId = await createJob(ctx, {
      companyId: input.companyId ? String(input.companyId) : null,
      company: String(input.company ?? ""),
      role: String(input.role ?? ""),
      stage: stageOf(String(input.stage ?? "")),
      workArrangement: arrangementOf(String(input.workArrangement ?? "")),
      companyLook: input.companyLook ? lookOf(String(input.companyLook.icon ?? ""), String(input.companyLook.color ?? "")) : null,
    });
    const jobs = jobOptions(ctx.database.db);
    const job = jobs.find((j) => j.roleId === roleId);
    if (!job) return { ok: false, error: "The job could not be added." };
    return { ok: true, job, jobs, companies: companyOptions(ctx.database.db) };
  } catch (err) {
    return { ok: false, error: friendlyError(err) };
  }
}

export async function updateDetailsAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const { db } = ctx.database;
    db.transaction((tx) => {
      updateJobDetails(tx, roleId, detailsFrom(form));
      const look = lookFrom(form);
      const { companyId } = jobRef(tx, roleId);
      if (look && companyId) setCompanyLook(tx, companyId, look);
    });
    logJobActivity(db, roleId, "Edited the job details");
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?saved=1#details`);
}

/**
 * Adds someone the company's research brief names to the company's People,
 * from the job page's This company tab. The name and title come from the
 * form (the brief's text), so they go through the same checks as a typed person.
 */
export async function addBriefPersonAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = `${jobPath(roleId)}?about=company`;
  try {
    const { db } = ctx.database;
    const { companyId } = jobRef(db, roleId);
    if (!companyId) throw new Error("This job has no company yet");
    const name = String(form.get("name") ?? "");
    const title = String(form.get("title") ?? "") || null;
    addPerson(db, companyId, { name, title, notes: "Named in the company research brief." });
    logJobActivity(db, roleId, `Added ${name.trim()} to the company's people`);
  } catch (err) {
    redirect(`${back}&error=${encodeURIComponent(friendlyError(err))}#details`);
  }
  redirect(`${back}&added=1#details`);
}

export async function updateStatusAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateJobStatus(ctx.database.db, roleId, { stage: stageOf(str(form, "stage")), outcome: outcomeOf(str(form, "outcome")) });
    updateJobPay(ctx.database.db, roleId, str(form, "pay") || null);
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?saved=1`);
}

/** Adds an interview to a job picked from a list (the Home calendar's "Add an interview"). */
export async function addInterviewAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const roleId = str(form, "roleId");
  if (!roleId) redirect(withError("/jobs/interview", "Choose the job this interview is for, or add it with Add job."));
  try {
    const roundId = addRound(ctx.database.db, roleId, roundFrom(form));
    logRoundActivity(ctx.database.db, roundId, "Added an interview");
  } catch (err) {
    redirect(withError("/jobs/interview", friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?saved=1#interviews`);
}

export async function addRoundAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const roundId = addRound(ctx.database.db, roleId, roundFrom(form));
    logRoundActivity(ctx.database.db, roundId, "Added an interview");
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?saved=1#interviews`);
}

export async function updateRoundAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateRound(ctx.database.db, roundId, roundFrom(form));
    logRoundActivity(ctx.database.db, roundId, "Edited the interview");
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?saved=1#interviews`);
}

export async function deleteRoundAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    logRoundActivity(ctx.database.db, roundId, "Deleted the interview");
    deleteRound(ctx.database.db, roundId);
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}#interviews`);
}

export async function addJobFileAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const picked = str(form, "kind");
  const kind: JobFileKind = (JOB_FILE_KINDS as readonly string[]).includes(picked) ? (picked as JobFileKind) : "other";
  const label = JOB_FILE_KIND_LABELS[kind];
  let id: string;
  try {
    // Cover letters must be readable text; case studies, specs and other files may be any type.
    const upload = await readUpload(form, "file", "text", kind !== "cover_letter");
    if (!upload) throw new UploadError("Upload a file or paste the text.");
    const title = str(form, "title").trim() || (kind === "other" ? (upload.fileName ?? "Notes") : label);
    id = await addJobFile(
      ctx,
      roleId,
      { kind, title, text: upload.text || null, fileName: upload.fileName, mimeType: upload.mimeType ?? null, ...fileLinksFrom(form) },
      upload.original,
    );
    logJobActivity(ctx.database.db, roleId, kind === "cover_letter" ? "Added the cover letter" : `Added ${kind === "other" ? "a document" : `a ${label.toLowerCase()}`}: ${title}`);
  } catch (err) {
    redirect(itemPath(roleId, ADD_FILE, err instanceof UploadError ? err.message : friendlyError(err)));
  }
  redirect(itemPath(roleId, `file-${id}`));
}

/** The optional round and people a file is aligned to, from the form's round select and people picker. */
function fileLinksFrom(form: FormData): { hiringStepId: string | null; interviewerIds: string[] } {
  const interviewerIds = form
    .getAll("interviewerId")
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);
  return { hiringStepId: str(form, "hiringStepId").trim() || null, interviewerIds };
}

export async function setJobFileLinksAction(roleId: string, jobFileId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setJobFileLinks(ctx.database.db, roleId, jobFileId, fileLinksFrom(form));
  } catch (err) {
    redirect(itemPath(roleId, `file-${jobFileId}`, friendlyError(err)));
  }
  redirect(itemPath(roleId, `file-${jobFileId}`));
}

export async function deleteJobFileAction(roleId: string, jobFileId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await deleteJobFile(ctx, jobFileId);
    logJobActivity(ctx.database.db, roleId, "Deleted a document");
  } catch (err) {
    redirect(itemPath(roleId, `file-${jobFileId}`, friendlyError(err)));
  }
  redirect(donePath(roleId, "File deleted."));
}

/** Puts a newer version in place of a job file; its title, round and people stay. */
export async function replaceJobFileAction(roleId: string, jobFileId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const item = `file-${jobFileId}`;
  try {
    const upload = await readUpload(form, "file", "text", true);
    if (!upload) throw new UploadError("Upload the new version or paste its text.");
    await replaceJobFile(ctx, roleId, jobFileId, upload);
    logJobActivity(ctx.database.db, roleId, "Replaced a document");
  } catch (err) {
    redirect(itemPath(roleId, item, uploadMessage(err)));
  }
  redirect(donePath(roleId, "Replaced with the new version.", item));
}

export async function deleteJobDescriptionAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await removeJobDescription(ctx, roleId);
    logJobActivity(ctx.database.db, roleId, "Deleted the job description");
  } catch (err) {
    redirect(itemPath(roleId, JD_ITEM, friendlyError(err)));
  }
  redirect(donePath(roleId, "Job description deleted.", JD_ITEM));
}

/** Uploads a CV to the Profile and picks it as the one sent for this job. */
export async function uploadJobCvAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const upload = await readUpload(form, "file", "text");
    if (!upload?.original || !upload.fileName) throw new UploadError("Choose the CV file to upload.");
    jobRef(ctx.database.db, roleId);
    const docId = await addCv(ctx, { fileName: upload.fileName, original: upload.original, text: upload.text });
    setJobCv(ctx.database.db, roleId, docId);
    logJobActivity(ctx.database.db, roleId, "Replaced the CV sent for this job");
  } catch (err) {
    redirect(itemPath(roleId, CV_ITEM, uploadMessage(err)));
  }
  redirect(donePath(roleId, "CV uploaded to your Profile and picked for this job.", CV_ITEM));
}

/** Changes or clears the job posting or company website link. */
export async function setJobAddressAction(roleId: string, which: "roleUrl" | "companyUrl", form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const item = which === "roleUrl" ? "posting-link" : "company-link";
  const url = str(form, "url").trim() || null;
  try {
    if (which !== "roleUrl" && which !== "companyUrl") throw new Error("That link is not one of the job's.");
    setJobAddress(ctx.database.db, roleId, which, url);
    logJobActivity(ctx.database.db, roleId, url ? "Changed a link in the job's details" : "Removed a link from the job's details");
  } catch (err) {
    redirect(itemPath(roleId, item, friendlyError(err)));
  }
  redirect(url ? itemPath(roleId, item) : donePath(roleId, "Link removed."));
}

/** The company of a job's interview pack; the item is checked against it. */
function packCompany(ctx: Awaited<ReturnType<typeof requireUnlocked>>, roleId: string): string {
  const { companyId } = jobRef(ctx.database.db, roleId);
  if (!companyId) throw new Error("This job has no company yet");
  return companyId;
}

/** Replaces one item of the company's interview pack, for every job there. */
export async function replacePackItemAction(roleId: string, itemId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const item = `pack-${itemId}`;
  try {
    const f = form.get("file");
    const file = f instanceof File && f.size > 0 ? { name: f.name, data: Buffer.from(await f.arrayBuffer()) } : null;
    await replacePackItem(ctx, packCompany(ctx, roleId), itemId, { file, url: str(form, "url"), text: str(form, "text") });
    logJobActivity(ctx.database.db, roleId, "Replaced an interview pack item");
  } catch (err) {
    redirect(itemPath(roleId, item, friendlyError(err)));
  }
  redirect(donePath(roleId, "Replaced with the new version, for every job at this company.", item));
}

/** Deletes one item of the company's interview pack, for every job there. */
export async function deletePackItemFromJobAction(roleId: string, itemId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await deletePackItem(ctx, packCompany(ctx, roleId), itemId);
    logJobActivity(ctx.database.db, roleId, "Deleted an interview pack item");
  } catch (err) {
    redirect(itemPath(roleId, `pack-${itemId}`, friendlyError(err)));
  }
  redirect(donePath(roleId, "Deleted from the company's interview pack."));
}

/** Imports a newer version of a transcript or notes in place of the old one. */
export async function replaceImportAction(roleId: string, docId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let newId: string;
  try {
    const upload = await readUpload(form, "file", "text");
    if (!upload) throw new UploadError("Upload the new version or paste its text.");
    newId = await replaceSource(ctx, docId, roleId, { text: upload.text, fileName: upload.fileName }, upload.original);
    logJobActivity(ctx.database.db, roleId, "Replaced a transcript or notes");
  } catch (err) {
    redirect(itemPath(roleId, `import-${docId}`, uploadMessage(err)));
  }
  redirect(donePath(roleId, "Replaced with the new version. Extract it to read its questions; those from the old version stay in your bank.", `import-${newId}`));
}

export async function attachJobDescriptionAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const upload = await readUpload(form, "file", "text");
    if (!upload) throw new UploadError("Upload a file or paste the job description.");
    await attachJobDescription(ctx, roleId, { text: upload.text, fileName: upload.fileName }, upload.original);
    logJobActivity(ctx.database.db, roleId, "Added the job description");
  } catch (err) {
    redirect(itemPath(roleId, JD_ITEM, err instanceof UploadError ? err.message : friendlyError(err)));
  }
  redirect(itemPath(roleId, JD_ITEM));
}

// ── Links kept with the job ─────────────────────────────────────────────────

const linkFrom = (form: FormData) => ({
  url: str(form, "url"),
  title: str(form, "title"),
  note: str(form, "note") || null,
  hiringStepId: str(form, "hiringStepId").trim() || null,
});

export async function addJobLinkAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    const link = await addJobLink(ctx.database.db, roleId, linkFrom(form));
    id = link.id;
    logJobActivity(ctx.database.db, roleId, `Added a link: ${link.title}`);
  } catch (err) {
    redirect(itemPath(roleId, ADD_LINK, friendlyError(err)));
  }
  redirect(itemPath(roleId, `link-${id}`));
}

export async function updateJobLinkAction(roleId: string, linkId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await updateJobLink(ctx.database.db, roleId, linkId, linkFrom(form));
  } catch (err) {
    redirect(itemPath(roleId, `link-${linkId}`, friendlyError(err)));
  }
  redirect(itemPath(roleId, `link-${linkId}`));
}

export async function deleteJobLinkAction(roleId: string, linkId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const title = deleteJobLink(ctx.database.db, roleId, linkId);
    logJobActivity(ctx.database.db, roleId, `Deleted a link: ${title}`);
  } catch (err) {
    redirect(itemPath(roleId, `link-${linkId}`, friendlyError(err)));
  }
  redirect(donePath(roleId, "Link deleted."));
}

// ── A round's transcript and what comes out of it ───────────────────────────

const roundAnchor = (roleId: string, roundId: string) => `${jobPath(roleId)}?open=transcript-${roundId}#round-${roundId}`;

/** Imports a transcript or notes for one interview, then opens it so questions can be extracted and reviewed. */
export async function attachRoundTranscriptAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let docId: string;
  try {
    const upload = await readUpload(form, "file", "text");
    if (!upload) throw new UploadError("Upload a file or paste the transcript.");
    docId = await attachRoundTranscript(
      ctx,
      roundId,
      {
        kind: str(form, "kind") === "notes" ? "notes" : "transcript",
        title: str(form, "title") || null,
        text: upload.text,
        fileName: upload.fileName,
        consentConfirmed: form.get("consent") === "on",
      },
      upload.original,
    );
    logRoundActivity(ctx.database.db, roundId, str(form, "kind") === "notes" ? "Attached notes" : "Attached a transcript");
  } catch (err) {
    redirect(withError(jobPath(roleId), err instanceof UploadError ? err.message : friendlyError(err)));
  }
  redirect(`/sources/${docId}?fromJob=${encodeURIComponent(roleId)}`);
}

export async function draftBestAnswersAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client) redirect(withError(jobPath(roleId), "Connect an AI service in Settings first."));
  const db = ctx.database.db;
  const href = roundAnchor(roleId, roundId);
  startBackgroundRun(ctx, { feature: "suggest-answer", key: `best-answers:${roundId}`, label: `Best answers: ${roundLabel(db, roundId)}`, href }, async () => {
    const r = await draftRoundBestAnswers(db, client, roundId);
    if (r.drafted > 0) logRoundActivity(db, roundId, `Drafted ${r.drafted} best ${r.drafted === 1 ? "answer" : "answers"}`);
    return {
      message: `${r.drafted} drafted${r.remaining ? `, ${r.remaining} still to do` : ""}${r.failed ? `, ${r.failed} failed` : ""}.`,
      href: `${jobPath(roleId)}?drafted=${r.drafted}&remaining=${r.remaining}&failed=${r.failed}&open=transcript-${roundId}#round-${roundId}`,
    };
  });
  redirect(href);
}

export async function prepQuestionsAction(roleId: string, roundId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client) redirect(withError(jobPath(roleId), "Connect an AI service in Settings first."));
  const db = ctx.database.db;
  const href = roundAnchor(roleId, roundId);
  startBackgroundRun(ctx, { feature: "prep-questions", key: `prep-questions:${roundId}`, label: `Prep questions: ${roundLabel(db, roundId)}`, href }, async () => {
    const n = await writeRoundPrepQuestions(db, client, roundId);
    logRoundActivity(db, roundId, `Suggested ${n} prep ${n === 1 ? "question" : "questions"}`);
    return { message: `${n} prep ${n === 1 ? "question" : "questions"} suggested.` };
  });
  redirect(href);
}

export async function acceptPrepQuestionsAction(roleId: string, roundId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let added = 0;
  try {
    const picked = form.getAll("pick").map((v) => Number(v));
    added = acceptRoundPrepQuestions(ctx.database.db, roundId, picked);
    if (added > 0) logRoundActivity(ctx.database.db, roundId, `Added ${added} prep ${added === 1 ? "question" : "questions"} to the bank`);
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?prepAdded=${added}&open=transcript-${roundId}#round-${roundId}`);
}

export async function addMeetingAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const date = str(form, "date");
  try {
    addJobMeeting(ctx.database.db, roleId, { title: str(form, "title"), date, time: str(form, "time") || null });
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?cal=${date.slice(0, 7)}#job-calendar`);
}

export async function deleteJobEventAction(roleId: string, eventId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deleteJobEvent(ctx.database.db, eventId);
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}#job-calendar`);
}

/** Picks the CV sent for this job from the user's CVs on the Profile page, or clears it. */
export async function setJobCvAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const picked = form.get("cvDocId");
  const docId = typeof picked === "string" && picked.trim() ? picked.trim() : null;
  try {
    setJobCv(ctx.database.db, roleId, docId);
    logJobActivity(ctx.database.db, roleId, docId ? "Picked the CV sent for this job" : "Cleared the CV for this job");
  } catch (err) {
    redirect(withError(jobPath(roleId), friendlyError(err)));
  }
  redirect(`${jobPath(roleId)}?docs=1&saved=1#files`);
}

export type JobRegionsResult = { ok: true; filled: number } | { ok: false; error: string };

/**
 * Sets a job's regions from a table cell (Jobs, Home, a company page) without
 * leaving the page. The job's questions with no region take the new ones.
 * Every page is redrawn so the change shows wherever the job is listed.
 */
export async function setJobRegionsAction(roleId: string, regions: string[]): Promise<JobRegionsResult> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    const list = cleanRegions(Array.isArray(regions) ? regions : []);
    const filled = db.transaction((tx) => setJobRegions(tx, String(roleId), list));
    logJobActivity(db, String(roleId), list.length ? `Set the region to ${list.join(", ")}` : "Cleared the region");
    revalidatePath("/", "layout");
    return { ok: true, filled };
  } catch (err) {
    return { ok: false, error: friendlyError(err) };
  }
}
