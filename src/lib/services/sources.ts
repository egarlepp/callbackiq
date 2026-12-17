import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import { companies, encryptedFiles, EXTRACT_OPTIONS, roles, SOURCE_FORMATS, SOURCE_KINDS, sourceDocuments } from "../db/schema";

import { fileUnderInterview, interviewerHints, newInterviewSchema, panelSchema } from "./interview-link";

export const IMPORT_EXTENSIONS = [".txt", ".md", ".markdown", ".docx", ".pdf"] as const;
/** Limit on the extracted text. Uploaded files may be larger (PDFs carry fonts and images). */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
};
const FORMAT_BY_EXT: Record<string, (typeof SOURCE_FORMATS)[number]> = {
  ".txt": "text",
  ".md": "markdown",
  ".markdown": "markdown",
  ".docx": "docx",
  ".pdf": "pdf",
  ".zip": "linkedin_zip",
};
const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

export const importInputSchema = z.object({
  title: z.string().trim().min(1, "Give the source a title").max(200),
  kind: z.enum(["transcript", "notes"]),
  text: z.string().trim().min(20, "The source text is empty or too short").max(MAX_IMPORT_BYTES),
  fileName: z.string().trim().max(255).nullable(),
  /** The job this belongs to. When set, the job's company and title win over the free-text fields. */
  roleId: z.string().trim().min(1).max(64).nullable().default(null),
  /** The interview round it is from; must belong to the job in roleId. */
  roundId: z.string().trim().min(1).max(64).nullable().default(null),
  company: z.string().trim().max(120).nullable().default(null),
  role: z.string().trim().max(120).nullable().default(null),
  interviewDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker")
    .nullable(),
  /** Names typed as hints for extraction; the panel's names are added to them. */
  interviewers: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  /** A new interview to add to the job and file this under, instead of roundId. */
  newRound: newInterviewSchema.nullable().default(null),
  /** Who interviewed: added to the interview's panel when there is one, and always used as hints. */
  panel: panelSchema.default([]),
  /** Steps picked on the Import page to run with extraction later; kept only when it is tied to an interview. */
  extractPicks: z.array(z.enum(EXTRACT_OPTIONS)).nullable().default(null),
  consentConfirmed: z.literal(true, { error: "Confirm you may use this transcript" }),
});
export type ImportInput = z.input<typeof importInputSchema>;

export class JobLinkError extends Error {
  constructor() {
    super("That job no longer exists. Pick another job or add it again.");
    this.name = "JobLinkError";
  }
}

/**
 * Where imported content is filed: the picked job (and its company), or,
 * for older callers, a company and role found or created by name.
 */
export function resolveJobLink(
  db: DbExecutor,
  link: { roleId?: string | null; company?: string | null; role?: string | null },
): { companyId: string | null; roleId: string | null } {
  if (link.roleId) {
    const row = db.select({ companyId: roles.companyId }).from(roles).where(eq(roles.id, link.roleId)).get();
    if (!row) throw new JobLinkError();
    return { companyId: row.companyId, roleId: link.roleId };
  }
  const companyId = upsertCompany(db, link.company ?? null);
  return { companyId, roleId: upsertRole(db, companyId, link.role ?? null) };
}

export function upsertCompany(db: DbExecutor, name: string | null): string | null {
  if (!name) return null;
  const existing = db.select({ id: companies.id }).from(companies).where(eq(companies.name, name)).get();
  if (existing) return existing.id;
  return db.insert(companies).values({ name }).returning({ id: companies.id }).get().id;
}

export function upsertRole(db: DbExecutor, companyId: string | null, title: string | null): string | null {
  if (!title) return null;
  const where = and(eq(roles.title, title), companyId ? eq(roles.companyId, companyId) : isNull(roles.companyId));
  const existing = db.select({ id: roles.id }).from(roles).where(where).get();
  if (existing) return existing.id;
  return db.insert(roles).values({ companyId, title }).returning({ id: roles.id }).get().id;
}

/**
 * Stores the original file encrypted on disk and the text in the encrypted
 * database. Nothing is sent anywhere until the user asks for extraction.
 */
