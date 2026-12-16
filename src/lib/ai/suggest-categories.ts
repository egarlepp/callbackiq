import { z } from "zod";
import type { ClaudeClient } from "./client";

/** Most questions sent in one call; a longer review is sent in parts. */
export const SUGGEST_CATEGORIES_BATCH = 40;
/** Most categories kept per question (as in extraction). */
const MAX_SUGGESTED_CATEGORIES = 3;

export interface CategoryChoice {
  name: string;
  description: string | null;
}

export interface QuestionForCategories {
  question: string;
  /** The candidate's answer, when there is one: it shows what the question was really about. Trimmed before sending. */
  answer?: string;
}

const suggestionSchema = z.object({
  questions: z.array(
    z.object({
      /** Zero-based position in the list sent. */
      index: z.number().int().min(0),
      categories: z.array(z.string()),
    }),
  ),
});

const SYSTEM = `You tag interview questions with the user's own question categories, which name the part of the job a question tests (such as hiring, coaching or demo capability).

For each numbered question, return 0 to ${MAX_SUGGESTED_CATEGORIES} category names from the user's list, copied exactly as listed, best fit first. Use the candidate's answer, when given, only to see what the question was really about. Only when nothing on the list fits a question, give one short new name (one to three words) instead. Return an empty list for small talk or logistics. Return every question by its index.`;

/** Answer text sent per question, so a long transcript answer doesn't crowd the call. */
const ANSWER_CHARS = 600;

export function suggestCategoriesInput(questions: readonly QuestionForCategories[], categories: readonly CategoryChoice[]): string {
  const list = categories.map((c) => `- ${c.name}${c.description ? `: ${c.description}` : ""}`).join("\n");
  const items = questions
    .map((q, i) => {
      const answer = q.answer?.trim();
      return `<question index="${i}">\n${q.question.trim()}${answer ? `\n<answer>${answer.length > ANSWER_CHARS ? `${answer.slice(0, ANSWER_CHARS)}…` : answer}</answer>` : ""}\n</question>`;
    })
    .join("\n");
  return `The user's question categories:\n${list}\n\n${items}`;
}

/**
 * Names picked for each question, in the order sent, trimmed and capped. They
 * are matched to the user's list (aliases included) where they are used.
 */
export function cleanSuggestions(out: z.infer<typeof suggestionSchema>, count: number): string[][] {
  const result: string[][] = Array.from({ length: count }, () => []);
  for (const item of out.questions) {
    if (item.index >= count) continue;
    const names = item.categories.map((n) => n.trim().replace(/\s+/g, " ")).filter((n) => n.length > 0 && n.length <= 60);
    result[item.index] = [...new Set(names)].slice(0, MAX_SUGGESTED_CATEGORIES);
  }
  return result;
}

/**
 * Suggests the user's categories for each question. Sends only the questions,
 * a short piece of each answer and the category list.
 */
export async function suggestCategories(client: ClaudeClient, questions: readonly QuestionForCategories[], categories: readonly CategoryChoice[]): Promise<string[][]> {
  if (!questions.length || !categories.length) return questions.map(() => []);
  const out: string[][] = [];
  for (let start = 0; start < questions.length; start += SUGGEST_CATEGORIES_BATCH) {
    const part = questions.slice(start, start + SUGGEST_CATEGORIES_BATCH);
    const { data } = await client.generateStructured({
      feature: "suggest-categories",
      system: SYSTEM,
      input: suggestCategoriesInput(part, categories),
      schema: suggestionSchema,
      effort: "low",
      maxTokens: 4_000,
    });
    out.push(...cleanSuggestions(data, part.length));
  }
  return out;
}
