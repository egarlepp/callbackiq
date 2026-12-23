import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { analyzeJob, type BankQuestionRef } from "../ai/analyze-job";
import { AiError, type ClaudeClient } from "../ai/client";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  answerLibrary,
  companies,
  encryptedFiles,
  METHODOLOGIES,
  questions,
  questionStats,
  roleQuestionTargets,
  roles,
  sourceDocuments,
  type JobAnalysis,
  type JobCompetency,
  type LibraryStatus,
  type Methodology,
  type QuestionCategory,
} from "../db/schema";
import { looksLikeMarkdown, postingFormatOf, postingToMarkdown } from "../ingest/posting-markdown";
import { parseCompetencyMarkdown } from "../jobs/competency-markdown";
import { postingFileName } from "../jobs/posting";
import { deleteSource } from "./source-delete";
import { MAX_IMPORT_BYTES, upsertCompany, upsertRole } from "./sources";

/*
 * Job-description targeting: store a job description against a role, have
 * Claude pull out the competencies and rate the bank against them, then use
 * that to pick practice questions and show how well the role is covered.
 */

export type TargetingErrorCode = "ROLE_NOT_FOUND" | "NO_JOB_DESCRIPTION" | "BAD_COMPETENCIES";

const MESSAGES: Record<TargetingErrorCode, string> = {
  ROLE_NOT_FOUND: "That role no longer exists.",
  NO_JOB_DESCRIPTION: "Add a job description to this role first.",
  BAD_COMPETENCIES: "The competencies couldn't be read.",
};

export class TargetingError extends Error {
  readonly code: TargetingErrorCode;
  constructor(code: TargetingErrorCode, message?: string) {
    super(message ?? MESSAGES[code]);
    this.name = "TargetingError";
    this.code = code;
  }
}

// ── Import ──────────────────────────────────────────────────────────────────

export const jobDescriptionInputSchema = z.object({
  role: z.string().trim().min(1, "Give the role a title").max(120),
  company: z.string().trim().max(120).nullable(),
  text: z.string().trim().min(50, "The job description is empty or too short").max(MAX_IMPORT_BYTES),
  fileName: z.string().trim().max(255).nullable(),
});
export type JobDescriptionInput = z.infer<typeof jobDescriptionInputSchema>;

const MIME_BY_EXT: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf",
};
const FORMAT_BY_EXT: Record<string, "text" | "markdown" | "docx" | "pdf"> = {
  ".txt": "text",
  ".md": "markdown",
  ".markdown": "markdown",
  ".docx": "docx",
  ".pdf": "pdf",
};
const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

/**
 * Stores a job description encrypted and attaches it to the role (created if
 * new, so questions already tagged with that role count towards it). Returns
 * the role id. Nothing is sent anywhere until the user asks for analysis.
 */
export async function importJobDescription(ctx: UnlockedContext, input: JobDescriptionInput, original?: Buffer): Promise<string> {
  const data = jobDescriptionInputSchema.parse(input);
  return storeJobDescription(ctx, data, original, (tx) => {
    const companyId = upsertCompany(tx, data.company);
    const roleId = upsertRole(tx, companyId, data.role);
    if (!roleId) throw new TargetingError("ROLE_NOT_FOUND");
    return { roleId, companyId };
  });
}

export const attachJobDescriptionSchema = jobDescriptionInputSchema.pick({ text: true, fileName: true });

/**
 * Stores a job description for a role that already exists, such as a job
 * project. One attached before is replaced: it and its file are deleted,
 * unless another role uses it. Returns the role id.
 */
export async function attachJobDescription(
  ctx: UnlockedContext,
  roleId: string,
  input: z.infer<typeof attachJobDescriptionSchema>,
  original?: Buffer,
): Promise<string> {
  const data = attachJobDescriptionSchema.parse(input);
  const row = ctx.database.db
    .select({ title: roles.title, companyId: roles.companyId, company: companies.name, oldDocId: roles.jobDescriptionDocId })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!row) throw new TargetingError("ROLE_NOT_FOUND");
  await storeJobDescription(ctx, { ...data, role: row.title, company: row.company }, original, () => ({ roleId, companyId: row.companyId }));
  if (row.oldDocId) await dropUnusedPosting(ctx, row.oldDocId);
  return roleId;
}

