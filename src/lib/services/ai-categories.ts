import { inArray } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { SUGGEST_CATEGORIES_BATCH, suggestCategories } from "../ai/suggest-categories";
import type { AppDatabase } from "../db/client";
import { questions } from "../db/schema";
import { answersOf, ownAnswerFor, questionAnswers } from "./bank-answers";
import { addCategory, addQuestionCategoryIds, categoriesByQuestion, listCategories, sortSuggestions } from "./work-categories";

/** Most questions one Categorize with AI run takes. */
export const MAX_AI_CATEGORIZE_PER_RUN = 1000;

export const aiCategorizeOptionsSchema = z.object({
  /** Leave questions that already have a category alone. */
  onlyUncategorized: z.boolean().default(true),
  /** Add a new category to the list when Claude finds nothing on it that fits. */
  allowNew: z.boolean().default(false),
});
export type AiCategorizeOptions = z.input<typeof aiCategorizeOptionsSchema>;

export interface AiCategorizeOutcome {
  /** Questions that gained at least one category. */
  tagged: number;
  /** Questions Claude found nothing for (small talk, logistics), or only new names when new ones are off. */
  untouched: number;
  /** Questions left alone because they already had a category. */
  skipped: number;
  /** Categories added to the list (only with allowNew). */
  newCategories: string[];
  /** New names Claude proposed that were not added, because allowNew was off. */
  proposed: string[];
}

/**
 * Has Claude put bank questions in the user's categories, without anyone
 * ticking them one by one. Categories are only ever added, never taken off.
 * Each batch is saved as it comes back, so a run cut short by a lock keeps
 * what it finished. Sends each question, the start of the user's own newest
 * answer to it, and the category list (see SECURITY.md).
 */
export async function categorizeQuestionsWithAi(
  db: AppDatabase,
  client: ClaudeClient,
  questionIds: readonly string[],
  options: AiCategorizeOptions = {},
): Promise<AiCategorizeOutcome> {
  const opts = aiCategorizeOptionsSchema.parse(options);
  const list = listCategories(db);
  if (!list.length) throw new Error("Add a category on Questions, Categories first.");
  const ids = [...new Set(questionIds)].slice(0, MAX_AI_CATEGORIZE_PER_RUN);
  const found = ids.length ? db.select({ id: questions.id, text: questions.text }).from(questions).where(inArray(questions.id, ids)).all() : [];
  const byId = new Map(found.map((q) => [q.id, q]));
  const existing = categoriesByQuestion(db);
  const picked = ids.map((id) => byId.get(id)).filter((q): q is { id: string; text: string } => Boolean(q));
  const todo = opts.onlyUncategorized ? picked.filter((q) => !existing.get(q.id)?.length) : picked;
  const outcome: AiCategorizeOutcome = { tagged: 0, untouched: 0, skipped: picked.length - todo.length, newCategories: [], proposed: [] };
  if (!todo.length) return outcome;

  const answers = questionAnswers(db);
  const choices = list.map((c) => ({ name: c.name, description: c.description }));
  const proposed = new Map<string, string>();
  for (let start = 0; start < todo.length; start += SUGGEST_CATEGORIES_BATCH) {
    const part = todo.slice(start, start + SUGGEST_CATEGORIES_BATCH);
    const suggested = await suggestCategories(
      client,
      part.map((q) => ({ question: q.text, answer: ownAnswerFor(answersOf(answers, q.id).mine)?.text })),
      choices,
    );
    db.transaction((tx) => {
      // Read the list again inside the save: an earlier batch may have added a category.
      let current = listCategories(tx);
      part.forEach((q, i) => {
        const { known, proposed: names } = sortSuggestions(current, suggested[i]);
        const add = known.map((c) => c.id);
        if (opts.allowNew && !add.length) {
          // Only when nothing on the list fits, as the prompt asks; one new name per question.
          const name = names[0];
          if (name) {
            add.push(addCategory(tx, { name }));
            outcome.newCategories.push(name);
            current = listCategories(tx);
          }
        } else if (!opts.allowNew) {
          for (const n of names) proposed.set(n.toLowerCase(), n);
        }
        if (add.length) {
          addQuestionCategoryIds(tx, q.id, add);
          outcome.tagged += 1;
        } else outcome.untouched += 1;
      });
    });
  }
  outcome.proposed = [...proposed.values()];
  return outcome;
}
