import { z } from "zod";
import type { Methodology, QuestionCategory } from "../db/schema";
import { jobContextBlock } from "../jobs/brief";
import type { ClaudeClient, Effort } from "./client";
import { factAlias, type VerifiedFact } from "./suggest-answer";

/*
 * Clean up an answer: Claude rebuilds what the candidate actually said into a
 * tighter answer in the shape of a methodology, and says where every sentence
 * came from. The model's labels are never trusted: cleanAnswerSentences checks
 * each one in code. A sentence that claims to come from the answer must quote
 * it; a sentence that claims a fact must cite a verified one; a number that is
 * in neither the quote nor the cited facts turns the sentence into a gap. So
 * nothing reaches the screen looking like the candidate's own words unless it is.
 */

/** Where a sentence of a cleaned-up answer came from. */
export const CLEAN_SOURCES = ["answer", "fact", "added", "gap"] as const;
export type CleanSource = (typeof CLEAN_SOURCES)[number];

/** Answer parts per methodology: STAR for Classic, the five-part shape for Outcome first. */
export const CLEAN_PARTS = {
  classic: ["situation", "task", "action", "result"],
  demo: ["headline", "how", "proof", "handoff"],
} as const satisfies Record<Methodology, readonly string[]>;
export type CleanPart = (typeof CLEAN_PARTS)[Methodology][number];
export const CLEAN_PART_LABELS: Record<CleanPart, string> = {
  situation: "Situation",
  task: "Task",
  action: "Action",
  result: "Result",
  headline: "Headline",
  how: "How",
  proof: "Proof",
  handoff: "Close",
};

export interface CleanSentence {
  text: string;
  source: CleanSource;
  part: CleanPart | null;
  /** For source "answer": the words from the original answer this sentence rewords. */
  quote: string | null;
  /** For source "fact": the verified facts it rests on. */
  factIds: string[];
  /** Why Claude added it (source "added"), or what the candidate must supply (source "gap"). */
  note: string | null;
}

export interface CleanKeyPoint {
  point: string;
  used: boolean;
  /** The part it went into when used, or why it was left out. */
  detail: string;
}

export interface CleanResult {
  sentences: CleanSentence[];
  keyPoints: CleanKeyPoint[];
  changes: string[];
}

export interface CleanRequest {
  methodology: Methodology;
  category: QuestionCategory;
  question: string;
  answer: string;
  /** What the interviewer said just before the question, when the answer came from an interview. */
  context?: string | null;
  /** Weak rubric dimensions, as "Name: why". */
  fixes: string[];
  /** Only facts the user verified. */
  facts: readonly VerifiedFact[];
  jobBrief?: string | null;
}

const MAX_SENTENCES = 20;
const MAX_KEY_POINTS = 12;
const MAX_CHANGES = 6;
/** Shortest quote that counts as taken from the answer; shorter ones match by chance. */
const MIN_QUOTE_WORDS = 3;
export const UNSOURCED_NUMBER_NOTE = "This number is not in your answer or your verified facts. Put in the real figure, or leave the number out.";
export const UNQUOTED_NOTE = "Claude said this came from your answer, but the words are not there. Treat it as added.";
const DEFAULT_GAP = "Supply this yourself; Claude will not guess it.";

const modelSentenceSchema = z.object({
  text: z.string(),
  source: z.enum(CLEAN_SOURCES),
  part: z.string().nullable(),
  quote: z.string().nullable(),
  factRefs: z.array(z.string()),
  note: z.string().nullable(),
});
export const cleanOutputSchema = z.object({
  sentences: z.array(modelSentenceSchema),
  keyPoints: z.array(z.object({ point: z.string(), used: z.boolean(), detail: z.string() })),
  changes: z.array(z.string()),
});
export type CleanOutput = z.infer<typeof cleanOutputSchema>;

const METHOD_GUIDE: Record<Methodology, string> = {
  classic:
    "Shape it as STAR. Set part on every sentence to situation, task, action or result: one or two sentences of situation and task, most of the answer on what the candidate did, then the result. The result comes last.",
  demo:
    "Shape it as Outcome first. Set part on every sentence to headline, how, proof or handoff: open with one sentence that states the outcome (with a number only if the answer or a fact has one), then the two or three moves that got there, then one concrete proof point, then a short close tied to the role. Use at most one check-in with the interviewer.",
};

export function cleanSystemPrompt(methodology: Methodology, facts: readonly VerifiedFact[]): string {
  const factLines = facts.length ? facts.map((f, i) => `${factAlias(i)} [${f.type}] ${f.text}`).join("\n") : "(none verified yet)";
  return `You are an interview coach. Rebuild the candidate's spoken answer into a clean, well-shaped answer, in their voice, in the first person, using their own key points.

Rules for every sentence:
- source "answer": the sentence rewords something the candidate said. Put the exact words from the answer it comes from in quote (copy them, at least ${MIN_QUOTE_WORDS} words, no ellipsis). Keep their phrasing where it works.
- source "fact": the sentence rests on a verified fact below. List its aliases in factRefs, e.g. ["F2"].
- source "added": you added it and the candidate did not say it, such as a linking sentence or a line on why it mattered. Say in note why you added it. Never add a claim about what the candidate did, led or achieved this way.
- source "gap": the answer needs something the candidate did not give and no fact covers, usually a number. Write the sentence with ___ where it goes, and say in note what they must supply.
- Never invent, round or combine numbers. A number may appear only if the candidate said it in the answer or it is in a cited fact.
- Drop fillers, false starts and repeats. Keep it about what the candidate did: "I" for their own actions.
- Spoken length about 60 to 120 seconds (roughly 150 to 280 words). Leave out detail that does not serve this question; list it as a key point not used.
- ${METHOD_GUIDE[methodology]}

Also return:
- keyPoints: the candidate's main points in the order they said them, each with used true or false and detail (the part it went into, or in a few words why it was left out).
- changes: up to ${MAX_CHANGES} short lines on what you changed and why, including how you handled the scorer's fixes.

Verified facts:
${factLines}`;
}

