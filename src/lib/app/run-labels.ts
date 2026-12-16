import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { attempts, companies, interviewers, interviewRounds, questions, roles, sourceDocuments } from "../db/schema";

/*
 * Short names for background-run labels ("Research brief: Northwind Ledger").
 * Each falls back to a plain word when the row is gone, so a label never fails.
 */

export function companyLabel(db: AppDatabase, companyId: string): string {
  return db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).get()?.name ?? "company";
}

/** "Title at Company", or the title alone. */
export function jobLabel(db: AppDatabase, roleId: string | null): string {
  if (!roleId) return "job";
  const row = db
    .select({ title: roles.title, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(eq(roles.id, roleId))
    .get();
  if (!row) return "job";
  return row.company ? `${row.title} at ${row.company}` : row.title;
}

/** "Round name, Title at Company". */
export function roundLabel(db: AppDatabase, roundId: string): string {
  const row = db.select({ name: interviewRounds.name, roleId: interviewRounds.roleId }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!row) return "interview";
  return `${row.name}, ${jobLabel(db, row.roleId)}`;
}

export function documentLabel(db: AppDatabase, docId: string): string {
  return db.select({ title: sourceDocuments.title }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()?.title ?? "document";
}

export function personLabel(db: AppDatabase, personId: string): string {
  return db.select({ name: interviewers.name }).from(interviewers).where(eq(interviewers.id, personId)).get()?.name ?? "person";
}

/** The question an attempt answers, cut to a header-sized label. */
export function attemptQuestionLabel(db: AppDatabase, attemptId: string): string {
  const text =
    db.select({ text: questions.text }).from(attempts).innerJoin(questions, eq(questions.id, attempts.questionId)).where(eq(attempts.id, attemptId)).get()?.text ??
    "your answer";
  return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
}

/** One scoring run per practice answer; the session page checks it to show that Claude is scoring. */
export function scoreRunKey(attemptId: string): string {
  return `practice-score:${attemptId}`;
}
