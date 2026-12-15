import { z } from "zod";
import { QUESTION_CATEGORIES, type JobAnalysis, type QuestionCategory } from "../db/schema";
import type { ClaudeClient, Effort } from "./client";

/*
 * Job-description targeting. One call reads the job description and returns
 * the competencies it asks for, how relevant each bank question is to them,
 * and a few predicted questions for competencies the bank does not cover.
 * Bank questions are referred to by alias (Q1, Q2, ...); references are
 * resolved and checked in code, never trusted.
 */

export interface BankQuestionRef {
  id: string;
  text: string;
  category: QuestionCategory;
  competencies: readonly string[];
}

/** Most bank questions sent in one call. Larger banks send the most recent ones. */
export const MAX_BANK_QUESTIONS = 400;
export const MAX_COMPETENCIES = 12;
export const MAX_PREDICTED = 10;

const analysisOutputSchema = z.object({
  company: z.string().nullable(),
  title: z.string().nullable(),
  summary: z.string(),
  competencies: z.array(
    z.object({
      name: z.string(),
      weight: z.number().int().min(1).max(3),
      evidence: z.string(),
    }),
  ),
  relevantQuestions: z.array(
    z.object({
      ref: z.string(),
      relevance: z.number().int().min(1).max(3),
      competencies: z.array(z.string()),
    }),
  ),
  predictedQuestions: z.array(
    z.object({
      question: z.string(),
      category: z.enum(QUESTION_CATEGORIES),
      competencies: z.array(z.string()),
    }),
  ),
});
export type AnalysisOutput = z.infer<typeof analysisOutputSchema>;

export interface JobAnalysisResult {
  company: string | null;
  title: string | null;
  analysis: JobAnalysis;
  /** Bank questions relevant to the role, by id. Irrelevant questions are absent. */
  relevant: { questionId: string; relevance: number; competencies: string[] }[];
  predicted: { question: string; category: QuestionCategory; competencies: string[] }[];
  model: string;
}

const SYSTEM = `You help a job candidate prepare for interviews for one specific role.

You get the job description and the candidate's bank of interview questions (each with an alias such as Q3). Return:
- company and title: as the job description states them, or null.
- summary: two sentences on what this role is for and what the hiring team will probe.
- competencies: the ${MAX_COMPETENCIES} or fewer skills or qualities the interviews will test, as short labels such as "stakeholder management" or "technical discovery". weight 3 = core to the role, 2 = important, 1 = nice to have. evidence = the job description's own words it rests on, copied exactly (at most about 25 words).
- relevantQuestions: bank questions likely to come up for this role or that practice one of its competencies. relevance 3 = directly tests a core competency, 2 = tests an important one, 1 = loosely related. competencies = the names from your competencies list it tests. Leave out irrelevant questions. Use only aliases from the bank.
- predictedQuestions: up to ${MAX_PREDICTED} questions an interviewer for this role is likely to ask that the bank does not already cover, focused on weight 3 and 2 competencies. category is one of behavioral, technical, situational, motivation, curveball, closing.
Never invent requirements the job description does not state.`;

export function bankAlias(index: number): string {
  return `Q${index + 1}`;
}

function bankBlock(bank: readonly BankQuestionRef[]): string {
  if (bank.length === 0) return "(the bank is empty)";
  return bank
    .map((q, i) => `${bankAlias(i)} [${q.category}${q.competencies.length ? `; ${q.competencies.join(", ")}` : ""}] ${q.text}`)
    .join("\n");
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Checks and cleans the model's output: drops unknown aliases and duplicate
 * references, keeps the highest relevance per question, maps competency names
 * onto the returned list (case-insensitively) and drops predicted questions
 * that repeat a bank question word for word.
 */
export function resolveAnalysis(output: AnalysisOutput, bank: readonly BankQuestionRef[]): Omit<JobAnalysisResult, "model"> {
  const competencies: JobAnalysis["competencies"] = [];
  const canonical = new Map<string, string>();
  for (const c of output.competencies) {
    const name = c.name.trim();
    if (!name || canonical.has(norm(name)) || competencies.length >= MAX_COMPETENCIES) continue;
    canonical.set(norm(name), name);
    competencies.push({ name, weight: c.weight, evidence: c.evidence.trim() });
  }
  competencies.sort((a, b) => b.weight - a.weight);
  const mapCompetencies = (names: readonly string[]) => [
    ...new Set(names.map((n) => canonical.get(norm(n))).filter((n): n is string => Boolean(n))),
  ];

  const byAlias = new Map(bank.map((q, i) => [bankAlias(i), q.id]));
  const relevant = new Map<string, { questionId: string; relevance: number; competencies: string[] }>();
  for (const r of output.relevantQuestions) {
    const questionId = byAlias.get(r.ref.trim().toUpperCase());
    if (!questionId) continue;
    const prev = relevant.get(questionId);
    const comps = mapCompetencies(r.competencies);
    if (!prev || r.relevance > prev.relevance) relevant.set(questionId, { questionId, relevance: r.relevance, competencies: comps });
  }

  const bankTexts = new Set(bank.map((q) => norm(q.text)));
  const seen = new Set<string>();
  const predicted = output.predictedQuestions
    .map((p) => ({ question: p.question.trim(), category: p.category, competencies: mapCompetencies(p.competencies) }))
    .filter((p) => {
      const key = norm(p.question);
      if (!p.question || bankTexts.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_PREDICTED);

  return {
    company: output.company?.trim() || null,
    title: output.title?.trim() || null,
    analysis: { summary: output.summary.trim(), competencies },
    relevant: [...relevant.values()],
    predicted,
  };
}

/** Analyzes one job description against the bank. The job description and bank questions are sent to the Claude API. */
export async function analyzeJob(
  client: ClaudeClient,
  jobDescription: string,
  bank: readonly BankQuestionRef[],
  effort: Effort = "high",
): Promise<JobAnalysisResult> {
  const sent = bank.slice(-MAX_BANK_QUESTIONS);
  const { data, model } = await client.generateStructured({
    feature: "analyze-job",
    system: SYSTEM,
    input: `<job_description>\n${jobDescription}\n</job_description>\n\n<question_bank>\n${bankBlock(sent)}\n</question_bank>`,
    schema: analysisOutputSchema,
    effort,
  });
  return { ...resolveAnalysis(data, sent), model };
}
