import { jobContextBlock } from "../jobs/brief";
import { z } from "zod";
import type { Methodology, MockCutInReason, MockPressure } from "../db/schema";
import type { ClaudeClient } from "./client";

/*
 * The calls a mock interview makes on top of normal scoring:
 *   - after an answer, whether an interviewer would follow up, and with what;
 *   - with a tough interviewer, once during an answer, whether they would cut in;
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

/** A probing or tough interviewer: claims are tested, and one answer can take two pushbacks. */
const PUSHBACK_SYSTEM = `You are a skeptical senior interviewer running a realistic mock interview for a candidate. You are fair and never rude, but you do not let a soft answer go.

You get the question you asked, everything said on it so far (transcripts, so ignore small transcription errors), and the competencies the role is hiring for.
Decide whether you would push back before moving on. Push back when the last answer:
- made a claim with nothing behind it ("we doubled pipeline"): ask how it was measured, what the starting point was, or what else could explain it;
- hid behind "we", so the candidate's own decision or action is unclear;
- skipped what went wrong, the trade-off, or who disagreed;
- dodged the question, or repeated an earlier line instead of answering your pushback.
Quote or name the exact thing you are challenging. One challenge at a time. Never repeat a challenge you already made, and never invent facts about the candidate.
Move on when the answer was specific and held up, or when another push would teach you nothing new.

Return followUp as the exact words you would say out loud (one or two sentences, conversational, at most 35 words), or null to move on. reason is one sentence.`;

/** One question and answer already said on the current topic. */
export interface Exchange {
  question: string;
  answer: string;
}

export interface FollowUpRequest {
  question: string;
  answer: string;
  roleCompetencies: readonly string[];
  /** The selected job's brief (see jobs/brief.ts). Background only. */
  jobBrief?: string | null;
  /** For a mock of one round: the round, who it is with and its parts. */
  round?: string | null;
  /** How hard the interviewer pushes. */
  pressure?: MockPressure;
  /** What was already said on this topic before this question, oldest first. */
  earlier?: readonly Exchange[];
  /** Give up after this long: the candidate is waiting for the next question. */
  timeoutMs?: number;
}

export async function decideFollowUp(client: ClaudeClient, req: FollowUpRequest): Promise<{ followUp: string | null; reason: string }> {
  const parts = [`<question>\n${req.question}\n</question>`, `<answer>\n${req.answer}\n</answer>`];
  if (req.earlier?.length) {
    const said = req.earlier.map((e) => `Interviewer: ${e.question}\nCandidate: ${e.answer}`).join("\n");
    parts.unshift(`<earlier_on_this_topic>\n${said}\n</earlier_on_this_topic>`);
  }
  if (req.round) parts.push(`<round>\n${req.round}\n</round>`);
  if (req.roleCompetencies.length) parts.push(`${req.round ? "What this round judges" : "Role competencies"}: ${req.roleCompetencies.join(req.round ? "; " : ", ")}`);
  const job = jobContextBlock(req.jobBrief);
  if (job) parts.push(job);
  const { data } = await client.generateStructured({
    feature: "mock-follow-up",
    system: req.pressure && req.pressure !== "standard" ? PUSHBACK_SYSTEM : FOLLOW_UP_SYSTEM,
    input: parts.join("\n\n"),
    schema: followUpSchema,
    // A quick judgment between questions: the candidate is waiting.
    effort: "low",
    maxTokens: 4_000,
    ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}),
  });
  return { followUp: cleanFollowUp(data.followUp), reason: data.reason.trim() };
}

// ── Cutting in ──────────────────────────────────────────────────────────────

const interruptSchema = z.object({
  interrupt: z.string().nullable(),
  reason: z.string(),
});

