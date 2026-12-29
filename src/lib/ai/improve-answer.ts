import type { CitedSentence, Methodology } from "../db/schema";
import { numbersIn } from "./clean-answer";
import type { ClaudeClient, Effort } from "./client";
import {
  DEFAULT_GAP,
  enforceCitations,
  factAlias,
  suggestionInput,
  suggestionOutputSchema,
  suggestionSystemPrompt,
  type SuggestRequest,
  type VerifiedFact,
} from "./suggest-answer";

/*
 * A new version of a best answer: "clean" keeps the user's points and wording
 * and only tightens them; "best" starts fresh from the verified facts. Neither
 * is trusted. Citations are checked in code like every suggested answer, and a
 * figure that is not in the facts a sentence cites turns it into a gap, so a
 * missing number is never quietly filled in.
 */

export const UNBACKED_NUMBER_GAP = "The number here is not in the fact behind it. Put in the real figure, or cite the fact that has it.";

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMBER_WORD = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${SMALL.slice(1, 10).join("|")}))?|(${SMALL.join("|")}))\\b`, "gi");

/** Figures written as words, as digits: "seventy-four" is "74". */
function wordNumbers(text: string): string[] {
  return [...text.matchAll(NUMBER_WORD)].map(([, tens, unit, small]) =>
    String(tens ? (TENS.indexOf(tens.toLowerCase()) + 2) * 10 + (unit ? SMALL.indexOf(unit.toLowerCase()) : 0) : SMALL.indexOf((small ?? "").toLowerCase())),
  );
}

/** Below this, a number word is ordinary speech ("one shared demo", "two things"), not a figure to check. */
const FIRST_CHECKED_WORD = 10;

/** Marks a cited sentence as a gap when it states a figure none of its facts has. */
export function flagUnbackedNumbers(sentences: readonly CitedSentence[], facts: readonly VerifiedFact[]): CitedSentence[] {
  const byId = new Map(facts.map((f) => [f.id, f.text]));
  return sentences.map((s) => {
    if (s.gap || s.framing) return s;
    const backing = s.factIds.map((id) => byId.get(id) ?? "").join(" ");
    const known = new Set([...numbersIn(backing), ...wordNumbers(backing)]);
    const said = [...numbersIn(s.text), ...wordNumbers(s.text).filter((n) => Number(n) >= FIRST_CHECKED_WORD)];
    return said.some((n) => !known.has(n)) ? { ...s, gap: UNBACKED_NUMBER_GAP } : s;
  });
}

const CLEAN_SHAPE: Record<Methodology, string> = {
  classic: "Keep the order situation, action, result, with the result last. Leave part null on every sentence.",
  demo: "Open with the outcome, then how they got there, then one proof point, then a short close. Set part on every sentence to headline, how, proof or handoff.",
};

export function cleanBestAnswerPrompt(methodology: Methodology, facts: readonly VerifiedFact[]): string {
  const factLines = facts.length ? facts.map((f, i) => `${factAlias(i)} [${f.type}] ${f.text}`).join("\n") : "(none verified yet)";
  return `You are an interview coach tightening a candidate's prepared answer. It is theirs: keep their points and their wording, in the first person.

- Cut repeats, filler and detail that does not serve the question. Put the points in a better order and end on a clear line. Never make it longer.
- Add no new point, example, name or number. Verified facts are there to cite, not to add new material.
- Every sentence that says something about the candidate must list the aliases of the facts it rests on in factRefs, e.g. ["F2"]. Cite only aliases from the list. Never round, change or combine numbers.
- A sentence marked "still missing" has no proof yet. Keep its point, leave factRefs empty and set gap to what the candidate must supply. If a verified fact now backs it, cite the fact and set gap to null. Never guess what is missing.
- framing is true only for short linking sentences that claim nothing at all.
- ${CLEAN_SHAPE[methodology]}

Verified facts:
${factLines}`;
}

export interface CleanBestRequest {
  methodology: Methodology;
  question: string;
  /** The best answer as it is now. */
  answer: readonly CitedSentence[];
  facts: readonly VerifiedFact[];
}

export function cleanBestAnswerInput(req: CleanBestRequest): string {
  const alias = new Map(req.facts.map((f, i) => [f.id, factAlias(i)]));
  const lines = req.answer.map((s) => {
    const refs = s.factIds.flatMap((id) => alias.get(id) ?? []);
    const open = s.gap ?? (!s.framing && !refs.length ? DEFAULT_GAP : null);
    return `- ${s.text}${refs.length ? ` [${refs.join(", ")}]` : ""}${open ? ` [still missing: ${open}]` : ""}`;
  });
  return `<question>\n${req.question}\n</question>\n\n<answer>\n${lines.join("\n")}\n</answer>`;
}

export interface ImprovedAnswer {
  sentences: CitedSentence[];
  model: string;
}

/** Tightens a best answer. Only the question, that answer and the verified facts are sent. */
export async function cleanBestAnswer(client: ClaudeClient, req: CleanBestRequest, effort: Effort = "medium"): Promise<ImprovedAnswer> {
  const { data, model } = await client.generateStructured({
    feature: "clean-best-answer",
    system: cleanBestAnswerPrompt(req.methodology, req.facts),
    input: cleanBestAnswerInput(req),
    schema: suggestionOutputSchema,
    effort,
  });
  return { sentences: flagUnbackedNumbers(enforceCitations(data, req.facts, req.methodology).sentences, req.facts), model };
}

/** Writes a best answer from scratch. The question, the user's own latest answer, the verified facts and the job's brief are sent. */
export async function writeBestAnswer(client: ClaudeClient, req: SuggestRequest, effort: Effort = "medium"): Promise<ImprovedAnswer> {
  const { data, model } = await client.generateStructured({
    feature: "write-best-answer",
    system: suggestionSystemPrompt(req.methodology, req.facts),
    input: suggestionInput(req),
    schema: suggestionOutputSchema,
    effort,
  });
  return { sentences: flagUnbackedNumbers(enforceCitations(data, req.facts, req.methodology).sentences, req.facts), model };
}
