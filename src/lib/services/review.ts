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
import type { ClaudeClient } from "../ai/client";
import { suggestCategories } from "../ai/suggest-categories";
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

/**
 * Asks Claude for categories for every question waiting on a review, keeping
 * what the user has already done on the screen (wording, type, asked by, ticks,
 * combines and category picks), since the page reloads with the suggestions.
 * Suggested categories are added to the user's picks, never in place of them.
 * Returns how many questions got at least one suggestion.
 */
export async function suggestReviewCategories(db: AppDatabase, client: ClaudeClient, docId: string, decisions: readonly ReviewDecision[]): Promise<number> {
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc?.extraction || doc.status !== "parsed") throw new Error("This source has nothing waiting for review");
  const extraction = doc.extraction;
  if (decisions.length !== extraction.questions.length) throw new Error("Review does not match the extracted questions");
  const drafts = decisions.map((d) => reviewDecisionSchema.partial({ text: true }).parse({ ...d, text: d.text?.trim() || undefined }));
  const list = listCategories(db);
  if (!list.length) throw new Error("Add a category on Questions, Categories first.");
  const asked = extraction.questions.map((q, i) => ({ question: drafts[i]?.text ?? q.question, answer: q.answer }));
  const suggested = await suggestCategories(client, asked, list.map((c) => ({ name: c.name, description: c.description })));

  // Read again: the call takes a while, and a save in another tab would win.
  const fresh = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!fresh?.extraction || fresh.status !== "parsed") throw new Error("This review was saved while Claude was working; nothing changed.");
  let touched = 0;
  const questionsOut = fresh.extraction.questions.map((q, i) => {
    const d = drafts[i];
    const names = suggested[i] ?? [];
    if (names.length) touched += 1;
    const { known } = sortSuggestions(list, names);
    const chosen = [...new Set([...(d?.categories ?? []), ...known.map((c) => c.id)])];
    return {
      ...q,
      question: d?.text ?? q.question,
      category: d?.category ?? q.category,
      askedBy: d ? d.askedBy : q.askedBy,
      categories: names,
      chosen,
      excluded: d ? !d.include : q.excluded,
      combineWith: d ? d.combineWith : q.combineWith,
      mergeInto: d ? (d.mergeInto ?? "") : q.mergeInto,
    };
  });
  db.update(sourceDocuments).set({ extraction: { ...fresh.extraction, questions: questionsOut } }).where(eq(sourceDocuments.id, docId)).run();
  return touched;
}

/** Categories for one question being added by hand: ids from the user's list, and new names Claude proposed. */
export async function suggestCategoriesForQuestion(
  db: AppDatabase,
  client: ClaudeClient,
  input: { question: string; answer?: string },
): Promise<{ ids: string[]; proposed: string[] }> {
  const question = input.question.trim();
  if (question.length < 5) throw new Error("Type the question first.");
  const list = listCategories(db);
  if (!list.length) throw new Error("Add a category on Questions, Categories first.");
  const [names = []] = await suggestCategories(client, [{ question, answer: input.answer }], list.map((c) => ({ name: c.name, description: c.description })));
  const { known, proposed } = sortSuggestions(list, names);
  return { ids: known.map((c) => c.id), proposed };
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
  /**
   * Index of an earlier question in the same review to fold this one into: its
   * wording and answer join that question's, so a follow-up and the question it
   * followed are saved, and graded, as one.
   */
  combineWith: z.number().int().nonnegative().nullable().default(null),
});
export type ReviewDecision = z.input<typeof reviewDecisionSchema>;

export interface ReviewSummary {
  created: number;
  merged: number;
  answers: number;
  /** Ticked questions folded into another question. */
  combined: number;
}

type ParsedDecision = z.output<typeof reviewDecisionSchema>;

/**
 * For each ticked question, the review index it is saved under: itself, or the
 * question it was combined into, followed through chains (#6 into #5 into #4
 * saves under #4). Combining only points backwards, so a chain always ends.
 */
export function combineTargets(decisions: readonly Pick<ParsedDecision, "include" | "combineWith">[]): Map<number, number> {
  const roots = new Map<number, number>();
  decisions.forEach((d, i) => {
    if (!d.include) return;
    const target = d.combineWith;
    if (target === null) {
      roots.set(i, i);
      return;
    }
    if (target >= i) throw new Error(`#${i + 1} can only be combined with a question asked before it`);
    if (!decisions[target]?.include) throw new Error(`Tick #${target + 1} to combine #${i + 1} with it, or keep #${i + 1} as its own question`);
    roots.set(i, roots.get(target) ?? target);
  });
  return roots;
}

/** One part of a combined question: what was asked and what was answered. */
export interface CombinedPart {
  question: string;
  verbatim: string;
  answer: string;
  context?: string;
}

/**
 * Joins a question and the follow-ups combined into it. The answer keeps each
 * follow-up's question in line, so a grader reads the whole exchange in order.
 */
export function joinCombined(parts: readonly CombinedPart[]): { verbatim: string; answer: string; context: string | null } {
  const [first, ...rest] = parts;
  if (!first) return { verbatim: "", answer: "", context: null };
  const verbatim = [first.verbatim, ...rest.map((p) => p.verbatim)].map((v) => v.trim()).filter(Boolean).join("\n…\n");
  const answers: string[] = [];
  if (first.answer.trim()) answers.push(first.answer.trim());
  for (const part of rest) {
    const reply = part.answer.trim();
    answers.push(`(Follow-up: ${part.question.trim()})${reply ? `\n${reply}` : ""}`);
  }
  const context = first.context?.trim() || null;
  return { verbatim, answer: answers.join("\n\n"), context };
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

    const roots = combineTargets(parsed);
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
    const summary: ReviewSummary = { created: 0, merged: 0, answers: 0, combined: 0 };
    const combinedInto = new Map<number, number[]>();
    for (const [i, root] of roots) {
      if (i === root) continue;
      combinedInto.set(root, [...(combinedInto.get(root) ?? []), i]);
      summary.combined += 1;
    }

    parsed.forEach((d, i) => {
      if (!d.include || roots.get(i) !== i) return;
      const own = extracted[i];
      if (!own) return;
      const extras = (combinedInto.get(i) ?? []).map((j) => ({ decision: parsed[j], extracted: extracted[j] }));
      const joined = joinCombined([
        { question: d.text, verbatim: own.verbatim, answer: own.answer, context: own.context },
        ...extras.flatMap((e) => (e.extracted && e.decision ? [{ question: e.decision.text, verbatim: e.extracted.verbatim, answer: e.extracted.answer }] : [])),
      ]);
      const q = { ...own, verbatim: joined.verbatim, answer: joined.answer, context: joined.context ?? undefined };
      const picks = [...new Set([d.categories, ...extras.map((e) => e.decision?.categories ?? [])].flat())];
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
      if (picks.length) addQuestionCategoryIds(tx, questionId, resolveCategoryPicks(tx, picks));
      const followUpOf = q.followUpOf === null ? null : (sourceIdByIndex.get(roots.get(q.followUpOf) ?? q.followUpOf) ?? null);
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
          askedOrder: i + 1,
        })
        .returning({ id: questionSources.id })
        .get().id;
      sourceIdByIndex.set(i, sourceId);
      for (const e of combinedInto.get(i) ?? []) sourceIdByIndex.set(e, sourceId);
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
