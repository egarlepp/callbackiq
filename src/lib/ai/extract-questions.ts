import { z } from "zod";
import { QUESTION_CATEGORIES } from "../db/schema";
import type { ClaudeClient, Effort } from "./client";

export const extractedQuestionSchema = z.object({
  /** The question rewritten as one clean, self-contained question. */
  question: z.string().min(1),
  /** The interviewer's words as they appear in the source, for the review screen. */
  verbatim: z.string(),
  /** The candidate's reply, copied from the source; empty when the source has none (e.g. notes). */
  answer: z.string(),
  /** Name of the interviewer who asked it, or null if the source doesn't say. */
  askedBy: z.string().nullable(),
  category: z.enum(QUESTION_CATEGORIES),
  competencies: z.array(z.string()),
  /** Names from the user's category list (or, when none fits, one new name it proposes). */
  categories: z.array(z.string()).default([]),
  /** Zero-based index of the earlier question in this list that this one follows up on. */
  followUpOf: z.number().int().min(0).nullable(),
  difficulty: z.number().int().min(1).max(5),
  /** What the interviewer said just before asking, copied from the source; empty when there is nothing relevant. */
  context: z.string(),
});
export type ExtractedQuestion = z.input<typeof extractedQuestionSchema>;

export const MAX_CANDIDATE_QUESTIONS = 20;
export const MAX_COULD_HAVE_ASKED = 5;

export const extractionResultSchema = z.object({
  questions: z.array(extractedQuestionSchema),
  interviewers: z.array(z.object({ name: z.string(), title: z.string().nullable() })),
  /** Questions the candidate asked the interviewers, with what was said back. */
  candidateQuestions: z
    .array(
      z.object({
        /** The candidate's question as one clean question. */
        question: z.string(),
        /** What the interviewer said back, in short; empty when it went unanswered. */
        answer: z.string(),
        /** The interviewer who answered, or null if the source doesn't say. */
        answeredBy: z.string().nullable(),
      }),
    )
    .default([]),
  /** Questions the candidate did not ask but the call left open. */
  couldHaveAsked: z.array(z.object({ question: z.string(), why: z.string() })).default([]),
});
export type ExtractionResult = z.input<typeof extractionResultSchema>;

export interface SourceMetadata {
  company?: string;
  role?: string;
  interviewers?: string[];
  /** "recording" is local speech-to-text of a whole interview: no speaker labels, paragraph breaks at pauses. */
  format: "markdown" | "text" | "notes" | "recording";
  /** Speaker names were added at each turn ("Name: ..."), by Claude or by the user. */
  speakersLabeled?: boolean;
  /** The user's question categories, such as "Hiring: finding and closing people". */
  categories?: { name: string; description: string | null }[];
}

const LABELED_NOTE = `Speaker names were added at the start of each turn, as "Name: ...". "You" is the candidate; the other names are interviewers ("Unknown speaker" or "Speaker 1" when no one knew who it was). The labels were made after the interview and can be wrong now and then: when a line plainly doesn't fit its label (an interviewer "answering" with the candidate's own story), trust what is said. A turn often runs across several paragraphs; a paragraph with no name continues the turn above it. The candidate's answer is all of their paragraphs until an interviewer asks the next question; leave out short acknowledgements from the other side ("Mm-hmm.", "Right.") in between.`;

const RECORDING_NOTE =
  "This source is an automatic transcript of a recorded interview. It has no speaker labels and may mishear words; a paragraph break marks a pause. Work out who is speaking from what is said: interviewers ask, the candidate answers about their own experience. Copy answers as transcribed, without correcting them.";

const LABELED_RECORDING_NOTE =
  "This source is an automatic transcript of a recorded interview and may mishear words; a paragraph break marks a pause. Copy answers as transcribed, without correcting them.";

