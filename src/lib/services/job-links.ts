import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { hiringSteps, jobLinks, roles } from "../db/schema";
import { safeDownload, type SafeDownload, type SafeFetchOptions } from "../ingest/safe-fetch";
import { JobError, webLinkSchema } from "./jobs";

/*
 * Web pages kept with a job, listed in the Links section of its Artifacts tab.
 * Only the address, a title and your note are stored. Saving a link asks its
 * site once whether the page may be shown inside another app, so the reader
 * knows; nothing from the page is kept.
 */

export type LinkProbe = (url: string, opts?: SafeFetchOptions) => Promise<Pick<SafeDownload, "frameable">>;

/** Null when the site could not be asked: a sign-in page, a private address, a timeout, no network. */
async function askFrameable(url: string, probe: LinkProbe): Promise<boolean | null> {
  try {
    return (await probe(url, { maxBytes: 5 * 1024 * 1024, timeoutMs: 6_000 })).frameable;
  } catch {
    return null;
  }
}

/** "careers.acme.example/roles/12" for a link saved without a title. */
export function linkTitle(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}`.slice(0, 200);
  } catch {
    return url.slice(0, 200);
  }
}

export const jobLinkInputSchema = z.object({
  url: webLinkSchema.pipe(z.string({ error: "Enter the web address" })),
  title: z.string().trim().max(200, "Keep the title under 200 characters").default(""),
  note: z
    .string()
    .trim()
    .max(1000, "Keep the note under 1,000 characters")
    .nullable()
    .default(null)
    .transform((v) => (v ? v : null)),
  /** Optional round of this job's hiring process the link is for. */
  hiringStepId: z.string().trim().min(1).max(64).nullable().default(null),
});
export type JobLinkInput = z.input<typeof jobLinkInputSchema>;

export interface JobLinkView {
  id: string;
  title: string;
  url: string;
  note: string | null;
  stepId: string | null;
  frameable: boolean | null;
  createdAt: Date;
}

/** A round belongs to one job, so a link can never point at another job's round. */
function checkStep(db: DbExecutor, roleId: string, stepId: string | null): void {
  if (!stepId) return;
  const step = db.select({ roleId: hiringSteps.roleId }).from(hiringSteps).where(eq(hiringSteps.id, stepId)).get();
  if (step?.roleId !== roleId) throw new JobError("LINK_NOT_IN_JOB");
}

function ownLink(db: DbExecutor, roleId: string, linkId: string): { title: string; url: string; frameable: boolean | null } {
  const row = db
    .select({ roleId: jobLinks.roleId, title: jobLinks.title, url: jobLinks.url, frameable: jobLinks.frameable })
    .from(jobLinks)
    .where(eq(jobLinks.id, linkId))
    .get();
  if (row?.roleId !== roleId) throw new JobError("WEB_LINK_NOT_FOUND");
  return row;
}

export function listJobLinks(db: AppDatabase, roleId: string): JobLinkView[] {
  return db
    .select({ id: jobLinks.id, title: jobLinks.title, url: jobLinks.url, note: jobLinks.note, stepId: jobLinks.hiringStepId, frameable: jobLinks.frameable, createdAt: jobLinks.createdAt })
    .from(jobLinks)
    .where(eq(jobLinks.roleId, roleId))
    .orderBy(asc(jobLinks.createdAt), asc(jobLinks.title))
    .all();
}

/** Saves a web page with the job. Returns its id and the title it was given. */
export async function addJobLink(db: AppDatabase, roleId: string, input: JobLinkInput, probe: LinkProbe = safeDownload): Promise<{ id: string; title: string }> {
  const data = jobLinkInputSchema.parse(input);
  if (!db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId)).get()) throw new JobError("JOB_NOT_FOUND");
  checkStep(db, roleId, data.hiringStepId);
  const title = data.title || linkTitle(data.url);
  const frameable = await askFrameable(data.url, probe);
  const { id } = db.insert(jobLinks).values({ roleId, title, url: data.url, note: data.note, frameable, hiringStepId: data.hiringStepId }).returning({ id: jobLinks.id }).get();
  return { id, title };
}

export async function updateJobLink(db: AppDatabase, roleId: string, linkId: string, input: JobLinkInput, probe: LinkProbe = safeDownload): Promise<void> {
  const data = jobLinkInputSchema.parse(input);
  const was = ownLink(db, roleId, linkId);
  checkStep(db, roleId, data.hiringStepId);
  const frameable = data.url === was.url ? was.frameable : await askFrameable(data.url, probe);
  db.update(jobLinks)
    .set({ title: data.title || linkTitle(data.url), url: data.url, note: data.note, frameable, hiringStepId: data.hiringStepId })
    .where(eq(jobLinks.id, linkId))
    .run();
}

/** Deletes a saved link. Returns the title it had. */
export function deleteJobLink(db: AppDatabase, roleId: string, linkId: string): string {
  return db.transaction((tx) => {
    const { title } = ownLink(tx, roleId, linkId);
    tx.delete(jobLinks).where(eq(jobLinks.id, linkId)).run();
    return title;
  });
}
