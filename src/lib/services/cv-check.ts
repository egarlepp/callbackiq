import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { cvCheckWithAi, MAX_CV_CHARS, MAX_CV_CHECK_FACTS, MAX_POSTING_CHARS } from "../ai/cv-check";
import type { AppDatabase } from "../db/client";
import { companies, cvChecks, facts, roles, sourceDocuments } from "../db/schema";
import type { CvRequirementView } from "../jobs/cv-check";
import { redactContactDetails } from "./linkedin-import";

/*
 * Runs and keeps the CV check: one CV against one job's posting, one result
 * per CV per job. See lib/ai/cv-check.ts for what is sent.
 */

const MESSAGES = {
  JOB_NOT_FOUND: "That job is no longer in the app.",
  NO_POSTING: "Add this job's description first, so there is something to check your CV against.",
  CV_NOT_FOUND: "That CV is no longer on your Profile. Pick another one.",
  EMPTY_CV: "No text could be read from that CV. Upload it as a .docx, or as a PDF with real text rather than a scan.",
  TOO_LONG: "That CV or job description is too long to check in one go. Upload a shorter version.",
  NOTHING_FOUND: "The AI found nothing in the job description to check against. Make sure it is the posting itself, then try again.",
  CHANGED: "The job description or the CV changed while the AI was reading. Run the check again.",
} as const;

export class CvCheckError extends Error {
  constructor(readonly code: keyof typeof MESSAGES) {
    super(MESSAGES[code]);
    this.name = "CvCheckError";
  }
}

const verifiedFact = and(eq(facts.verified, true), ne(facts.type, "recommendation"));

function jobPosting(db: AppDatabase, roleId: string) {
  return db
    .select({ title: roles.title, company: companies.name, docId: roles.jobDescriptionDocId, text: sourceDocuments.parsedText })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .leftJoin(sourceDocuments, eq(roles.jobDescriptionDocId, sourceDocuments.id))
    .where(eq(roles.id, roleId))
    .get();
}

const cvText = (db: AppDatabase, cvDocId: string) =>
  db.select({ text: sourceDocuments.parsedText }).from(sourceDocuments).where(and(eq(sourceDocuments.id, cvDocId), eq(sourceDocuments.kind, "cv"))).get();

/** Checks one CV against the job's posting and keeps the result, replacing that CV's last one for this job. Returns how many requirements were read. */
export async function runCvCheck(db: AppDatabase, client: ClaudeClient, roleId: string, cvDocId: string, now: Date = new Date()): Promise<number> {
  const job = jobPosting(db, roleId);
  if (!job) throw new CvCheckError("JOB_NOT_FOUND");
  const posting = job.text?.trim() ?? "";
  if (!job.docId || !posting) throw new CvCheckError("NO_POSTING");
  const doc = cvText(db, cvDocId);
  if (!doc) throw new CvCheckError("CV_NOT_FOUND");
  const cv = redactContactDetails(doc.text ?? "").trim();
  if (!cv) throw new CvCheckError("EMPTY_CV");
  if (cv.length > MAX_CV_CHARS || posting.length > MAX_POSTING_CHARS) throw new CvCheckError("TOO_LONG");

  const { result, model } = await cvCheckWithAi(client, {
    title: job.title,
    company: job.company,
    posting,
    cv,
    facts: db.select({ id: facts.id, text: facts.text }).from(facts).where(verifiedFact).orderBy(desc(facts.createdAt)).limit(MAX_CV_CHECK_FACTS).all(),
  });
  if (!result.requirements.length) throw new CvCheckError("NOTHING_FOUND");

  db.transaction((tx) => {
    // Either one may have been replaced or deleted while the model worked.
    const latest = tx.select({ docId: roles.jobDescriptionDocId }).from(roles).where(eq(roles.id, roleId)).get();
    const cvStillThere = tx.select({ id: sourceDocuments.id }).from(sourceDocuments).where(eq(sourceDocuments.id, cvDocId)).get();
    if (latest?.docId !== job.docId || !cvStillThere) throw new CvCheckError("CHANGED");
    const values = { jobDescriptionDocId: job.docId, result, model, createdAt: now };
    tx.insert(cvChecks)
      .values({ roleId, cvDocId, ...values })
      .onConflictDoUpdate({ target: [cvChecks.roleId, cvChecks.cvDocId], set: values })
      .run();
  });
  return result.requirements.length;
}

export interface CvCheckView {
  cvDocId: string;
  summary: string;
  requirements: CvRequirementView[];
  terms: string[];
  model: string;
  createdAt: Date;
  /** The job has another posting now, or none. */
  outdated: boolean;
}

/** The job's checks by CV. A fact that was deleted or unverified since is left out, with the advice that rested on it. */
export function cvChecksForJob(db: AppDatabase, roleId: string): Map<string, CvCheckView> {
  const rows = db
    .select({ check: cvChecks, currentDocId: roles.jobDescriptionDocId })
    .from(cvChecks)
    .innerJoin(roles, eq(cvChecks.roleId, roles.id))
    .where(eq(cvChecks.roleId, roleId))
    .all();
  const factIds = [...new Set(rows.flatMap((r) => r.check.result.requirements.flatMap((q) => (q.factId ? [q.factId] : []))))];
  const factText = new Map(
    factIds.length
      ? db.select({ id: facts.id, text: facts.text }).from(facts).where(and(inArray(facts.id, factIds), verifiedFact)).all().map((f) => [f.id, f.text] as const)
      : [],
  );
  return new Map(
    rows.map(({ check, currentDocId }) => [
      check.cvDocId,
      {
        cvDocId: check.cvDocId,
        summary: check.result.summary,
        requirements: check.result.requirements.map(({ factId, suggestion, ...r }) => {
          const text = factId ? factText.get(factId) : undefined;
          return { ...r, fact: factId && text !== undefined ? { id: factId, text } : null, suggestion: factId && text === undefined ? "" : suggestion };
        }),
        terms: check.result.terms,
        model: check.model,
        createdAt: check.createdAt,
        outdated: !currentDocId || check.jobDescriptionDocId !== currentDocId,
      },
    ]),
  );
}

/** One check at a time per job; also the key its button's "last run" is read by. */
export const cvCheckRunKey = (roleId: string) => `cv-check:${roleId}`;