const SYSTEM = `You extract interview questions from transcripts and notes written by a job candidate.

Return every question an interviewer asked the candidate. Rules:
- Include only questions put to the candidate. Ignore small talk ("how are you?"), logistics, and questions the candidate asked the interviewer.
- Split a multi-part question into separate questions, and link each later part with followUpOf.
- A follow-up that probes the candidate's previous answer ("what data did you use?") is its own question, with followUpOf set to the question it follows.
- Notes may paraphrase ("Ruth asked about a launch that went wrong"). Turn these into the question as it was most likely asked.
- "question" is one clean, self-contained question. "verbatim" is the source text it came from, copied exactly.
- "answer" is the candidate's reply to that question, copied from the source without rewording; drop only timestamps and speaker labels. Use an empty string when the source has no reply. When a later follow-up interrupts, the answer stops there.
- askedBy is the interviewer's name when the source shows it, otherwise null. Never guess a name.
- category: behavioral (past experience), technical (knowledge or design), situational (hypothetical "what would you do"), motivation (why this company or role), curveball (estimation, brain teasers, unusual questions), closing (the end-of-interview invitation, such as "what questions do you have for us?" or "what do you want to understand more about?").
- competencies: 1 to 3 short skill labels the question tests, such as "stakeholder management".
- categories: 0 to 3 names from the user's category list (given before the source) for the part of the job the question tests, such as hiring or coaching, copied exactly as listed. Only when nothing on the list fits, give one short new name (one to three words) instead. With no list given, return an empty array.
- difficulty: 1 (warm-up) to 5 (very hard).
- context: the interviewer's own words from the turns just before the question that the candidate could refer back to, such as a problem the team has or a goal they mentioned; at most about 80 words, copied without rewording. Use an empty string when there is nothing relevant.
- interviewers: everyone who asked at least one question, with their title if the source gives it.

Also return, apart from that list:
- candidateQuestions: every real question the candidate asked the interviewers about the job, team, company or process, in the order asked, at most ${MAX_CANDIDATE_QUESTIONS}. Leave out small talk, logistics and "does that make sense?" style check-ins. "question" is the candidate's question as one clean question. "answer" is what the interviewer said back, in at most 70 words, keeping their own figures, names and phrases and adding nothing; an empty string when it went unanswered. answeredBy is the interviewer's name when the source shows it, otherwise null.
- couldHaveAsked: up to ${MAX_COULD_HAVE_ASKED} questions the candidate did not ask but that the call left open, each tied to something an interviewer actually said (a problem, a goal, a number, a change they mentioned and nobody followed up on). "question" is how the candidate could have asked it, at most 30 words. "why" names that moment in at most 25 words. Return fewer, or none, when the source gives nothing to build on; never a generic question that would fit any interview.
Never invent questions that are not in the source.`;

/** Extracts questions from one transcript or set of notes. The text is sent to the Claude API. */
export async function extractQuestions(
  client: ClaudeClient,
  sourceText: string,
  metadata: SourceMetadata,
  effort: Effort = "high",
): Promise<ExtractionResult> {
  if (sourceText.trim().length === 0) return { questions: [], interviewers: [], candidateQuestions: [], couldHaveAsked: [] };
  const context = [
    `Source format: ${metadata.format}`,
    metadata.format === "recording" ? (metadata.speakersLabeled ? LABELED_RECORDING_NOTE : RECORDING_NOTE) : null,
    metadata.speakersLabeled ? LABELED_NOTE : null,
    metadata.company ? `Company: ${metadata.company}` : null,
    metadata.role ? `Role: ${metadata.role}` : null,
    metadata.interviewers?.length ? `Known interviewers: ${metadata.interviewers.join(", ")}` : null,
    metadata.categories?.length
      ? `The user's question categories:\n${metadata.categories.map((c) => `- ${c.name}${c.description ? `: ${c.description}` : ""}`).join("\n")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  const { data } = await client.generateStructured({
    feature: "extract-questions",
    system: SYSTEM,
    input: `${context}\n\n<source>\n${sourceText}\n</source>`,
    schema: extractionResultSchema,
    effort,
    // Answers are copied out of the transcript, so long interviews need room.
    maxTokens: 32_000,
  });
  return validateFollowUps(data);
}

const clean = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

/** Drops follow-up links that point forward or out of range, which would break the review screen. */
export function validateFollowUps(result: ExtractionResult): ExtractionResult {
  return {
    ...result,
    candidateQuestions: (result.candidateQuestions ?? [])
      .map((q) => ({ question: clean(q.question, 300), answer: clean(q.answer, 1200), answeredBy: q.answeredBy?.trim() || null }))
      .filter((q) => q.question)
      .slice(0, MAX_CANDIDATE_QUESTIONS),
    couldHaveAsked: (result.couldHaveAsked ?? [])
      .map((q) => ({ question: clean(q.question, 300), why: clean(q.why, 300) }))
      .filter((q) => q.question)
      .slice(0, MAX_COULD_HAVE_ASKED),
    questions: result.questions.map((q, i) =>
      q.followUpOf !== null && (q.followUpOf >= i || q.followUpOf < 0) ? { ...q, followUpOf: null } : q,
    ),
  };
}
