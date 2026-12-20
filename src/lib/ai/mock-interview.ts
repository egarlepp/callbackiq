import { jobContextBlock } from "../jobs/brief";
import { z } from "zod";
import type { Methodology } from "../db/schema";
import type { ClaudeClient } from "./client";

/*
 * The two Claude calls a mock interview makes on top of normal scoring:
 *   - after each main answer, whether an interviewer would follow up, and with what;
 *   - at the end, a debrief that reads the whole conversation.
 * Neither call sees the candidate's profile facts, only the questions and answers.
 * Attempts are referred to by alias (A1, A2, ...); references are checked in code.
 */

export const MAX_FOLLOW_UP_CHARS = 300;

const followUpSchema = z.object({
  followUp: z.string().nullable(),
  /** Why the interviewer would (or would not) probe, for the debrief. Never shown as a score. */
  reason: z.string(),
});

const FOLLOW_UP_SYSTEM = `You are an experienced interviewer running a realistic mock interview for a candidate.

You get one question you asked, the candidate's spoken answer (a transcript, so ignore small transcription errors), and the competencies the role is hiring for.
Decide whether a real interviewer would ask one short follow-up before moving on. Follow up when the answer:
- skipped the candidate's own actions or the result, or gave no number where one was expected;
- made a claim worth testing ("we doubled pipeline": how, and what was your part?);
- touched a core competency only lightly.
Do not follow up on a complete, specific answer, on a closing question, or just to be thorough. Most answers need none.

Return followUp as the exact words you would say (one or two sentences, conversational, at most 40 words), or null for no follow-up. reason is one sentence.`;

export interface FollowUpRequest {
  question: string;
  answer: string;
  roleCompetencies: readonly string[];
  /** The selected job's brief (see jobs/brief.ts). Background only. */
  jobBrief?: string | null;
  /** For a mock of one round: the round, who it is with and its parts. */
  round?: string | null;
}

export async function decideFollowUp(client: ClaudeClient, req: FollowUpRequest): Promise<{ followUp: string | null; reason: string }> {
  const parts = [`<question>\n${req.question}\n</question>`, `<answer>\n${req.answer}\n</answer>`];
  if (req.round) parts.push(`<round>\n${req.round}\n</round>`);
  if (req.roleCompetencies.length) parts.push(`${req.round ? "What this round judges" : "Role competencies"}: ${req.roleCompetencies.join(req.round ? "; " : ", ")}`);
  const job = jobContextBlock(req.jobBrief);
  if (job) parts.push(job);
  const { data } = await client.generateStructured({
    feature: "mock-follow-up",
    system: FOLLOW_UP_SYSTEM,
    input: parts.join("\n\n"),
    schema: followUpSchema,
    // A quick judgment between questions: the candidate is waiting.
    effort: "low",
    maxTokens: 4_000,
  });
  return { followUp: cleanFollowUp(data.followUp), reason: data.reason.trim() };
}

/** Trims a follow-up to something an interviewer would say, or null if nothing usable came back. */
export function cleanFollowUp(text: string | null): string | null {
  const t = (text ?? "").replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
  if (t.length < 8) return null;
  return t.length > MAX_FOLLOW_UP_CHARS ? `${t.slice(0, MAX_FOLLOW_UP_CHARS - 1).trimEnd()}…` : t;
}

// ── Debrief ─────────────────────────────────────────────────────────────────

export interface DebriefTurn {
  attemptId: string;
  question: string;
  /** Null when the question was skipped. */
  answer: string | null;
  isFollowUp: boolean;
  score: number | null;
}

export interface DebriefRequest {
  methodology: Methodology;
  roleTitle: string | null;
  company: string | null;
  competencies: readonly string[];
  turns: readonly DebriefTurn[];
  /** The selected job's brief (see jobs/brief.ts). Background only. */
  jobBrief?: string | null;
  /** For a mock of one round: the round, who it is with and its parts. Its competencies are what the round judges. */
  round?: string | null;
}

const debriefOutputSchema = z.object({
  impression: z.string(),
  strengths: z.array(z.string()),
  fixes: z.array(z.string()),
  competencies: z.array(
    z.object({
      name: z.string(),
      shown: z.enum(["strong", "partial", "missing"]),
      answers: z.array(z.string()),
      note: z.string(),
    }),
  ),
});
export type DebriefOutput = z.infer<typeof debriefOutputSchema>;