export async function importSource(ctx: UnlockedContext, input: ImportInput, original?: Buffer): Promise<string> {
  const data = importInputSchema.parse(input);
  const bytes = original ?? Buffer.from(data.text, "utf8");
  const stored = await ctx.files.put(bytes);
  const { db } = ctx.database;
  try {
    return db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: data.fileName ?? `${data.title}.txt`,
          mimeType: MIME_BY_EXT[extOf(data.fileName ?? ".txt")] ?? "application/octet-stream",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      const { companyId, roleId } = resolveJobLink(tx, data);
      const interview = fileUnderInterview(tx, { roleId, companyId }, data);
      return tx
        .insert(sourceDocuments)
        .values({
          kind: data.kind,
          format: data.fileName ? (FORMAT_BY_EXT[extOf(data.fileName)] ?? "text") : "pasted",
          title: data.title,
          fileId: stored.id,
          parsedText: data.text,
          status: "pending",
          companyId,
          roleId,
          roundId: interview.roundId,
          interviewDate: data.interviewDate ?? interview.date,
          consentConfirmed: data.consentConfirmed,
          interviewerHints: interviewerHints(data.interviewers, data.panel),
          extractPlan: interview.roundId && data.extractPicks ? { picks: data.extractPicks, results: [] } : null,
        })
        .returning({ id: sourceDocuments.id })
        .get().id;
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}

export interface SourceSummary {
  id: string;
  title: string;
  kind: string;
  /** "audio" for a recording; the file type otherwise. */
  format: string;
  status: string;
  companyId: string | null;
  company: string | null;
  roleId: string | null;
  role: string | null;
  /** The interview on the job this transcript is attached to, if any. */
  roundId: string | null;
  interviewDate: string | null;
  createdAt: Date;
}

export function listSources(
  db: AppDatabase,
  kinds: readonly (typeof SOURCE_KINDS)[number][] = ["transcript", "notes"],
): SourceSummary[] {
  return db
    .select({
      id: sourceDocuments.id,
      title: sourceDocuments.title,
      kind: sourceDocuments.kind,
      format: sourceDocuments.format,
      status: sourceDocuments.status,
      companyId: sourceDocuments.companyId,
      company: companies.name,
      roleId: sourceDocuments.roleId,
      role: roles.title,
      roundId: sourceDocuments.roundId,
      interviewDate: sourceDocuments.interviewDate,
      createdAt: sourceDocuments.createdAt,
    })
    .from(sourceDocuments)
    .leftJoin(companies, eq(sourceDocuments.companyId, companies.id))
    .leftJoin(roles, eq(sourceDocuments.roleId, roles.id))
    .where(inArray(sourceDocuments.kind, [...kinds]))
    .orderBy(desc(sourceDocuments.createdAt))
    .all();
}

export function getSource(db: AppDatabase, id: string) {
  return (
    db
      .select({
        doc: sourceDocuments,
        company: companies.name,
        role: roles.title,
      })
      .from(sourceDocuments)
      .leftJoin(companies, eq(sourceDocuments.companyId, companies.id))
      .leftJoin(roles, eq(sourceDocuments.roleId, roles.id))
      .where(eq(sourceDocuments.id, id))
      .get() ?? null
  );
}

export interface StoredDocumentInput {
  kind: "cv" | "linkedin" | "web_profile";
  title: string;
  fileName: string;
  original: Buffer;
  text: string;
}

/** Stores a CV or LinkedIn export: the original file encrypted on disk, its text in the encrypted database. */
export async function storeProfileDocument(ctx: UnlockedContext, input: StoredDocumentInput): Promise<string> {
  if (input.text.trim().length < 20) throw new Error("No readable text found in that file");
  if (Buffer.byteLength(input.text, "utf8") > MAX_IMPORT_BYTES) throw new Error("That document has too much text");
  const stored = await ctx.files.put(input.original);
  const { db } = ctx.database;
  try {
    return db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({
          id: stored.id,
          originalName: input.fileName,
          mimeType: MIME_BY_EXT[extOf(input.fileName)] ?? "application/octet-stream",
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        })
        .run();
      return tx
        .insert(sourceDocuments)
        .values({
          kind: input.kind,
          format: FORMAT_BY_EXT[extOf(input.fileName)] ?? "text",
          title: input.title,
          fileId: stored.id,
          parsedText: input.text,
          status: "pending",
          consentConfirmed: true,
        })
        .returning({ id: sourceDocuments.id })
        .get().id;
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
}
