import type { CitedSentence } from "../db/schema";
import type { ClaudeClient, Effort } from "./client";
import { enforceCitations, suggestionInput, suggestionOutputSchema, suggestionSystemPrompt, type SuggestRequest } from "./suggest-answer";

/*
 * AI answers in the Question bank. Same rules and prompt as a suggested
 * answer (verified facts only, every unsupported claim a gap), logged under
 * its own feature so the usage page shows what bank runs cost. The user's
 * own answer may be empty: Claude then writes one from scratch.
 */
export async function writeBankAnswer(
  client: ClaudeClient,
  req: SuggestRequest,
  effort: Effort = "medium",
): Promise<{ sentences: CitedSentence[]; gaps: number; droppedRefs: number; model: string }> {
  const { data, model } = await client.generateStructured({
    feature: "bank-answer",
    system: suggestionSystemPrompt(req.methodology, req.facts),
    input: suggestionInput(req),
    schema: suggestionOutputSchema,
    effort,
  });
  return { ...enforceCitations(data, req.facts, req.methodology), model };
}
