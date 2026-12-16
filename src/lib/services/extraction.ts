import { eq } from "drizzle-orm";
import { AiError, type ClaudeClient } from "../ai/client";
import { extractQuestions } from "../ai/extract-questions";
import type { UnlockedContext } from "../app/runtime";
import { companies, roles, sourceDocuments } from "../db/schema";
import { recordTranscriptAsks } from "./after-call";
import { listCategories } from "./work-categories";

export type ExtractionOutcome = { ok: true; questionCount: number } | { ok: false; code: string };

/**
 * Sends one source to Claude and stores the questions for review. Only the
 * error code is kept on failure, never response text.
 */
export async function runExtraction(ctx: UnlockedContext, client: ClaudeClient, docId: string): Promise<ExtractionOutcome> {
  const { db } = ctx.database;
  const row = db
    .select({ doc: sourceDocuments, company: companies.name, role: roles.title })
    .from(sourceDocuments)
    .leftJoin(companies, eq(sourceDocuments.companyId, companies.id))
    .leftJoin(roles, eq(sourceDocuments.roleId, roles.id))
    .where(eq(sourceDocuments.id, docId))
    .get();
  if (!row) return { ok: false, code: "NOT_FOUND" };
  if (row.doc.status === "reviewed") return { ok: false, code: "ALREADY_REVIEWED" };
  if (!row.doc.parsedText) return { ok: false, code: "NO_TEXT" };

  try {
    const result = await extractQuestions(client, row.doc.parsedText, {
      format:
        row.doc.kind === "notes" ? "notes" : row.doc.format === "audio" ? "recording" : row.doc.format === "markdown" ? "markdown" : "text",
      company: row.company ?? undefined,
      role: row.role ?? undefined,
      interviewers: row.doc.interviewerHints,
      speakersLabeled: row.doc.speakers !== null,
      categories: listCategories(db).map((c) => ({ name: c.name, description: c.description })),
    });
    db.update(sourceDocuments)
      .set({ extraction: result, status: "parsed", errorCode: null })
      .where(eq(sourceDocuments.id, docId))
      .run();
    // The candidate's own questions need no review: they go straight to the interview's page.
    if (row.doc.roundId && row.doc.kind === "transcript") recordTranscriptAsks(db, row.doc.roundId, result);
    return { ok: true, questionCount: result.questions.length };
  } catch (err) {
    const code = err instanceof AiError ? err.code : "UNEXPECTED";
    db.update(sourceDocuments).set({ status: "failed", errorCode: code }).where(eq(sourceDocuments.id, docId)).run();
    return { ok: false, code };
  }
}
