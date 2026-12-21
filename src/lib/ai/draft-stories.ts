import { z } from "zod";
import type { ClaudeClient } from "./client";

/*
 * Draft from my answers: Claude reads the user's longer best answers and
 * proposes stories (one real event told as Situation, Task, Action, Result),
 * or says an answer tells a story the user already has. It sends the answers'
 * text, the question each answers, the user's existing story titles, their
 * achievement facts and the competency names in use (see SECURITY.md).
 */

/** An answer shorter than this rarely holds a whole event, so it is not sent. */
export const MIN_STORY_WORDS = 60;
/** Most answers sent in one run. */
export const MAX_DRAFT_ANSWERS = 60;
/** Answer text sent per answer. */
const ANSWER_CHARS = 3_000;
/** Most stories kept from one run. */
const MAX_PROPOSED = 25;

export interface DraftAnswerInput {
  question: string;
  text: string;
}

export interface DraftContext {
  answers: readonly DraftAnswerInput[];
  /** Stories the user already has: an answer may tell one of these instead of a new story. */
  stories: readonly { title: string; headline: string | null }[];
  /** Achievement and metric facts on the Profile, verified or not. */
  achievements: readonly string[];
  /** Competency names from the user's jobs, so tags use the same words. */
  competencies: readonly string[];
}

export interface ProposedStory {
  title: string;
  headline: string | null;
  situation: string;
  task: string;
  action: string;
  result: string;
  /** Positions in the answers sent. */
  answerIndexes: number[];
  /** Positions in the achievements sent. */
  achievementIndexes: number[];
  newAchievement: string | null;
  competencies: string[];
}

export interface DraftOutcome {
  stories: ProposedStory[];
  /** Answers that tell a story the user already has: answer position, story position. */
  fits: { answerIndex: number; storyIndex: number }[];
}

const outputSchema = z.object({
  stories: z.array(
    z.object({
      title: z.string(),
      headline: z.string(),
      situation: z.string(),
      task: z.string(),
      action: z.string(),
      result: z.string(),
      answers: z.array(z.number().int()),
      achievements: z.array(z.number().int()),
      newAchievement: z.string(),
      competencies: z.array(z.string()),
    }),
  ),
  fitsExisting: z.array(z.object({ answer: z.number().int(), story: z.number().int() })),
});

const SYSTEM = `You help a job candidate turn their interview answers into stories they can reuse.

A story is ONE specific real event from the candidate's work: a situation, the task they had, what they did, and the result, ideally with a number. An opinion, a philosophy ("I believe in coaching"), a list of habits, or a plan for a future job is not a story. One answer can hold at most one story; several answers can tell the same story to different questions.

You get numbered answers (each with the question it answers), the candidate's existing stories (numbered), their achievement facts (numbered) and competency names.

For each answer:
- If it tells one of the existing stories, list it in fitsExisting and do not propose a new story for it.
- If it tells a specific event that is not an existing story, include it in a proposed story. Put answers that tell the same event in one proposed story.
- Otherwise leave it out.

For each proposed story:
- title: a short name for the event, under 12 words, no quotes.
- headline: one sentence the candidate could open with, stating the outcome first.
- situation, task, action, result: one to three sentences each, in the first person, using ONLY what the answers say. Never invent people, companies, numbers or outcomes. Leave a part as an empty string when the answers do not say it. Keep any number the answers give in the result.
- achievements: the numbers of achievement facts the story proves. Only facts that describe this same event.
- newAchievement: when the answers state a concrete achievement that none of the listed facts covers, write it as one short sentence; else an empty string.
- competencies: zero to three competency names from the list, copied exactly, that the story proves.

Return answer, story and achievement numbers exactly as given.`;

const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function draftStoriesInput(ctx: DraftContext): string {
  const answers = ctx.answers
    .map((a, i) => `<answer number="${i}">\n<question>${a.question.trim()}</question>\n${trim(a.text.trim(), ANSWER_CHARS)}\n</answer>`)
    .join("\n");
  const stories = ctx.stories.length
    ? ctx.stories.map((s, i) => `${i}. ${s.title}${s.headline ? ` (${s.headline})` : ""}`).join("\n")
    : "(none yet)";
  const achievements = ctx.achievements.length ? ctx.achievements.map((a, i) => `${i}. ${trim(a, 300)}`).join("\n") : "(none)";
  const comps = ctx.competencies.length ? ctx.competencies.join("; ") : "(none)";
  return `Existing stories:\n${stories}\n\nAchievement facts:\n${achievements}\n\nCompetency names: ${comps}\n\n${answers}`;
}

const clean = (s: string, max: number) => s.trim().replace(/\s+/g, " ").slice(0, max);

/** Drops anything pointing outside what was sent, and empty or duplicate proposals. */
export function cleanDraftOutcome(out: z.infer<typeof outputSchema>, ctx: DraftContext): DraftOutcome {
  const inRange = (n: number, len: number) => n >= 0 && n < len;
  const compByLower = new Map(ctx.competencies.map((c) => [c.trim().toLowerCase(), c]));
  const used = new Set<number>();
  const fits: DraftOutcome["fits"] = [];
  for (const f of out.fitsExisting) {
    if (!inRange(f.answer, ctx.answers.length) || !inRange(f.story, ctx.stories.length) || used.has(f.answer)) continue;
    used.add(f.answer);
    fits.push({ answerIndex: f.answer, storyIndex: f.story });
  }
  const stories: ProposedStory[] = [];
  for (const s of out.stories) {
    if (stories.length >= MAX_PROPOSED) break;
    const answerIndexes = [...new Set(s.answers)].filter((n) => inRange(n, ctx.answers.length) && !used.has(n));
    const title = clean(s.title, 120);
    if (!answerIndexes.length || title.length < 3) continue;
    for (const n of answerIndexes) used.add(n);
    const newAchievement = clean(s.newAchievement, 300);
    stories.push({
      title,
      headline: clean(s.headline, 300) || null,
      situation: clean(s.situation, 1_500),
      task: clean(s.task, 1_500),
      action: clean(s.action, 2_000),
      result: clean(s.result, 1_500),
      answerIndexes,
      achievementIndexes: [...new Set(s.achievements)].filter((n) => inRange(n, ctx.achievements.length)),
      newAchievement: newAchievement.length >= 5 ? newAchievement : null,
      competencies: [...new Set(s.competencies.map((c) => compByLower.get(c.trim().toLowerCase())).filter((c): c is string => Boolean(c)))].slice(0, 3),
    });
  }
  return { stories, fits };
}

export async function draftStories(client: ClaudeClient, ctx: DraftContext): Promise<DraftOutcome> {
  if (!ctx.answers.length) return { stories: [], fits: [] };
  const { data } = await client.generateStructured({
    feature: "draft-stories",
    system: SYSTEM,
    input: draftStoriesInput(ctx),
    schema: outputSchema,
    effort: "medium",
    maxTokens: 16_000,
  });
  return cleanDraftOutcome(data, ctx);
}
