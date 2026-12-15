import { jobContextBlock } from "../jobs/brief";
import { z } from "zod";
import { ANSWER_PARTS, type AnswerPart, type CitedSentence, type Methodology, type QuestionCategory } from "../db/schema";
import type { ClaudeClient, Effort } from "./client";

/*
 * Suggested answers. The model may only cite facts the user verified, by a
 * short alias (F1, F2, ...). The output is never trusted: enforceCitations
 * maps aliases back to fact ids in code and turns every claim that has no
 * verified fact behind it into a visible gap.
 */

export interface VerifiedFact {
  id: string;
  type: string;
  text: string;
}

export interface SuggestRequest {
  methodology: Methodology;
  category: QuestionCategory;
  question: string;
  /** What the candidate actually said. Empty when they have no answer yet: Claude writes one from scratch. */
  answer: string;
  /** One concrete fix per weak rubric dimension, from the scorer. */
  fixes: string[];
  /** Only facts the user verified. Anything else must never reach the prompt. */
  facts: readonly VerifiedFact[];
  roleCompetencies?: string[];
  /** The selected job's brief (see jobs/brief.ts). Background only, never a source of claims. */
  jobBrief?: string | null;
}

const modelSentenceSchema = z.object({
  text: z.string(),
  /** Aliases of the facts this sentence rests on, e.g. ["F3"]. */
  factRefs: z.array(z.string()),
  /** What the candidate should supply when no fact covers this claim. Null when cited or framing. */
  gap: z.string().nullable(),
  /** Connective or structural words that make no claim about the candidate. */
  framing: z.boolean(),
  part: z.enum(ANSWER_PARTS).nullable(),
});
export const suggestionOutputSchema = z.object({ sentences: z.array(modelSentenceSchema) });
export type SuggestionOutput = z.infer<typeof suggestionOutputSchema>;

const METHOD_GUIDE: Record<Methodology, string> = {
  classic:
    "Shape the answer as STAR: one or two sentences of Situation and Task, most of the answer on the candidate's own Actions, then a measurable Result. Leave part null on every sentence.",
  demo:
    "Shape the answer as a demo of the candidate: open with a one-sentence headline that states the outcome (with a number when a fact has one), then how they got there, then one proof point, then an optional short hand-off back to the interviewer. Set part on every sentence to headline, how, proof or handoff. Use at most one check-in, and only if the answer runs long.",
};

/** Longest framing sentence allowed; anything longer is probably making a claim. */
export const MAX_FRAMING_WORDS = 20;
export const DEFAULT_GAP = "No verified fact backs this. Add one to your profile, or say something you can back up.";
const MAX_SENTENCES = 24;

export function factAlias(index: number): string {
  return `F${index + 1}`;
}

/** The stable part of the prompt: rules, methodology and the verified facts. Cached across questions. */
export function suggestionSystemPrompt(methodology: Methodology, facts: readonly VerifiedFact[]): string {
  const factLines = facts.length
    ? facts.map((f, i) => `${factAlias(i)} [${f.type}] ${f.text}`).join("\n")
    : "(none verified yet)";
  return `You are an interview coach writing a stronger version of a candidate's spoken answer, in their voice, in the first person.

The candidate may only claim what the verified facts below support. Rules:
- Every sentence that says something about the candidate (what they did, led, achieved, know, or any number) must list the aliases of the facts it rests on in factRefs, e.g. ["F2"]. Cite only aliases from the list. Never invent, round or combine numbers beyond what a fact states.
- If the answer needs a claim no fact supports, still write the sentence as the candidate would say it, leave factRefs empty, and set gap to a short note of what the candidate must supply (for example "the team size" or "a metric for the outcome").
- framing is true only for short connective sentences that make no claim at all ("Here's how I'd approach it."). Never use framing to slip in a claim.
- Keep what was good in the original answer. Fix what the scorer flagged. If there is no original answer, write one from scratch from the verified facts. Spoken length: about 60 to 120 seconds.
- ${METHOD_GUIDE[methodology]}

Verified facts:
${factLines}`;
}

/**
 * The citation rule for one sentence, shared by model output and the user's
 * own edits: a sentence that makes a claim without at least one verified fact
 * becomes a gap. Framing that contains a number or runs long is treated as a claim.
 */
