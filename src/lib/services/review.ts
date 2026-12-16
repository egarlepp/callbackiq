import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  attempts,
  interviewers,
  practiceSessions,
  QUESTION_CATEGORIES,
  questions,
  questionSources,
  sourceDocuments,
  type StoredExtraction,
} from "../db/schema";
import { bankCandidates } from "./question-links";
import { findSimilar, type DuplicateMatch } from "./dedup";
import { inheritJobRegions } from "../jobs/job-regions";
import { addQuestionCategoryIds, categoryPicksSchema, listCategories, resolveCategoryPicks, sortSuggestions, type WorkCategory } from "./work-categories";

export interface ReviewItem {
  index: number;
  extracted: StoredExtraction["questions"][number];
  /** The closest existing question, if it looks like a repeat. */
  duplicate: DuplicateMatch | null;
  /** Up to three existing questions worded like this one, best first, to pick from. */
  similar: DuplicateMatch[];
  /** Categories Claude picked from the list, ticked to start with. */
  suggestedCategories: WorkCategory[];
  /** New category names Claude proposed: offered, added to the list only if ticked. */
  proposedCategories: string[];
}

/** The extracted questions for one source, each with the closest existing question if it looks like a repeat. */
export function prepareReview(db: AppDatabase, docId: string): ReviewItem[] | null {
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc?.extraction || doc.status !== "parsed") return null;
  // Includes "Also asked as" wordings, each under its main question.
  const existing = bankCandidates(db);
  const categories = listCategories(db);
  return doc.extraction.questions.map((extracted, index) => {
    const similar = findSimilar(extracted.question, existing, { limit: 3 });
    const { known, proposed } = sortSuggestions(categories, extracted.categories);
    return { index, extracted, duplicate: similar[0] ?? null, similar, suggestedCategories: known, proposedCategories: proposed };
  });
}

export const reviewDecisionSchema = z.object({
  include: z.boolean(),
  text: z.string().trim().min(1).max(1000),
  category: z.enum(QUESTION_CATEGORIES),
  askedBy: z.string().trim().max(120).nullable(),
  /** Existing question to file this under instead of creating a new one. */
  mergeInto: z.string().uuid().nullable(),
  /** Category picks: ids, or "new:<name>" for one to add to the list. Merged questions gain them. */
  categories: categoryPicksSchema.default([]),
});
export type ReviewDecision = z.input<typeof reviewDecisionSchema>;

export interface ReviewSummary {
  created: number;
  merged: number;
  answers: number;
}

/** Finds an interviewer by name at a company, or adds them. */
export function upsertInterviewer(db: DbExecutor, name: string, companyId: string | null, title: string | null): string {
  const where = and(
    eq(interviewers.name, name),
    companyId ? eq(interviewers.companyId, companyId) : isNull(interviewers.companyId),
  );
  const existing = db.select({ id: interviewers.id }).from(interviewers).where(where).get();
  if (existing) return existing.id;
  return db.insert(interviewers).values({ name, companyId, title }).returning({ id: interviewers.id }).get().id;
}

/**
 * Files the reviewed questions into the bank in one transaction: new or merged
 * questions, who asked them for which role, follow-up links, and the
 * candidate's answers as gradable attempts.
 */
export function saveReview(ctx: UnlockedContext, docId: string, decisions: readonly ReviewDecision[]): ReviewSummary {
  const parsed = z.array(reviewDecisionSchema).parse(decisions);
  const { db } = ctx.database;
  return db.transaction((tx) => {
    const doc = tx.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
    if (!doc?.extraction || doc.status !== "parsed") throw new Error("This source has nothing waiting for review");
    const extracted = doc.extraction.questions;
    if (parsed.length !== extracted.length) throw new Error("Review does not match the extracted questions");

    const mergeIds = parsed.filter((d) => d.include && d.mergeInto).map((d) => d.mergeInto as string);
    if (mergeIds.length > 0) {
      const found = tx.select({ id: questions.id }).from(questions).where(inArray(questions.id, mergeIds)).all();
      if (found.length !== new Set(mergeIds).size) throw new Error("A question to merge into no longer exists");
    }

    const titles = new Map(doc.extraction.interviewers.map((i) => [i.name, i.title]));
    const interviewerIds = new Map<string, string>();
    const interviewerFor = (name: string | null): string | null => {
      if (!name) return null;
      let id = interviewerIds.get(name);
      if (!id) {
        id = upsertInterviewer(tx, name, doc.companyId, titles.get(name) ?? null);
        interviewerIds.set(name, id);
      }
      return id;
    };

    let session: string | null = null;
    const sourceIdByIndex = new Map<number, string>();
    const summary: ReviewSummary = { created: 0, merged: 0, answers: 0 };

    parsed.forEach((d, i) => {
      if (!d.include) return;
      const q = extracted[i];
      if (!q) return;
      let questionId: string;
      if (d.mergeInto) {
        questionId = d.mergeInto;
        summary.merged += 1;
      } else {
        questionId = tx
          .insert(questions)
          .values({ text: d.text, category: d.category, competencies: q.competencies, difficulty: q.difficulty })
          .returning({ id: questions.id })
          .get().id;
        summary.created += 1;
      }
      if (d.categories.length) addQuestionCategoryIds(tx, questionId, resolveCategoryPicks(tx, d.categories));
      const followUpOf = q.followUpOf === null ? null : (sourceIdByIndex.get(q.followUpOf) ?? null);
      const sourceId = tx
        .insert(questionSources)
        .values({
          questionId,
          sourceDocId: docId,
          interviewerId: interviewerFor(d.askedBy),
          roleId: doc.roleId,
          verbatimSpan: q.verbatim,
          context: q.context?.trim() || null,
          followUpOfId: followUpOf,
        })
        .returning({ id: questionSources.id })
        .get().id;
      sourceIdByIndex.set(i, sourceId);
      inheritJobRegions(tx, questionId, doc.roleId);

      const answer = q.answer.trim();
      if (answer.length > 0) {
        session ??= tx
          .insert(practiceSessions)
          .values({ mode: "import", roleId: doc.roleId, filters: { sourceDocId: docId } })
          .returning({ id: practiceSessions.id })
          .get().id;
        const prior = tx.select({ n: count() }).from(attempts).where(eq(attempts.questionId, questionId)).get();
        tx.insert(attempts)
          .values({ questionId, sessionId: session, attemptNo: (prior?.n ?? 0) + 1, transcript: answer, transcriptSource: "imported", status: "pending" })
          .run();
        summary.answers += 1;
      }
    });

    tx.update(sourceDocuments).set({ status: "reviewed", extraction: null }).where(eq(sourceDocuments.id, docId)).run();
    return summary;
  });
}
