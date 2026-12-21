"use server";

import { startBackgroundRun, trackRun } from "@/lib/app/background-runs";
import { documentLabel } from "@/lib/app/run-labels";
import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { appRuntime, claudeClient, friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { refreshFeeds } from "@/lib/services/calendar-sync";
import { DEFAULT_METHODOLOGY, METHODOLOGIES, QUESTION_CATEGORIES, sourceDocuments, type Methodology } from "@/lib/db/schema";
import { runExtraction } from "@/lib/services/extraction";
import { interviewLinkFromForm } from "@/lib/services/interview-link";
import { followUpSummary, hasFollowUps, runFollowUps, saveExtractPicks, withReviewPicks } from "@/lib/services/extract-follow-ups";
import { extractOptionsFromForm } from "@/lib/ingest/extract-options";
import { logSourceActivity } from "@/lib/services/job-activity";
import { listGradable, nextToGrade, runCalibration, saveHumanGrade } from "@/lib/services/grading";
import { createUserRubric, deleteUserRubric, rubricEditSchema } from "@/lib/services/user-rubrics";
import { runCleanup, saveCleanupToLibrary } from "@/lib/services/answer-cleanup";
import { deleteScoreReview, listReviewable, listUnscored, nextToReview, saveScoreReview, scoreAllUnscored } from "@/lib/services/score-review";
import { saveReview, suggestReviewCategories, type ReviewDecision } from "@/lib/services/review";
import { extractDocumentText } from "@/lib/ingest/parse";
import { addFact, deleteFact, deleteFacts, factEditSchema, runFactExtraction, updateFact, verifyAllFrom, verifyFacts } from "@/lib/services/profile";
import { importLinkedInExport, importLinkedInPdf } from "@/lib/services/linkedin-import";
import { addCv } from "@/lib/services/profile-imports";
import { flagSimilarFacts, flagSimilarFactsWithClaude, heldFactIds, resolveSimilarFact, SIMILAR_CHOICES, similarToTyped } from "@/lib/services/fact-import";
import {
  IMPORT_EXTENSIONS,
  importInputSchema,
  importSource,
  MAX_UPLOAD_BYTES,
} from "@/lib/services/sources";
import { FACT_TYPES } from "@/lib/db/schema";
import { MIN_PASSPHRASE_LENGTH } from "@/lib/vault/kdf";

export interface FormState {
  error?: string;
  recoveryKey?: string;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const optional = (form: FormData, key: string): string | null => str(form, key).trim() || null;

// ── Vault ───────────────────────────────────────────────────────────────────

export async function setupAction(_prev: FormState, form: FormData): Promise<FormState> {
  const passphrase = str(form, "passphrase");
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return { error: `Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.` };
  }
  if (passphrase !== str(form, "confirm")) return { error: "The two passphrases don't match." };
  try {
    const { recoveryKey } = await appRuntime().setup(passphrase);
    refreshShell();
    return { recoveryKey };
  } catch (err) {
    return { error: friendlyError(err) };
  }
}

/**
 * The root layout renders the header from the vault state, and Next keeps a
 * layout across client navigations. Without this, the header rendered while
 * locked (no navigation, no Lock button) stays after setup or unlock until a
 * full page reload.
 */
function refreshShell(): void {
  revalidatePath("/", "layout");
}

export async function unlockAction(_prev: FormState, form: FormData): Promise<FormState> {
  const runtime = appRuntime();
  try {
    if (str(form, "mode") === "recovery") await runtime.recover(str(form, "recoveryKey"));
    else await runtime.unlock(str(form, "passphrase"));
  } catch (err) {
    return { error: friendlyError(err) };
  }
  // Read connected calendars in the background; errors are kept per feed for Settings.
  void refreshFeeds(runtime.require()).catch(() => undefined);
  refreshShell();
  redirect("/");
}

/**
 * Home calendar Refresh: reads the connected calendars again, then returns to
 * Home on the month being viewed, with possible interviews and changes updated.
 */
export async function refreshHomeCalendarAction(month: string): Promise<void> {
  const ctx = await requireUnlocked();
  const result = await refreshFeeds(ctx);
  revalidatePath("/", "layout");
  const params = new URLSearchParams();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) params.set("month", month);
  if (result.failed) params.set("calError", String(result.failed));
  const q = params.toString();
  redirect(q ? `/?${q}` : "/");
}