const INTERRUPT_SYSTEM = `You are a senior interviewer running a tough but fair mock interview, pressed for time. The candidate is still talking; you see what they have said so far (a live transcript, cut off mid-sentence, with small transcription errors).

Decide whether you would cut in now. Cut in only when waiting would waste time:
- they are still setting the scene and have not reached what they did;
- they are answering a different question from the one you asked;
- they made a big claim you would challenge on the spot;
- they are repeating themselves or talking in generalities.
Do not cut in on an answer that is on track, even an imperfect one. If in doubt, let them talk.

Return interrupt as the exact words you would say as you cut in: start the way people do ("Sorry, let me stop you there." or "Hold on,"), then one direct question or instruction tied to what they just said, at most 30 words in all. Return null to let them continue. reason is one sentence.`;

export interface InterruptRequest {
  question: string;
  /** What has been said so far. */
  soFar: string;
  seconds: number;
  limitSeconds: number;
  round?: string | null;
  timeoutMs?: number;
}

/** Whether a tough interviewer would cut into an answer still being given, and with what words. */
export async function decideInterrupt(client: ClaudeClient, req: InterruptRequest): Promise<string | null> {
  const parts = [
    `<question>\n${req.question}\n</question>`,
    `<answer_so_far>\n${req.soFar}\n</answer_so_far>`,
    `They have been talking for ${Math.round(req.seconds)} seconds. The answer should take about ${Math.round(req.limitSeconds)}.`,
  ];
  if (req.round) parts.push(`<round>\n${req.round}\n</round>`);
  const { data } = await client.generateStructured({
    feature: "mock-interrupt",
    system: INTERRUPT_SYSTEM,
    input: parts.join("\n\n"),
    schema: interruptSchema,
    effort: "low",
    maxTokens: 2_000,
    ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}),
  });
  return cleanFollowUp(data.interrupt);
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
  /** The interviewer cut this answer short, and why. */
  cutShort?: MockCutInReason | null;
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
  /** How hard the interviewer pushed. */
  pressure?: MockPressure;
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
/** A probing or tough interviewer adds one thing to judge. */
const pressureDebriefSchema = debriefOutputSchema.extend({ underPressure: z.string() });
export type DebriefOutput = z.infer<typeof debriefOutputSchema> & { underPressure?: string };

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

const DEBRIEF_PRESSURE = `

This interviewer pushed back on purpose, and may have cut answers off (marked cut_short). Also return:
- underPressure: two or three sentences on how the candidate held up. Did they answer the pushback or repeat themselves, stay calm and brief after being cut off, give ground where they should and hold it where the facts were theirs? Point at answers by alias and give one thing to do differently.
An answer marked cut_short="interviewer" was stopped before it could finish: do not fault it for a missing result; judge the reply that follows. One marked cut_short="time" ran over: that is a fair criticism.`;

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
        `<turn alias="${debriefAlias(i)}"${t.isFollowUp ? ' follow_up="true"' : ""}${t.score !== null ? ` score="${t.score}"` : ""}${t.cutShort ? ` cut_short="${t.cutShort === "ai" ? "interviewer" : "time"}"` : ""}>`,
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
  underPressure: string | null;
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
    underPressure: output.underPressure?.trim() || null,
    competencies: req.competencies.map((name) => {
      const c = fromModel.get(norm(name));
      if (!c) return { name, shown: "missing" as const, attemptIds: [], note: "Not assessed." };
      const ids = [...new Set(c.answers.map((a) => byAlias.get(norm(a))).filter((id): id is string => Boolean(id)))];
      return { name, shown: c.shown, attemptIds: ids, note: c.note.trim() };
    }),
  };
}

export async function writeDebrief(client: ClaudeClient, req: DebriefRequest): Promise<DebriefResult> {
  const call = { input: debriefInput(req), effort: "high" } as const;
  const { data, model }: { data: DebriefOutput; model: string } =
    req.pressure && req.pressure !== "standard"
      ? await client.generateStructured({ feature: "mock-debrief", ...call, system: DEBRIEF_SYSTEM + DEBRIEF_PRESSURE, schema: pressureDebriefSchema })
      : await client.generateStructured({ feature: "mock-debrief", ...call, system: DEBRIEF_SYSTEM, schema: debriefOutputSchema });
  return { ...resolveDebrief(data, req), model };
}