const METHOD_NOTES: Record<Methodology, string> = {
  classic: "The candidate is practicing Classic STAR answers: situation, task, their own actions, and a measurable result.",
  demo: "The candidate is practicing 'demo of you' answers: headline outcome first, then how, one proof point, at most one check-in, and a strong close.",
};

const DEBRIEF_SYSTEM = `You are the hiring manager debriefing a candidate straight after a mock interview. Be direct and specific; this is practice, so honesty helps more than reassurance.

You get the role, its competencies, and the whole conversation in order: each question (follow-ups are marked), the candidate's transcribed answer, and that answer's rubric score out of 100 where one exists. Answers have aliases A1, A2, ...
Return:
- impression: three or four sentences on how this conversation would land with a hiring panel, and whether it would likely earn a next round. Point at specific answers by alias.
- strengths: two to four things to keep doing, each tied to an answer.
- fixes: the three changes that would most improve the next interview, most important first. Each is one concrete instruction, not a general tip. Notice patterns across answers (the same story used twice, answers that run long, results never quantified, a weak close).
- competencies: one entry per role competency listed, using its name exactly. shown = strong, partial or missing across the whole interview; answers = the aliases that showed it; note = one sentence.
Judge only what was said. Never invent experience the candidate did not mention.`;

export function debriefAlias(index: number): string {
  return `A${index + 1}`;
}

export function debriefInput(req: DebriefRequest): string {
  const head = [
    `Role: ${req.roleTitle ?? "not specified"}${req.company ? ` at ${req.company}` : ""}`,
    req.round ? `<round>\n${req.round}\n</round>` : null,
    `${req.round ? "Competencies (what this round judges; one entry per line, using the line exactly as its name)" : "Competencies"}: ${req.competencies.length ? req.competencies.join(req.round ? "; " : ", ") : "none given; use the usual ones for this kind of role and leave competencies empty"}`,
    METHOD_NOTES[req.methodology],
    jobContextBlock(req.jobBrief),
  ]
    .filter((l): l is string => Boolean(l))
    .join("\n");
  const turns = req.turns
    .map((t, i) =>
      [
        `<turn alias="${debriefAlias(i)}"${t.isFollowUp ? ' follow_up="true"' : ""}${t.score !== null ? ` score="${t.score}"` : ""}>`,
        `Interviewer: ${t.question}`,
        `Candidate: ${t.answer ?? "(skipped)"}`,
        "</turn>",
      ].join("\n"),
    )
    .join("\n");
  return `${head}\n\n${turns}`;
}

export interface DebriefResult {
  impression: string;
  strengths: string[];
  fixes: string[];
  competencies: { name: string; shown: "strong" | "partial" | "missing"; attemptIds: string[]; note: string }[];
  model: string;
}

/** Maps aliases back to attempt ids and keeps only the role's own competencies, in the role's order. */
export function resolveDebrief(output: DebriefOutput, req: DebriefRequest): Omit<DebriefResult, "model"> {
  const byAlias = new Map(req.turns.map((t, i) => [debriefAlias(i).toLowerCase(), t.attemptId]));
  const norm = (s: string) => s.trim().toLowerCase();
  const fromModel = new Map(output.competencies.map((c) => [norm(c.name), c]));
  const clean = (xs: string[], max: number) => xs.map((x) => x.trim()).filter(Boolean).slice(0, max);
  return {
    impression: output.impression.trim(),
    strengths: clean(output.strengths, 4),
    fixes: clean(output.fixes, 3),
    competencies: req.competencies.map((name) => {
      const c = fromModel.get(norm(name));
      if (!c) return { name, shown: "missing" as const, attemptIds: [], note: "Not assessed." };
      const ids = [...new Set(c.answers.map((a) => byAlias.get(norm(a))).filter((id): id is string => Boolean(id)))];
      return { name, shown: c.shown, attemptIds: ids, note: c.note.trim() };
    }),
  };
}

export async function writeDebrief(client: ClaudeClient, req: DebriefRequest): Promise<DebriefResult> {
  const { data, model } = await client.generateStructured({
    feature: "mock-debrief",
    system: DEBRIEF_SYSTEM,
    input: debriefInput(req),
    schema: debriefOutputSchema,
    effort: "high",
  });
  return { ...resolveDebrief(data, req), model };
}
