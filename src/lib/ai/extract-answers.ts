import { z } from "zod";
import { ANSWER_PARTS, QUESTION_CATEGORIES, type CitedSentence, type Methodology, type QuestionCategory } from "../db/schema";
import { bankAlias, type BankQuestionRef, MAX_BANK_QUESTIONS } from "./analyze-job";
import type { ClaudeClient, Effort } from "./client";
import { enforceCitations, factAlias, type VerifiedFact } from "./suggest-answer";

/*
 * Seeds the best-answer library from a document of model answers, such as an
 * interview playbook. The model splits each answer into sentences in the
 * author's own words and cites verified facts by alias; enforceCitations then
 * applies the same rule as suggested answers, so every claim without a
 * verified fact behind it arrives in the library as a visible gap.
 */

export const MAX_IMPORTED_ANSWERS = 60;

const importOutputSchema = z.object({
  items: z.array(
    z.object({
      question: z.string(),
      /** Alias of the bank question this is the same as, e.g. "Q4", or null. */
      bankRef: z.string().nullable(),
      category: z.enum(QUESTION_CATEGORIES),
      sentences: z.array(
        z.object({
          text: z.string(),
          factRefs: z.array(z.string()),
          gap: z.string().nullable(),
          framing: z.boolean(),
          part: z.enum(ANSWER_PARTS).nullable(),
        }),
      ),
    }),
  ),
});
export type AnswerImportOutput = z.infer<typeof importOutputSchema>;

export interface ImportedAnswer {
  question: string;
  matchedQuestionId: string | null;
  category: QuestionCategory;
  answer: CitedSentence[];
}

function systemPrompt(methodology: Methodology, facts: readonly VerifiedFact[], bank: readonly BankQuestionRef[]): string {
  const factLines = facts.length ? facts.map((f, i) => `${factAlias(i)} [${f.type}] ${f.text}`).join("\n") : "(none verified yet)";
  const bankLines = bank.length ? bank.map((q, i) => `${bankAlias(i)} ${q.text}`).join("\n") : "(the bank is empty)";
  const parts =
    methodology === "demo"
      ? "Set part on every sentence to headline, how, proof or handoff, by what the sentence does in the answer."
      : "Leave part null on every sentence.";
  return `You read a job candidate's own document of prepared interview answers and turn each answer into a list of sentences for their answer library.

Rules:
- One item per question that has a prepared answer. Skip headings, tips and anything that is not an answer to a question.
- question: the interview question as one clean question. bankRef: the alias of the bank question below that asks the same thing, or null when none does.
- category: behavioral, technical, situational, motivation, curveball or closing.
- sentences: the answer in the candidate's own words, split into sentences. Keep the wording; do not improve, shorten or add to it.
- factRefs: for every sentence that says something about the candidate (what they did, led, achieved, know, or any number), the aliases of the verified facts it rests on, e.g. ["F2"]. Cite only aliases from the list, and only when the fact really supports the sentence, numbers included.
- gap: when no fact supports a claim, leave factRefs empty and set gap to a short note of what fact the candidate must verify (for example "the size of the team at Acme"). Null otherwise.
- framing is true only for short connective sentences that make no claim at all.
- ${parts}

Verified facts:
${factLines}

Question bank:
${bankLines}`;
}

/** Pulls model answers out of a document. The document text, verified facts and bank questions are sent to the Claude API. */
export async function extractAnswers(
  client: ClaudeClient,
  documentText: string,
  methodology: Methodology,
  facts: readonly VerifiedFact[],
  bank: readonly BankQuestionRef[],
  effort: Effort = "high",
): Promise<ImportedAnswer[]> {
  if (!documentText.trim()) return [];
  const sentBank = bank.slice(-MAX_BANK_QUESTIONS);
  const { data } = await client.generateStructured({
    feature: "extract-answers",
    system: systemPrompt(methodology, facts, sentBank),
    input: `<document>\n${documentText}\n</document>`,
    schema: importOutputSchema,
    effort,
    maxTokens: 32_000,
  });
  return resolveImportedAnswers(data, methodology, facts, sentBank);
}

/** Resolves bank aliases and enforces the citation rule on every imported sentence. */
export function resolveImportedAnswers(
  output: AnswerImportOutput,
  methodology: Methodology,
  facts: readonly VerifiedFact[],
  bank: readonly BankQuestionRef[],
): ImportedAnswer[] {
  const byAlias = new Map(bank.map((q, i) => [bankAlias(i), q.id]));
  const byText = new Map(bank.map((q) => [q.text.trim().toLowerCase(), q.id]));
  const out: ImportedAnswer[] = [];
  for (const item of output.items.slice(0, MAX_IMPORTED_ANSWERS)) {
    const question = item.question.trim();
    if (!question) continue;
    const { sentences } = enforceCitations({ sentences: item.sentences }, facts, methodology);
    if (sentences.length === 0) continue;
    const matchedQuestionId =
      (item.bankRef ? byAlias.get(item.bankRef.trim().toUpperCase()) : undefined) ?? byText.get(question.toLowerCase()) ?? null;
    out.push({ question, matchedQuestionId, category: item.category, answer: sentences });
  }
  return out;
}
