import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { DbExecutor } from "../db/client";
import { questionSources, questions, roles } from "../db/schema";

/*
 * A job's regions, and how questions follow them. A question asked for a job
 * takes the job's regions when it has none of its own, so the Question bank's
 * Region column and filter work for it without tagging each one. A region
 * set on the question by hand is never overwritten, and a question already
 * tagged is left alone even if its job's regions change later.
 */

/** A job's regions as saved: trimmed, no repeats, at most 20 of up to 60 characters. */
export const jobRegionsSchema = z
  .array(z.string().trim().min(1).max(60))
  .max(20, "Pick at most 20 regions")
  .transform((a) => [...new Set(a)]);

export class JobRegionsError extends Error {
  constructor(readonly code: "JOB_NOT_FOUND") {
    super("That job no longer exists.");
    this.name = "JobRegionsError";
  }
}

function regionsOf(db: DbExecutor, roleId: string): string[] | null {
  const row = db.select({ regions: roles.regions }).from(roles).where(eq(roles.id, roleId)).get();
  return row ? row.regions : null;
}

/**
 * Gives one question its job's regions when it has none. Call right after
 * linking the question to the job, inside the same transaction. Returns true
 * when the question was tagged.
 */
export function inheritJobRegions(db: DbExecutor, questionId: string, roleId: string | null | undefined): boolean {
  if (!roleId) return false;
  const regions = regionsOf(db, roleId);
  if (!regions?.length) return false;
  const q = db.select({ regions: questions.regions }).from(questions).where(eq(questions.id, questionId)).get();
  if (!q || q.regions.length) return false;
  db.update(questions).set({ regions }).where(eq(questions.id, questionId)).run();
  return true;
}

/**
 * Gives every question asked for a job its regions, where the question has
 * none. Returns how many questions were tagged.
 */
export function fillJobQuestionRegions(db: DbExecutor, roleId: string): number {
  const regions = regionsOf(db, roleId);
  if (!regions?.length) return 0;
  const ids = [
    ...new Set(
      db
        .select({ id: questionSources.questionId })
        .from(questionSources)
        .where(eq(questionSources.roleId, roleId))
        .all()
        .map((r) => r.id),
    ),
  ];
  if (!ids.length) return 0;
  const untagged = db
    .select({ id: questions.id, regions: questions.regions })
    .from(questions)
    .where(inArray(questions.id, ids))
    .all()
    .filter((q) => q.regions.length === 0)
    .map((q) => q.id);
  if (!untagged.length) return 0;
  db.update(questions).set({ regions }).where(inArray(questions.id, untagged)).run();
  return untagged.length;
}

/**
 * Replaces a job's regions, then tags the job's untagged questions with them.
 * Returns how many questions picked the regions up.
 */
export function setJobRegions(db: DbExecutor, roleId: string, input: readonly string[]): number {
  const regions = jobRegionsSchema.parse(input);
  const res = db.update(roles).set({ regions }).where(eq(roles.id, roleId)).run();
  if (res.changes === 0) throw new JobRegionsError("JOB_NOT_FOUND");
  return fillJobQuestionRegions(db, roleId);
}