/** Takes the job description off a role and deletes it with its file. The competencies read from it stay until the next one is analyzed. */
export async function removeJobDescription(ctx: UnlockedContext, roleId: string): Promise<void> {
  const { db } = ctx.database;
  const row = db.select({ docId: roles.jobDescriptionDocId }).from(roles).where(eq(roles.id, roleId)).get();
  if (!row) throw new TargetingError("ROLE_NOT_FOUND");
  if (!row.docId) return;
  db.update(roles).set({ jobDescriptionDocId: null }).where(eq(roles.id, roleId)).run();
  await dropUnusedPosting(ctx, row.docId);
}

async function dropUnusedPosting(ctx: UnlockedContext, docId: string): Promise<void> {
  const { db } = ctx.database;
  const used = db.select({ id: roles.id }).from(roles).where(eq(roles.jobDescriptionDocId, docId)).get();
  const doc = db.select({ kind: sourceDocuments.kind }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!used && doc?.kind === "job_description") await deleteSource(ctx, docId, "import");
}

async function storeJobDescription(
  ctx: UnlockedContext,
  data: JobDescriptionInput,
  original: Buffer | undefined,
  resolveRole: (tx: DbExecutor) => { roleId: string; companyId: string | null },
): Promise<string> {
  // Organized as Markdown here, on this machine: Word and PDF keep their own structure, text gets headings and bullets.
  const markdown = await postingToMarkdown(data.text, data.fileName, original);
  const stored = await ctx.files.put(original ?? Buffer.from(data.text, "utf8"));
  const { db } = ctx.database;
  try {
    return db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: data.fileName ?? "job-description.txt",
          mimeType: MIME_BY_EXT[extOf(data.fileName ?? ".txt")] ?? "application/octet-stream",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      const { roleId, companyId } = resolveRole(tx);
      const docId = tx
        .insert(sourceDocuments)
        .values({
          kind: "job_description",
          format: data.fileName ? (FORMAT_BY_EXT[extOf(data.fileName)] ?? "text") : "pasted",
          title: data.company ? `${data.role} at ${data.company}` : data.role,
          fileId: stored.id,
          parsedText: markdown,
          status: "pending",
          companyId,
          roleId,
          consentConfirmed: true,
        })
        .returning({ id: sourceDocuments.id })
        .get().id;
      tx.update(roles).set({ jobDescriptionDocId: docId }).where(eq(roles.id, roleId)).run();
      return roleId;
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}

// ── The posting as Markdown ─────────────────────────────────────────────────

function jobDescriptionRow(db: AppDatabase, roleId: string) {
  return db
    .select({
      docId: sourceDocuments.id,
      text: sourceDocuments.parsedText,
      fileId: sourceDocuments.fileId,
      fileName: encryptedFiles.originalName,
      format: sourceDocuments.format,
      role: roles.title,
      company: companies.name,
    })
    .from(roles)
    .innerJoin(sourceDocuments, eq(roles.jobDescriptionDocId, sourceDocuments.id))
    .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
}

/** The job's description as a Markdown download: its text and a file name built from the company and job. */
export function jobDescriptionMarkdown(db: AppDatabase, roleId: string): { markdown: string; fileName: string } | null {
  const row = jobDescriptionRow(db, roleId);
  if (!row?.text) return null;
  return { markdown: row.text, fileName: postingFileName(row.company, row.role) };
}

/** True when a stored posting is still the flat text from before postings were organized as Markdown. */
export function postingNeedsOrganizing(text: string | null): boolean {
  return Boolean(text && text.trim() && !looksLikeMarkdown(text));
}

/**
 * Organizes a job description stored before postings were kept as Markdown:
 * Word, PDF and Markdown files are read again from the encrypted original,
 * anything else is organized from its text. The wording stays the same, so
 * the analysis and its evidence still apply. Returns whether anything changed.
 */
export async function organizeJobDescription(ctx: UnlockedContext, roleId: string): Promise<boolean> {
  const { db } = ctx.database;
  const row = jobDescriptionRow(db, roleId);
  if (!row?.text) throw new TargetingError("NO_JOB_DESCRIPTION");
  const fileName = row.format === "pasted" ? null : row.fileName;
  const original = row.fileId && postingFormatOf(fileName) !== "text" ? await ctx.files.read(row.fileId).catch(() => undefined) : undefined;
  const markdown = await postingToMarkdown(row.text, fileName, original);
  if (markdown.trim() === row.text.trim()) return false;
  db.update(sourceDocuments).set({ parsedText: markdown }).where(eq(sourceDocuments.id, row.docId)).run();
  return true;
}

// ── Analysis ────────────────────────────────────────────────────────────────

export type AnalysisOutcome = { ok: true; competencies: number; relevant: number; predicted: number } | { ok: false; code: string };

/** Bank questions as the analysis sees them: canonical questions only, oldest first. */
export function bankRefs(db: AppDatabase): BankQuestionRef[] {
  return db
    .select({ id: questions.id, text: questions.text, category: questions.category, competencies: questions.competencies })
    .from(questions)
    .where(and(isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .orderBy(asc(questions.createdAt))
    .all();
}

/**
 * Sends the role's job description and the bank's questions to Claude, then
 * replaces the role's competencies and question targets. Predicted questions
 * are added to the bank, marked as not asked in a real interview. Questions
 * predicted by an earlier analysis stay in the bank and are rated like any other.
 */
export async function analyzeRole(ctx: UnlockedContext, client: ClaudeClient, roleId: string): Promise<AnalysisOutcome> {
  const { db } = ctx.database;
  const role = db.select().from(roles).where(eq(roles.id, roleId)).get();
  if (!role) return { ok: false, code: "ROLE_NOT_FOUND" };
  const doc = role.jobDescriptionDocId
    ? db.select().from(sourceDocuments).where(eq(sourceDocuments.id, role.jobDescriptionDocId)).get()
    : undefined;
  if (!doc?.parsedText) return { ok: false, code: "NO_JOB_DESCRIPTION" };

  let result;
  try {
    result = await analyzeJob(client, doc.parsedText, bankRefs(db));
  } catch (err) {
    const code = err instanceof AiError ? err.code : "UNEXPECTED";
    db.update(sourceDocuments).set({ status: "failed", errorCode: code }).where(eq(sourceDocuments.id, doc.id)).run();
    return { ok: false, code };
  }

  const now = new Date();
  db.transaction((tx) => {
    tx.update(roles)
      .set({
        competencies: result.analysis.competencies.map((c) => c.name),
        jdAnalysis: result.analysis,
        analyzedAt: now,
        analyzedModel: result.model,
      })
      .where(eq(roles.id, roleId))
      .run();
    tx.delete(roleQuestionTargets).where(eq(roleQuestionTargets.roleId, roleId)).run();
    for (const r of result.relevant) {
      tx.insert(roleQuestionTargets).values({ roleId, questionId: r.questionId, relevance: r.relevance, competencies: r.competencies }).run();
    }
    for (const p of result.predicted) {
      const questionId = tx
        .insert(questions)
        .values({ text: p.question, category: p.category, competencies: p.competencies, isSynthetic: true })
        .returning({ id: questions.id })
        .get().id;
      tx.insert(roleQuestionTargets)
        .values({ roleId, questionId, relevance: 3, competencies: p.competencies, predicted: true })
        .run();
    }
    tx.update(sourceDocuments).set({ status: "reviewed", errorCode: null }).where(eq(sourceDocuments.id, doc.id)).run();
  });
  return { ok: true, competencies: result.analysis.competencies.length, relevant: result.relevant.length, predicted: result.predicted.length };
}

export const competencyListSchema = z
  .array(z.string().trim().min(1).max(80))
  .max(20, "Keep it to 20 competencies or fewer");

/** The user's own edit of the role's competency list. Weights and evidence stay with the names that survive. */
export function updateRoleCompetencies(db: AppDatabase, roleId: string, names: readonly string[]): void {
  const list = [...new Set(competencyListSchema.parse(names.map((n) => n.trim()).filter(Boolean)))];
  const res = db.update(roles).set({ competencies: list }).where(eq(roles.id, roleId)).run();
  if (res.changes === 0) throw new TargetingError("ROLE_NOT_FOUND");
}

/**
 * The user's edit of the competencies as Markdown (see competency-markdown.ts):
 * names, weights and evidence. A competency under "Yours" carries no weight
 * from the analysis. The analysis summary is kept.
 */
export function updateRoleCompetencyMarkdown(db: AppDatabase, roleId: string, markdown: string): void {
  const parsed = parseCompetencyMarkdown(markdown);
  if (!parsed.ok) throw new TargetingError("BAD_COMPETENCIES", parsed.error);
  const role = db.select({ analysis: roles.jdAnalysis }).from(roles).where(eq(roles.id, roleId)).get();
  if (!role) throw new TargetingError("ROLE_NOT_FOUND");
  const list = parsed.competencies;
  const weighted: JobCompetency[] = list.flatMap((c) => (c.weight === null ? [] : [{ name: c.name, weight: c.weight, evidence: c.evidence ?? "" }]));
  const analysis: JobAnalysis | null = role.analysis || weighted.length ? { summary: role.analysis?.summary ?? "", competencies: weighted } : null;
  db.update(roles)
    .set({ competencies: list.map((c) => c.name), jdAnalysis: analysis })
    .where(eq(roles.id, roleId))
    .run();
}

// ── Read models ─────────────────────────────────────────────────────────────

export interface TargetRoleSummary {
  id: string;
  title: string;
  company: string | null;
  analyzedAt: Date | null;
  competencies: number;
  questions: number;
}

/** Roles that have a job description attached, newest analysis first. */
export function listTargetRoles(db: AppDatabase): TargetRoleSummary[] {
  const rows = db
    .select({ id: roles.id, title: roles.title, company: companies.name, analyzedAt: roles.analyzedAt, competencies: roles.competencies })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(isNotNull(roles.jobDescriptionDocId))
    .orderBy(desc(roles.analyzedAt), asc(roles.title))
    .all();
  if (rows.length === 0) return [];
  const counts = new Map<string, number>();
  for (const t of db
    .select({ roleId: roleQuestionTargets.roleId })
    .from(roleQuestionTargets)
    .where(inArray(roleQuestionTargets.roleId, rows.map((r) => r.id)))
    .all()) {
    counts.set(t.roleId, (counts.get(t.roleId) ?? 0) + 1);
  }
  return rows.map((r) => ({ ...r, competencies: r.competencies.length, questions: counts.get(r.id) ?? 0 }));
}

export interface TargetQuestion {
  id: string;
  text: string;
  category: QuestionCategory;
  relevance: number;
  competencies: string[];
  predicted: boolean;
  seenCount: number;
  rollingScore: number | null;
  library: Partial<Record<Methodology, { id: string; status: LibraryStatus; stale: boolean }>>;
}

export interface CompetencyCoverage {
  name: string;
  weight: number | null;
  evidence: string | null;
  questions: number;
  practiced: number;
  /** Mean rolling score of the practiced questions, 0-100. */
  averageScore: number | null;
  /** Questions with a verified, up-to-date best answer, per methodology. */
  verifiedAnswers: Record<Methodology, number>;
}

export interface RoleTargeting {
  role: { id: string; title: string; company: string | null; companyId: string | null; competencies: string[]; analyzedAt: Date | null; analyzedModel: string | null };
  analysis: JobAnalysis | null;
  jobDescription: { id: string; text: string | null; errorCode: string | null; fileId: string | null; fileName: string | null; addedAt: Date } | null;
  questions: TargetQuestion[];
  coverage: CompetencyCoverage[];
}

const norm = (s: string) => s.trim().toLowerCase();

export function getRoleTargeting(db: AppDatabase, roleId: string): RoleTargeting | null {
  const row = db
    .select({ role: roles, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!row) return null;
  const { role } = row;
  const doc = role.jobDescriptionDocId
    ? db
        .select({
          id: sourceDocuments.id,
          text: sourceDocuments.parsedText,
          errorCode: sourceDocuments.errorCode,
          fileId: sourceDocuments.fileId,
          fileName: encryptedFiles.originalName,
          addedAt: sourceDocuments.createdAt,
        })
        .from(sourceDocuments)
        .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
        .where(eq(sourceDocuments.id, role.jobDescriptionDocId))
        .get()
    : undefined;

  const targets = db
    .select({ target: roleQuestionTargets, text: questions.text, category: questions.category, canonicalId: questions.canonicalId })
    .from(roleQuestionTargets)
    .innerJoin(questions, eq(roleQuestionTargets.questionId, questions.id))
    .where(eq(roleQuestionTargets.roleId, roleId))
    .all()
    .filter((t) => t.canonicalId === null);
  const ids = targets.map((t) => t.target.questionId);
  const stats = new Map(
    (ids.length ? db.select().from(questionStats).where(inArray(questionStats.questionId, ids)).all() : []).map((s) => [s.questionId, s]),
  );
  const library = new Map<string, TargetQuestion["library"]>();
  if (ids.length) {
    for (const a of db
      .select({ id: answerLibrary.id, questionId: answerLibrary.questionId, methodology: answerLibrary.methodology, status: answerLibrary.status, stale: answerLibrary.stale })
      .from(answerLibrary)
      .where(inArray(answerLibrary.questionId, ids))
      .all()) {
      const entry = library.get(a.questionId) ?? {};
      entry[a.methodology] = { id: a.id, status: a.status, stale: a.stale };
      library.set(a.questionId, entry);
    }
  }

  const list: TargetQuestion[] = targets
    .map((t) => {
      const s = stats.get(t.target.questionId);
      return {
        id: t.target.questionId,
        text: t.text,
        category: t.category,
        relevance: t.target.relevance,
        competencies: t.target.competencies,
        predicted: t.target.predicted,
        seenCount: s?.seenCount ?? 0,
        rollingScore: s?.rollingScore ?? null,
        library: library.get(t.target.questionId) ?? {},
      };
    })
    .sort((a, b) => b.relevance - a.relevance || a.text.localeCompare(b.text));

  const analysis = role.jdAnalysis ?? null;
  const details = new Map((analysis?.competencies ?? []).map((c) => [norm(c.name), c]));
  const coverage: CompetencyCoverage[] = role.competencies.map((name) => {
    const qs = list.filter((q) => q.competencies.some((c) => norm(c) === norm(name)));
    const practiced = qs.filter((q) => q.seenCount > 0);
    const scores = practiced.map((q) => q.rollingScore).filter((s): s is number => s !== null);
    const verifiedAnswers = Object.fromEntries(
      METHODOLOGIES.map((m) => [m, qs.filter((q) => q.library[m]?.status === "verified" && !q.library[m]?.stale).length]),
    ) as Record<Methodology, number>;
    const d = details.get(norm(name));
    return {
      name,
      weight: d?.weight ?? null,
      evidence: d?.evidence ?? null,
      questions: qs.length,
      practiced: practiced.length,
      averageScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
      verifiedAnswers,
    };
  });

  return {
    role: {
      id: role.id,
      title: role.title,
      company: row.company,
      companyId: role.companyId,
      competencies: role.competencies,
      analyzedAt: role.analyzedAt,
      analyzedModel: role.analyzedModel,
    },
    analysis,
    jobDescription: doc ? { id: doc.id, text: doc.text, errorCode: doc.errorCode, fileId: doc.fileId, fileName: doc.fileName, addedAt: doc.addedAt } : null,
    questions: list,
    coverage,
  };
}

/** Relevance of each targeted question for a role, for the practice picker. */
export function roleRelevance(db: AppDatabase, roleId: string): Map<string, number> {
  return new Map(
    db
      .select({ questionId: roleQuestionTargets.questionId, relevance: roleQuestionTargets.relevance })
      .from(roleQuestionTargets)
      .where(eq(roleQuestionTargets.roleId, roleId))
      .all()
      .map((t) => [t.questionId, t.relevance]),
  );
}