export function cleanInput(req: CleanRequest): string {
  const parts = [`<question category="${req.category}">\n${req.question}\n</question>`];
  if (req.context?.trim()) parts.push(`<just_before>\n${req.context}\n</just_before>`);
  parts.push(`<answer>\n${req.answer}\n</answer>`);
  if (req.fixes.length) parts.push(`Scorer's fixes:\n${req.fixes.map((f) => `- ${f}`).join("\n")}`);
  const job = jobContextBlock(req.jobBrief);
  if (job) parts.push(job);
  return parts.join("\n\n");
}

/** Lower case, letters, digits and single spaces only, so a quote matches whatever the punctuation. */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9%$]+/g, " ")
    .trim();
}

/** Figures in a text, normalized ("1,200" and "1200" match). Number words are left to the prompt. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,.]*/g)].map((m) => m[0].replace(/[,]/g, "").replace(/\.$/, ""));
}

function cleanPart(methodology: Methodology, part: string | null): CleanPart | null {
  const allowed: readonly string[] = CLEAN_PARTS[methodology];
  const p = part?.trim().toLowerCase() ?? "";
  return allowed.includes(p) ? (p as CleanPart) : null;
}

/**
 * Checks every sentence's source in code. Returns the sentences as they may be
 * shown: unknown fact aliases dropped, a fact sentence with no valid fact
 * becomes a gap, an "answer" sentence whose quote is not in the answer becomes
 * "added", and a sentence with a figure found neither in its cited facts nor
 * (for a sentence from the answer) in the answer becomes a gap.
 */
export function cleanAnswerSentences(
  output: CleanOutput,
  answer: string,
  facts: readonly VerifiedFact[],
  methodology: Methodology,
): { sentences: CleanSentence[]; downgraded: number } {
  const byAlias = new Map(facts.map((f, i) => [factAlias(i).toUpperCase(), f]));
  const haystack = ` ${normalizeForMatch(answer)} `;
  let downgraded = 0;
  const sentences: CleanSentence[] = [];
  for (const s of output.sentences.slice(0, MAX_SENTENCES)) {
    const text = s.text.trim();
    if (!text) continue;
    const part = cleanPart(methodology, s.part);
    const cited = s.factRefs.map((r) => byAlias.get(r.trim().toUpperCase())).filter((f): f is VerifiedFact => f !== undefined);
    const quoteNorm = normalizeForMatch(s.quote ?? "");
    const quoteOk = quoteNorm.split(" ").filter(Boolean).length >= MIN_QUOTE_WORDS && haystack.includes(` ${quoteNorm} `);
    let source: CleanSource = s.source;
    let note = s.note?.trim() || null;
    if (source === "answer" && !quoteOk) {
      source = "added";
      note = UNQUOTED_NOTE;
      downgraded += 1;
    }
    if (source === "fact" && cited.length === 0) {
      source = "gap";
      note = note ?? DEFAULT_GAP;
      downgraded += 1;
    }
    // A sentence from your answer may use any figure you said; anything else needs a cited fact.
    const backing = [source === "answer" ? answer : "", ...cited.map((f) => f.text)].join(" ");
    const allowedNumbers = new Set(numbersIn(backing));
    if (source !== "gap" && numbersIn(text).some((n) => !allowedNumbers.has(n))) {
      source = "gap";
      note = UNSOURCED_NUMBER_NOTE;
      downgraded += 1;
    }
    if (source === "gap") note ??= DEFAULT_GAP;
    sentences.push({
      text,
      source,
      part,
      quote: source === "answer" ? (s.quote?.trim() ?? null) : null,
      factIds: source === "fact" ? [...new Set(cited.map((f) => f.id))] : [],
      note: source === "answer" ? null : note,
    });
  }
  return { sentences, downgraded };
}

/** Rebuilds an answer. The question, the answer, the scorer's notes and the verified facts are sent to the Claude API. */
export async function cleanAnswer(
  client: ClaudeClient,
  req: CleanRequest,
  effort: Effort = "medium",
): Promise<CleanResult & { model: string; downgraded: number }> {
  const { data, model } = await client.generateStructured({
    feature: "clean-answer",
    system: cleanSystemPrompt(req.methodology, req.facts),
    input: cleanInput(req),
    schema: cleanOutputSchema,
    effort,
  });
  const { sentences, downgraded } = cleanAnswerSentences(data, req.answer, req.facts, req.methodology);
  return {
    sentences,
    keyPoints: data.keyPoints
      .slice(0, MAX_KEY_POINTS)
      .map((k) => ({ point: k.point.trim(), used: k.used, detail: k.detail.trim() }))
      .filter((k) => k.point),
    changes: data.changes.map((c) => c.trim()).filter(Boolean).slice(0, MAX_CHANGES),
    model,
    downgraded,
  };
}