/**
 * Reads the connected calendars without leaving the page, for Home when what
 * it shows is stale. The page shows the kept invites meanwhile and refreshes
 * itself when this returns.
 */
export async function refreshCalendarsQuietlyAction(): Promise<void> {
  const ctx = await requireUnlocked();
  await refreshFeeds(ctx);
  revalidatePath("/", "layout");
}

export async function lockAction(): Promise<void> {
  appRuntime().lock();
  refreshShell();
  redirect("/unlock");
}

// ── Import and review ───────────────────────────────────────────────────────

export async function importAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUnlocked();
  let text = str(form, "text");
  let fileName: string | null = null;
  let original: Buffer | undefined;
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES) return { error: "That file is over 20 MB." };
    const lower = file.name.toLowerCase();
    if (!IMPORT_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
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
  const parsed = importInputSchema.safeParse({
    title: str(form, "title") || fileName?.replace(/\.[^.]+$/, "") || "",
    kind: str(form, "kind") || "transcript",
    text,
    fileName,
    roleId: optional(form, "roleId"),
    ...interviewLinkFromForm(form),
    extractPicks: extractOptionsFromForm(form),
    interviewDate: optional(form, "interviewDate"),
    consentConfirmed: form.get("consent") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Some fields are not valid." };
  let id: string;
  try {
    id = await importSource(ctx, parsed.data, original);
    logSourceActivity(ctx.database.db, id, (title) => `Imported ${title}`);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  redirect(`/sources/${id}`);
}

export async function extractAction(docId: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect(`/sources/${docId}?error=NO_API_KEY`);
  const { db } = ctx.database;
  // The "Also do" ticks: saved first, so the review form offers the same ones.
  const picks = form ? extractOptionsFromForm(form) : null;
  if (picks) saveExtractPicks(db, docId, picks);
  const href = `/sources/${docId}`;
  startBackgroundRun(
    ctx,
    { feature: "extract-questions", key: `extract-questions:${docId}`, label: `Question extraction: ${documentLabel(db, docId)}`, href },
    async () => {
      const outcome = await runExtraction(ctx, client, docId);
      if (!outcome.ok) return { failed: true, message: friendlyError(outcome.code), href: `${href}?error=${encodeURIComponent(outcome.code)}` };
      const more = await runFollowUps(db, client, docId, "extract");
      return { message: `The questions are ready to review.${more.length ? ` ${followUpSummary(more)}.` : ""}` };
    },
  );
  redirect(href);
}

/** The review screen's choices for each extracted question, as the form sends them. */
function reviewDecisionsFrom(form: FormData, count: number): ReviewDecision[] {
  const decisions: ReviewDecision[] = [];
  for (let i = 0; i < count; i += 1) {
    const category = z.enum(QUESTION_CATEGORIES).safeParse(str(form, `q${i}_category`));
    decisions.push({
      include: form.get(`q${i}_include`) === "on",
      text: str(form, `q${i}_text`),
      category: category.success ? category.data : "behavioral",
      askedBy: optional(form, `q${i}_askedBy`),
      // The review screen offers the similar questions in one list; an empty value keeps the question new.
      mergeInto: optional(form, `q${i}_mergeId`),
      categories: form.getAll(`q${i}_categories`).filter((v): v is string => typeof v === "string"),
      combineWith: /^\d+$/.test(str(form, `q${i}_combine`)) ? Number(str(form, `q${i}_combine`)) : null,
    });
  }
  return decisions;
}

/** Asks Claude for categories for the questions under review, keeping what is on the screen. */
export async function suggestReviewCategoriesAction(docId: string, count: number, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const href = `/sources/${docId}`;
  const client = await claudeClient();
  if (!client) redirect(`${href}?error=NO_API_KEY`);
  let touched = 0;
  try {
    touched = await trackRun(
      ctx,
      { feature: "suggest-categories", key: `suggest-categories:${docId}`, label: `Suggest categories: ${documentLabel(db, docId)}`, href },
      () => suggestReviewCategories(db, client, docId, reviewDecisionsFrom(form, count)),
      (n) => `Categories suggested for ${n} ${n === 1 ? "question" : "questions"}.`,
    );
  } catch (err) {
    redirect(`${href}?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect(`${href}?suggested=${touched}#review`);
}

export async function saveReviewAction(docId: string, count: number, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const decisions = reviewDecisionsFrom(form, count);
  const { db } = ctx.database;
  try {
    const summary = saveReview(ctx, docId, decisions);
    const saved = summary.created + summary.merged;
    const joined = summary.combined ? ` (${summary.combined} follow-up${summary.combined === 1 ? "" : "s"} combined into ${summary.combined === 1 ? "its question" : "their questions"})` : "";
    logSourceActivity(db, docId, (title) => `Saved ${saved} ${saved === 1 ? "question" : "questions"} from ${title} to the bank${joined}`);
  } catch (err) {
    redirect(`/sources/${docId}?error=${encodeURIComponent(friendlyError(err))}`);
  }
  // The review form's ticks for the steps that need reviewed questions.
  const ticked = extractOptionsFromForm(form);
  if (ticked) {
    const stored = db.select({ plan: sourceDocuments.extractPlan }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()?.plan;
    saveExtractPicks(db, docId, withReviewPicks(stored?.picks ?? [], ticked));
  }
  const href = `/sources/${docId}`;
  if (hasFollowUps(db, docId, "review")) {
    const client = await claudeClient();
    if (!client) redirect(`${href}?saved=1&error=NO_API_KEY`);
    startBackgroundRun(
      ctx,
      { feature: "prep-questions", key: `extract-follow-ups:${docId}`, label: `After review: ${documentLabel(db, docId)}`, href },
      async () => {
        const done = await runFollowUps(db, client, docId, "review");
        return { message: `${followUpSummary(done)}.`, failed: done.some((r) => !r.ok) };
      },
    );
  }
  redirect(`${href}?saved=1`);
}

// ── Grading ─────────────────────────────────────────────────────────────────

/** Reads a methodology from untrusted input, falling back to classic. */
function methodologyOf(value: unknown): Methodology {
  const parsed = z.enum(METHODOLOGIES).safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_METHODOLOGY;
}

const methodQuery = (m: Methodology) => (m === DEFAULT_METHODOLOGY ? "" : `method=${m}`);
const withQuery = (path: string, ...parts: string[]) => {
  const q = parts.filter(Boolean).join("&");
  return q ? `${path}?${q}` : path;
};

export async function saveGradeAction(attemptId: string, methodologyInput: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const methodology = methodologyOf(methodologyInput);
  const grades: Record<string, number> = {};
  for (const [key, value] of form.entries()) {
    if (key.startsWith("dim_") && typeof value === "string" && value) grades[key.slice(4)] = Number(value);
  }
  try {
    saveHumanGrade(ctx.database.db, rubrics(), attemptId, grades, methodology);
  } catch (err) {
    redirect(withQuery(`/grading/${attemptId}`, methodQuery(methodology), `error=${encodeURIComponent(friendlyError(err))}`));
  }
  const graded = listGradable(ctx.database.db, methodology).find((g) => g.attemptId === attemptId);
  // Once the grade is saved, show it beside Claude's score when there is one.
  if (graded?.modelScores) redirect(withQuery(`/grading/${attemptId}`, methodQuery(methodology), "saved=1"));
  const next = nextToGrade(listGradable(ctx.database.db, methodology), attemptId);
  redirect(withQuery(next ? `/grading/${next.attemptId}` : "/grading", methodQuery(methodology)));
}

/** Opens the next answer to grade blind, or the Grading page when none is left. */
export async function nextGradeAction(attemptId: string, methodologyInput: string): Promise<void> {
  const ctx = await requireUnlocked();
  const methodology = methodologyOf(methodologyInput);
  const next = nextToGrade(listGradable(ctx.database.db, methodology), attemptId);
  redirect(withQuery(next ? `/grading/${next.attemptId}` : "/grading", methodQuery(methodology)));
}

// ── Review Claude's scores ──────────────────────────────────────────────────

/** Scores every imported interview answer Claude has not scored yet, in the background. */
export async function scoreAllAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  const href = "/grading/review";
  if (!client) redirect(withQuery(href, "error=NO_API_KEY"));
  const count = listUnscored(ctx.database.db).length;
  if (count === 0) redirect(href);
  startBackgroundRun(ctx, { feature: "score-answer", key: "score-all", label: `Score ${count} answer${count === 1 ? "" : "s"}`, href }, async () => {
    const { scored, failed } = await scoreAllUnscored(ctx, client, rubrics());
    const failNote = failed ? ` ${failed} could not be scored; press Score all again to retry them.` : "";
    return { message: `Claude scored ${scored} answer${scored === 1 ? "" : "s"}. Review them on Review scores.${failNote}` };
  });
  redirect(href);
}

/**
 * Saves a review of Claude's score. "agree" keeps Claude's score on every
 * dimension the user didn't change; "save" is the same with the user's notes.
 * Both move on to the next answer waiting.
 */
export async function saveScoreReviewAction(attemptId: string, methodologyInput: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const methodology = methodologyOf(methodologyInput);
  const scores: Record<string, number> = {};
  const notes: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value !== "string") continue;
    if (key.startsWith("dim_") && value) scores[key.slice(4)] = Number(value);
    else if (key.startsWith("note_")) notes[key.slice(5)] = value;
  }
  try {
    saveScoreReview(ctx.database.db, attemptId, { scores, notes }, methodology);
  } catch (err) {
    redirect(withQuery(`/grading/review/${attemptId}`, methodQuery(methodology), `error=${encodeURIComponent(friendlyError(err))}`));
  }
  const next = nextToReview(listReviewable(ctx.database.db, methodology), attemptId);
  redirect(withQuery(next ? `/grading/review/${next.attemptId}` : "/grading/review", methodQuery(methodology), next ? "" : "done=1"));
}

/** Clears a review, so the answer waits again and can be graded blind. */
export async function clearScoreReviewAction(attemptId: string, methodologyInput: string): Promise<void> {
  const ctx = await requireUnlocked();
  const methodology = methodologyOf(methodologyInput);
  deleteScoreReview(ctx.database.db, attemptId, methodology);
  redirect(withQuery(`/grading/review/${attemptId}`, methodQuery(methodology)));
}

/** Starts "Clean up with AI" on a scored answer, in the methodology picked on the page. */
export async function cleanUpAnswerAction(attemptId: string, reviewMethodInput: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const reviewMethod = methodologyOf(reviewMethodInput);
  const cleanMethod = methodologyOf(form.get("clean"));
  const query = [methodQuery(reviewMethod), `clean=${cleanMethod}`];
  const href = withQuery(`/grading/review/${attemptId}`, ...query);
  const client = await claudeClient();
  if (!client) redirect(withQuery(`/grading/review/${attemptId}`, ...query, "error=NO_API_KEY"));
  startBackgroundRun(
    ctx,
    { feature: "clean-answer", key: `clean-answer:${attemptId}:${cleanMethod}`, label: "Clean up an answer", href },
    async () => {
      const cleanup = await runCleanup(ctx.database.db, client, rubrics(), attemptId, cleanMethod);
      const gaps = cleanup.sentences.filter((s) => s.source === "gap").length;
      return { message: `Your cleaned-up answer is ready${gaps ? `, with ${gaps} ${gaps === 1 ? "gap" : "gaps"} for you to fill` : ""}.`, href: `${href}#cleanup` };
    },
  );
  redirect(`${href}#cleanup`);
}

/** Saves a cleaned-up answer as the draft best answer for its question and methodology. */
export async function saveCleanupAction(attemptId: string, reviewMethodInput: string, cleanMethodInput: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const reviewMethod = methodologyOf(reviewMethodInput);
  const cleanMethod = methodologyOf(cleanMethodInput);
  let entryId: string;
  try {
    entryId = saveCleanupToLibrary(ctx.database.db, attemptId, cleanMethod, { replace: form.get("replace") === "on" });
  } catch (err) {
    redirect(withQuery(`/grading/review/${attemptId}`, methodQuery(reviewMethod), `clean=${cleanMethod}`, `error=${encodeURIComponent(friendlyError(err))}`));
  }
  redirect(`/library/${entryId}?saved=1`);
}

// ── Rubrics ─────────────────────────────────────────────────────────────────

const rubricHref = (id: string, version?: number) => `/rubrics?r=${encodeURIComponent(id)}${version ? `&v=${version}` : ""}`;

/** Saves your version of a rubric from the edit form, then opens it. */
export async function saveUserRubricAction(rubricId: string, fromVersion: number, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const installed = rubrics();
  const from = installed.find((r) => r.id === rubricId && r.version === fromVersion);
  const editHref = `/rubrics/edit?r=${encodeURIComponent(rubricId)}&from=${fromVersion}`;
  if (!from) redirect(`${editHref}&error=${encodeURIComponent("That rubric version is not installed")}`);
  const text = (name: string) => String(form.get(name) ?? "");
  const int = (name: string) => Math.round(Number(form.get(name) ?? NaN));
  let savedVersion = 0;
  try {
    const edit = rubricEditSchema.parse({
      description: text("description"),
      dimensions: from.dimensions.map((d) => ({
        key: d.key,
        name: text(`name_${d.key}`),
        weightPercent: int(`weight_${d.key}`),
        anchors: { "1": text(`a1_${d.key}`), "3": text(`a3_${d.key}`), "5": text(`a5_${d.key}`) },
        gate: form.get(`gate_${d.key}`) === "on",
      })),
      redFlags: text("redFlags").split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
      target: {
        durationSeconds: { min: int("durMin"), max: int("durMax") },
        wordsPerMinute: { min: int("wpmMin"), max: int("wpmMax") },
        maxFillersPerMinute: Number(form.get("fillers") ?? NaN),
      },
      note: text("note") || undefined,
    });
    savedVersion = createUserRubric(ctx.database.db, installed, from, edit).version;
  } catch (err) {
    const message = err instanceof z.ZodError ? (err.issues[0]?.message ?? "Check the form") : friendlyError(err);
    redirect(`${editHref}&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/rubrics");
  redirect(`${rubricHref(rubricId, savedVersion)}&saved=1`);
}

/** Deletes one of your rubric versions that nothing was scored, graded or reviewed under. */
export async function deleteUserRubricAction(rubricId: string, version: number): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deleteUserRubric(ctx.database.db, rubricId, version);
  } catch (err) {
    redirect(`${rubricHref(rubricId, version)}&error=${encodeURIComponent(friendlyError(err))}`);
  }
  revalidatePath("/rubrics");
  redirect(`${rubricHref(rubricId)}&deleted=1`);
}

export async function calibrateAction(methodologyInput: string): Promise<void> {
  const ctx = await requireUnlocked();
  const methodology = methodologyOf(methodologyInput);
  const client = await claudeClient();
  const href = withQuery("/grading", methodQuery(methodology));
  if (!client) redirect(withQuery("/grading", methodQuery(methodology), "error=NO_API_KEY"));
  startBackgroundRun(ctx, { feature: "score-answer", key: `calibrate:${methodology}`, label: "Scorer agreement check", href }, async () => {
    await runCalibration(ctx, client, rubrics(), methodology);
    return { message: "Claude scored your graded answers. The agreement is on Check the scorer." };
  });
  redirect(href);
}

// ── Profile facts ───────────────────────────────────────────────────────────

export async function importProfileAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await requireUnlocked();
  // LinkedIn has its own import (importLinkedInAction); this form takes CVs only.
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };
  if (file.size > MAX_UPLOAD_BYTES) return { error: "That file is over 20 MB." };
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".zip")) return { error: "Upload your CV as .docx, .pdf, .md or .txt. Use Import from LinkedIn for a LinkedIn ZIP." };
  try {
    const original = Buffer.from(await file.arrayBuffer());
    const { text } = await extractDocumentText(original, file.name);
    await addCv(ctx, { fileName: file.name, original, text, title: str(form, "title") });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  redirect("/profile?cv_uploaded=1#cv");
}

export interface LinkedInImportState {
  error?: string;
}

/**
 * Imports a LinkedIn data export ZIP or "Save to PDF" profile into Profile
 * facts, unverified. The ZIP is read on this computer; its job descriptions and
 * About section go to Claude only when the user ticks the box. The PDF always
 * needs Claude.
 */
export async function importLinkedInAction(_prev: LinkedInImportState, form: FormData): Promise<LinkedInImportState> {
  const ctx = await requireUnlocked();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose your LinkedIn ZIP or PDF." };
  if (file.size > MAX_UPLOAD_BYTES) {
    return { error: "That file is over 20 MB. On LinkedIn, request only the profile data rather than the larger archive." };
  }
  const lower = file.name.toLowerCase();
  const isZip = lower.endsWith(".zip");
  if (!isZip && !lower.endsWith(".pdf")) return { error: "Choose the .zip from Get a copy of your data, or the .pdf from Save to PDF." };
  const useClaude = str(form, "useClaude") === "on";
  const client = isZip && !useClaude ? null : await claudeClient();
  if (!isZip && !client) return { error: "Reading the PDF needs your Claude API key. The ZIP works without it." };
  const data = Buffer.from(await file.arrayBuffer());
  const run = async () => {
    let result;
    if (isZip) result = await importLinkedInExport(ctx, { fileName: file.name, data: new Uint8Array(data) }, client);
    else if (client) result = await importLinkedInPdf(ctx, { fileName: file.name, data }, client);
    else throw new Error("Reading the PDF needs your Claude API key. The ZIP works without it.");
    const query = `li_added=${result.added}&li_skipped=${result.skipped}&li_similar=${result.similar}${result.claudeFailed ? "&li_claude=failed" : ""}${useClaude && isZip && !client ? "&li_claude=nokey" : ""}`;
    return { result, href: `/profile?${query}#facts` };
  };
  // Without Claude the ZIP is read locally in a moment: no background run needed.
  if (!client) {
    let to: string;
    try {
      to = (await run()).href;
    } catch (err) {
      return { error: friendlyError(err) };
    }
    redirect(to);
  }
  startBackgroundRun(ctx, { feature: "extract-facts", key: "linkedin-import", label: "LinkedIn import", href: "/profile#facts" }, async () => {
    const { result, href } = await run();
    return { message: `${result.added} new ${result.added === 1 ? "fact" : "facts"} to verify, ${result.skipped} already in your profile.`, href };
  });
  redirect("/profile#facts");
}

export async function extractFactsAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect("/profile?error=NO_API_KEY");
  startBackgroundRun(
    ctx,
    { feature: "extract-facts", key: `extract-facts:${docId}`, label: `Profile facts: ${documentLabel(ctx.database.db, docId)}`, href: "/profile#facts" },
    async () => {
      const outcome = await runFactExtraction(ctx, client, docId);
      return outcome.ok
        ? { message: `${outcome.added} new ${outcome.added === 1 ? "fact" : "facts"} to verify.`, href: `/profile?cv_added=${outcome.added}&cv_same=${outcome.same}&cv_similar=${outcome.similar}#facts` }
        : { failed: true, message: friendlyError(outcome.code), href: `/profile?error=${encodeURIComponent(outcome.code)}` };
    },
  );
  redirect("/profile#facts");
}

export async function saveFactAction(factId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const intent = str(form, "intent");
  try {
    if (intent === "delete") deleteFact(ctx.database.db, factId);
    else {
      const type = z.enum(FACT_TYPES).safeParse(str(form, "type"));
      updateFact(ctx.database.db, factId, {
        text: str(form, "text"),
        type: type.success ? type.data : "other",
        verified: intent === "verify",
      });
    }
  } catch (err) {
    redirect(`/profile?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect("/profile");
}

export async function addFactAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const parsed = factEditSchema.safeParse({ text: str(form, "text"), type: str(form, "type") });
  if (!parsed.success) redirect(`/profile?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid fact")}`);
  addFact(ctx.database.db, parsed.data);
  redirect("/profile");
}

/** Verifies the facts ticked on the Profile page. The form only submits after the user confirms. */
export async function verifyFactsAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const ids = form.getAll("factId").filter((v): v is string => typeof v === "string");
  let count = 0;
  let held = 0;
  try {
    held = heldFactIds(ctx.database.db, ids.slice(0, 1000)).size;
    count = verifyFacts(ctx.database.db, ids);
  } catch (err) {
    redirect(`/profile?error=${encodeURIComponent(friendlyError(err))}#facts`);
  }
  redirect(`/profile?verified=${count}${held ? `&held=${held}` : ""}#facts`);
}

/** Deletes the facts ticked on the Profile page. The form only submits after the user confirms. */
export async function deleteFactsAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const ids = form.getAll("factId").filter((v): v is string => typeof v === "string");
  let count = 0;
  try {
    count = deleteFacts(ctx.database.db, ids);
  } catch (err) {
    redirect(`/profile?error=${encodeURIComponent(friendlyError(err))}#facts`);
  }
  redirect(`/profile?deleted=${count}#facts`);
}

export async function verifyAllAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const count = verifyAllFrom(ctx.database.db, docId);
  redirect(`/profile?verified=${count}#facts`);
}

/** The user's decision on a fact flagged as similar to another: keep the older one, take the new wording, or keep both. */
export async function resolveSimilarFactAction(factId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const choice = z.enum(SIMILAR_CHOICES).safeParse(str(form, "choice"));
  if (!choice.success) redirect("/profile?error=Choose what to do with the similar fact#similar");
  try {
    resolveSimilarFact(ctx.database.db, factId, choice.data);
  } catch (err) {
    redirect(`/profile?error=${encodeURIComponent(friendlyError(err))}#similar`);
  }
  redirect(`/profile?resolved=${choice.data}#similar`);
}

/**
 * The optional Claude pass over saved facts: catches the same claim worded
 * differently, which the local check misses. Sends each fact's type and text.
 */
export async function flagSimilarFactsWithClaudeAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect("/profile?error=NO_API_KEY#similar");
  startBackgroundRun(ctx, { feature: "similar-facts", key: "similar-facts", label: "Similar facts check", href: "/profile#similar" }, async () => {
    const flagged = await flagSimilarFactsWithClaude(ctx.database.db, client);
    return { message: `${flagged} ${flagged === 1 ? "pair" : "pairs"} flagged as look-alikes.`, href: `/profile?checked=${flagged}&by=claude#similar` };
  });
  redirect("/profile#similar");
}

export interface TypedFactMatch {
  id: string;
  text: string;
  type: string;
  verified: boolean;
  score: number;
  level: "same" | "similar";
}

/** Facts like the one being typed into "Add a fact yourself", for the form to show before it is added. */
export async function similarFactsForTextAction(type: string, text: string): Promise<TypedFactMatch[]> {
  const ctx = await requireUnlocked();
  const t = z.enum(FACT_TYPES).safeParse(type);
  if (!t.success || typeof text !== "string") return [];
  return similarToTyped(ctx.database.db, { type: t.data, text: text.slice(0, 1000) });
}

/**
 * From "Add a fact yourself": puts the typed wording on an existing fact that
 * looks like it, instead of adding another. The user typed it, so the fact is
 * verified; answers citing it are flagged for a re-read when the wording changes.
 */
export async function applyTypedWordingAction(factId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const type = z.enum(FACT_TYPES).safeParse(str(form, "type"));
    updateFact(ctx.database.db, factId, { text: str(form, "text"), type: type.success ? type.data : "other", verified: true });
  } catch (err) {
    redirect(`/profile?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect("/profile?reworded=1#facts");
}

/** Looks through facts already saved for ones that repeat or resemble an older fact, and flags them. */
export async function flagSimilarFactsAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const flagged = flagSimilarFacts(ctx.database.db);
  redirect(`/profile?checked=${flagged}#similar`);
}