export function checkSentence(
  input: { text: string; factIds: readonly string[]; gap: string | null; framing: boolean; part?: AnswerPart | null },
  methodology: Methodology,
): CitedSentence {
  const text = input.text.trim();
  const factIds = [...new Set(input.factIds)];
  const words = text.split(/\s+/).filter(Boolean).length;
  const framing = input.framing && factIds.length === 0 && !/\d/.test(text) && words <= MAX_FRAMING_WORDS;
  let gap = input.gap?.trim() || null;
  if (!framing && factIds.length === 0) gap ??= DEFAULT_GAP;
  const sentence: CitedSentence = { text, factIds, gap, framing };
  if (methodology === "demo" && input.part) sentence.part = input.part;
  return sentence;
}

/**
 * Turns model output into stored sentences, enforcing the citation rule in code:
 * unknown aliases are dropped, and a sentence that makes a claim without at
 * least one verified fact becomes a gap.
 */
export function enforceCitations(
  output: SuggestionOutput,
  facts: readonly VerifiedFact[],
  methodology: Methodology,
): { sentences: CitedSentence[]; gaps: number; droppedRefs: number } {
  const byAlias = new Map(facts.map((f, i) => [factAlias(i).toUpperCase(), f.id]));
  let droppedRefs = 0;
  const sentences: CitedSentence[] = [];
  for (const s of output.sentences.slice(0, MAX_SENTENCES)) {
    if (!s.text.trim()) continue;
    const factIds: string[] = [];
    for (const ref of s.factRefs) {
      const id = byAlias.get(ref.trim().toUpperCase());
      if (id === undefined) droppedRefs += 1;
      else factIds.push(id);
    }
    sentences.push(checkSentence({ text: s.text, factIds, gap: s.gap, framing: s.framing, part: s.part }, methodology));
  }
  return { sentences, gaps: sentences.filter((s) => s.gap).length, droppedRefs };
}

/**
 * Re-checks a stored answer against the facts verified now: citations of facts
 * that were deleted or unverified are dropped, and any claim left without one
 * becomes a gap. Used whenever an answer is saved to or edited in the library.
 */
export function enforceStoredAnswer(
  sentences: readonly CitedSentence[],
  verifiedIds: ReadonlySet<string>,
  methodology: Methodology,
): { sentences: CitedSentence[]; gaps: number; droppedRefs: number } {
  let droppedRefs = 0;
  const out: CitedSentence[] = [];
  for (const s of sentences.slice(0, MAX_SENTENCES * 2)) {
    if (!s.text.trim()) continue;
    const kept = s.factIds.filter((id) => verifiedIds.has(id));
    droppedRefs += new Set(s.factIds).size - new Set(kept).size;
    // A citation that was dropped means the old gap note (if any) no longer explains anything: use the default.
    const gap = kept.length === 0 && s.factIds.length > 0 ? null : s.gap;
    out.push(checkSentence({ ...s, factIds: kept, gap }, methodology));
  }
  return { sentences: out, gaps: out.filter((s) => s.gap).length, droppedRefs };
}

/** The user turn for a suggested answer: question, the candidate's answer (or a note that there is none), fixes, competencies and job context. */
export function suggestionInput(req: SuggestRequest): string {
  const answer = req.answer.trim() ? req.answer : "(No answer yet. Write the answer from scratch.)";
  const parts = [`<question category="${req.category}">\n${req.question}\n</question>`, `<answer>\n${answer}\n</answer>`];
  if (req.fixes.length) parts.push(`Scorer's fixes:\n${req.fixes.map((f) => `- ${f}`).join("\n")}`);
  if (req.roleCompetencies?.length) parts.push(`Role competencies: ${req.roleCompetencies.join(", ")}`);
  const job = jobContextBlock(req.jobBrief);
  if (job) parts.push(job);
  return parts.join("\n\n");
}

/** Writes a suggested answer. The question, answer and verified facts are sent to the Claude API. */
export async function suggestAnswer(
  client: ClaudeClient,
  req: SuggestRequest,
  effort: Effort = "medium",
): Promise<{ sentences: CitedSentence[]; gaps: number; droppedRefs: number; model: string }> {
  const { data, model } = await client.generateStructured({
    feature: "suggest-answer",
    system: suggestionSystemPrompt(req.methodology, req.facts),
    input: suggestionInput(req),
    schema: suggestionOutputSchema,
    effort,
  });
  return { ...enforceCitations(data, req.facts, req.methodology), model };
}
