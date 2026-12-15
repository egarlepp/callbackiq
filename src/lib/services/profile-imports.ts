import { createHash } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import { encryptedFiles, facts, roles, sourceDocuments } from "../db/schema";
import { markStaleForFacts } from "./library";
import { storeProfileDocument } from "./sources";

/*
 * Managing what was imported on the Profile page: delete an import, replace a
 * CV with a newer version, rename a CV, and pick which CV was sent for a job.
 *
 * Facts outlive their import unless the user says otherwise. Deleting or
 * replacing an import asks what to do with the facts it added; the default
 * keeps verified facts (answers may cite them) and deletes the unverified ones.
 */

/** What happens to an import's facts when it is deleted or replaced. */
export const IMPORT_FACT_CHOICES = ["drop_unverified", "keep_all", "drop_all"] as const;
export type ImportFactChoice = (typeof IMPORT_FACT_CHOICES)[number];
export const importFactChoiceSchema = z.enum(IMPORT_FACT_CHOICES);

const IMPORT_MESSAGES = {
  NOT_FOUND: "That import is no longer there. Reload the page.",
  NOT_A_CV: "Only a CV can be used here.",
  SAME_FILE: "That exact file is already uploaded.",
} as const;

export class ProfileImportError extends Error {
  constructor(
    readonly code: keyof typeof IMPORT_MESSAGES,
    message?: string,
  ) {
    super(message ?? IMPORT_MESSAGES[code]);
    this.name = "ProfileImportError";
  }
}

/** Imports the Profile page manages: CVs, LinkedIn imports and interview playbooks. */
const isProfileImport = or(inArray(sourceDocuments.kind, ["cv", "linkedin", "web_profile"]), and(eq(sourceDocuments.kind, "answers"), eq(sourceDocuments.format, "html")));

function profileDoc(db: DbExecutor, docId: string) {
  return db
    .select({ id: sourceDocuments.id, kind: sourceDocuments.kind, title: sourceDocuments.title, fileId: sourceDocuments.fileId })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.id, docId), isProfileImport))
    .get();
}

function cvDoc(db: DbExecutor, docId: string) {
  const doc = profileDoc(db, docId);
  if (!doc) throw new ProfileImportError("NOT_FOUND");
  if (doc.kind !== "cv") throw new ProfileImportError("NOT_A_CV");
  return doc;
}

export interface DeleteImportResult {
  /** Facts deleted with the import. */
  deletedFacts: number;
  /** Facts kept; they no longer point at an import. */
  keptFacts: number;
}

/** The fact ids a choice deletes, and how many it keeps. */
function factsToDrop(db: DbExecutor, docId: string, choice: ImportFactChoice): { drop: string[]; kept: number } {
  const rows = db.select({ id: facts.id, verified: facts.verified }).from(facts).where(eq(facts.sourceDocId, docId)).all();
  const drop = rows.filter((f) => choice === "drop_all" || (choice === "drop_unverified" && !f.verified)).map((f) => f.id);
  return { drop, kept: rows.length - drop.length };
}

/**
 * Deletes the import's record and its encrypted original. Its facts are kept,
 * deleted if unverified, or all deleted, as the user chose; answers citing a
 * deleted fact are flagged for review. Jobs that used a deleted CV lose the
 * link. Questions, answers and lessons a playbook added stay in the bank.
 */
function deleteImportRows(tx: DbExecutor, docId: string, choice: ImportFactChoice): DeleteImportResult & { fileId: string | null } {
  const doc = profileDoc(tx, docId);
  if (!doc) throw new ProfileImportError("NOT_FOUND");
  const { drop, kept } = factsToDrop(tx, docId, choice);
  if (drop.length) {
    markStaleForFacts(tx, drop);
    tx.delete(facts).where(inArray(facts.id, drop)).run();
  }
  // Foreign keys set these to null too; doing it here keeps the intent readable.
  tx.update(facts).set({ sourceDocId: null }).where(eq(facts.sourceDocId, docId)).run();
  tx.update(roles).set({ cvDocId: null }).where(eq(roles.cvDocId, docId)).run();
  tx.delete(sourceDocuments).where(eq(sourceDocuments.id, docId)).run();
  if (doc.fileId) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, doc.fileId)).run();
  return { deletedFacts: drop.length, keptFacts: kept, fileId: doc.fileId };
}

export async function deleteProfileImport(ctx: UnlockedContext, docId: string, choice: ImportFactChoice): Promise<DeleteImportResult> {
  const valid = importFactChoiceSchema.parse(choice);
  const { fileId, ...result } = ctx.database.db.transaction((tx) => deleteImportRows(tx, docId, valid));
  if (fileId) await ctx.files.remove(fileId).catch(() => undefined);
  return result;
}

export interface NewCvFile {
  fileName: string;
  original: Buffer;
  text: string;
  /** The name shown in the app; defaults to the file name without its extension. */
  title?: string | null;
}

const sameFileError = (title: string) => new ProfileImportError("SAME_FILE", `That exact file is already uploaded as "${title}".`);

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The CV already stored with exactly these bytes, if any. */
export function sameCv(db: AppDatabase, original: Buffer): { id: string; title: string } | null {
  return (
    db
      .select({ id: sourceDocuments.id, title: sourceDocuments.title })
      .from(sourceDocuments)
      .innerJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
      .where(and(eq(sourceDocuments.kind, "cv"), eq(encryptedFiles.sha256, sha256(original))))
      .get() ?? null
  );
}

export const cvTitleSchema = z.string().trim().min(1, "Give the CV a name").max(120);

const defaultTitle = (fileName: string) => fileName.replace(/\.[^.]+$/, "").slice(0, 120) || "CV";

/** Stores a new CV, unless the same file is already stored. Returns its id. */
export async function addCv(ctx: UnlockedContext, file: NewCvFile): Promise<string> {
  const same = sameCv(ctx.database.db, file.original);
  if (same) throw sameFileError(same.title);
  const title = file.title?.trim() ? cvTitleSchema.parse(file.title) : defaultTitle(file.fileName);
  return storeProfileDocument(ctx, { kind: "cv", title, fileName: file.fileName, original: file.original, text: file.text });
}

export interface ReplaceCvResult extends DeleteImportResult {
  newDocId: string;
  /** Jobs moved from the old CV to the new one. */
  movedJobs: number;
}

/**
 * Replaces a CV with a newer version: the new file keeps the old one's name,
 * jobs that used the old CV now use the new one, and the old CV is deleted
 * with its facts handled as the user chose. Facts are not extracted here; the
 * new CV starts as "Facts not extracted", and extraction skips facts already
 * in the profile word for word.
 */
export async function replaceCv(ctx: UnlockedContext, oldDocId: string, file: NewCvFile, choice: ImportFactChoice): Promise<ReplaceCvResult> {
  const valid = importFactChoiceSchema.parse(choice);
  const { db } = ctx.database;
  const old = cvDoc(db, oldDocId);
  const same = sameCv(db, file.original);
  if (same) throw sameFileError(same.title);
  const title = file.title?.trim() ? cvTitleSchema.parse(file.title) : old.title;
  const newDocId = await storeProfileDocument(ctx, { kind: "cv", title, fileName: file.fileName, original: file.original, text: file.text });
  const { fileId, ...result } = db.transaction((tx) => {
    const movedJobs = tx.update(roles).set({ cvDocId: newDocId }).where(eq(roles.cvDocId, oldDocId)).run().changes;
    return { ...deleteImportRows(tx, oldDocId, valid), movedJobs };
  });
  if (fileId) await ctx.files.remove(fileId).catch(() => undefined);
  return { ...result, newDocId };
}

/** Renames a CV, such as "CV for SE leader roles". */
export function renameCv(db: AppDatabase, docId: string, title: string): void {
  const valid = cvTitleSchema.parse(title);
  cvDoc(db, docId);
  db.update(sourceDocuments).set({ title: valid }).where(eq(sourceDocuments.id, docId)).run();
}

/** Sets the CV sent for a job, or clears it with null. Only CV imports can be picked. */
export function setJobCv(db: AppDatabase, roleId: string, docId: string | null): void {
  if (docId) cvDoc(db, docId);
  const changed = db.update(roles).set({ cvDocId: docId }).where(eq(roles.id, roleId)).run().changes;
  if (!changed) throw new ProfileImportError("NOT_FOUND");
}

export interface CvOption {
  id: string;
  title: string;
  fileName: string | null;
  createdAt: Date;
}

/** Every CV, newest first, for the job page's picker. */
export function listCvOptions(db: AppDatabase): CvOption[] {
  return db
    .select({ id: sourceDocuments.id, title: sourceDocuments.title, fileName: encryptedFiles.originalName, createdAt: sourceDocuments.createdAt })
    .from(sourceDocuments)
    .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
    .where(eq(sourceDocuments.kind, "cv"))
    .all()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** The encrypted original of a Profile import, for its download link. */
export function importDownload(db: AppDatabase, docId: string): { fileId: string; name: string; mimeType: string } | null {
  const row = db
    .select({ fileId: encryptedFiles.id, name: encryptedFiles.originalName, mimeType: encryptedFiles.mimeType })
    .from(sourceDocuments)
    .innerJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
    .where(and(eq(sourceDocuments.id, docId), isProfileImport))
    .get();
  return row ?? null;
}
