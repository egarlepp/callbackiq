import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { draftStories, MAX_DRAFT_ANSWERS, MIN_STORY_WORDS } from "../ai/draft-stories";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  answerLibrary,
  companies,
  facts,
  questions,
  roleQuestionTargets,
  roles,
  stories,
  storyDrafts,
  type CitedSentence,
  type LibraryStatus,
  type Methodology,
} from "../db/schema";

/*
 * Stories: one real event from your work, told as Situation, Task, Action and
 * Result, with the achievements it proves and the competencies it shows. An
 * answer is your reply to one question; a story is what several answers can
 * tell. Best answers point at the story they tell (answer_library.story_id),
 * and only stories show on the Story map. Short or opinion answers stay in
 * My best answers and never count as a story.
 */

// ── Health ──────────────────────────────────────────────────────────────────

export type StoryHealth = "complete" | "no-number" | "missing" | "thin";

const STAR_PARTS = [
  ["situation", "Situation"],
  ["task", "Task"],
  ["action", "Action"],
  ["result", "Result"],
] as const;

export interface StoryHealthInfo {
  health: StoryHealth;
  /** STAR parts still empty, by name. */
  missing: string[];
  label: string;
  tone: "people" | "product" | "danger";
}

/** How finished a story is: STAR filled, and a result with a number in it. */
export function storyHealth(s: { situation: string; task: string; action: string; result: string }): StoryHealthInfo {
  const missing = STAR_PARTS.filter(([key]) => !s[key].trim()).map(([, name]) => name);
  if (missing.length === STAR_PARTS.length) return { health: "thin", missing, label: "Only a title so far", tone: "danger" };
  if (missing.length) return { health: "missing", missing, label: `No ${missing.join(", ").toLowerCase()} yet`, tone: "product" };
  if (!/\d/.test(s.result)) return { health: "no-number", missing, label: "No number in the result", tone: "product" };
  return { health: "complete", missing, label: "Complete", tone: "people" };
}

// ── Editing ─────────────────────────────────────────────────────────────────

const part = z.string().trim().max(4_000).default("");

export const storyEditSchema = z.object({
  title: z.string().trim().min(3, "A story needs a title of at least 3 characters").max(160),
  headline: z.string().trim().max(400).optional().transform((v) => v || null),
  situation: part,
  task: part,
  action: part,
  result: part,
  competencies: z.array(z.string().trim().min(1).max(120)).max(20).default([]).transform((cs) => dedupe(cs)),
  factIds: z.array(z.string().min(1).max(64)).max(30).default([]).transform((ids) => [...new Set(ids)]),
});
export type StoryEdit = z.input<typeof storyEditSchema>;

const norm = (s: string) => s.trim().toLowerCase();

function dedupe(names: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const n of names) if (!seen.has(norm(n))) seen.set(norm(n), n.trim());
  return [...seen.values()];
}

/** Keeps only fact ids that exist, so a story never points at a deleted fact. */
function existingFactIds(db: DbExecutor, ids: readonly string[]): string[] {
  if (!ids.length) return [];
  const found = new Set(db.select({ id: facts.id }).from(facts).where(inArray(facts.id, [...ids])).all().map((f) => f.id));
  return ids.filter((id) => found.has(id));
}

export function createStory(db: DbExecutor, edit: StoryEdit): string {
  const v = storyEditSchema.parse(edit);
  return db
    .insert(stories)
    .values({ ...v, factIds: existingFactIds(db, v.factIds) })
    .returning({ id: stories.id })
    .get().id;
}

export function updateStory(db: AppDatabase, id: string, edit: StoryEdit): void {
  const v = storyEditSchema.parse(edit);
  const res = db
    .update(stories)
    .set({ ...v, factIds: existingFactIds(db, v.factIds) })
    .where(eq(stories.id, id))
    .run();
  if (res.changes === 0) throw new Error("Story not found");
}

/** Deletes a story. Its answers stay in My best answers, no longer pointing at it. */
export function deleteStory(db: AppDatabase, id: string): void {
  db.transaction((tx) => {
    tx.update(answerLibrary).set({ storyId: null }).where(eq(answerLibrary.storyId, id)).run();
    tx.delete(stories).where(eq(stories.id, id)).run();
  });
}

/** Starts a story from an achievement on the Profile: its text is the title, and the story proves it. */
export function storyFromFact(db: AppDatabase, factId: string): string {
  const fact = db.select({ id: facts.id, text: facts.text }).from(facts).where(eq(facts.id, factId)).get();
  if (!fact) throw new Error("Achievement not found");
  const title = fact.text.trim().replace(/\.$/, "");
  return createStory(db, { title: title.length > 160 ? `${title.slice(0, 159).trimEnd()}…` : title, factIds: [fact.id] });
}

/** Points a best answer at the story it tells, or at none. The answer's text is not touched. */
export function linkAnswerToStory(db: DbExecutor, entryId: string, storyId: string | null): void {
  if (storyId && !db.select({ id: stories.id }).from(stories).where(eq(stories.id, storyId)).get()) throw new Error("Story not found");
  const res = db.update(answerLibrary).set({ storyId }).where(eq(answerLibrary.id, entryId)).run();
  if (res.changes === 0) throw new Error("Best answer not found");
}

// ── Reading ─────────────────────────────────────────────────────────────────

export interface StoryAnswer {
  entryId: string;
  questionId: string;
  question: string;
  methodology: Methodology;
  status: LibraryStatus;
  stale: boolean;
}

export interface StoryFact {
  id: string;
  text: string;
  verified: boolean;
}

export interface StoryItem {
  id: string;
  title: string;
  headline: string | null;
  situation: string;
  task: string;
  action: string;
  result: string;
  competencies: string[];
  facts: StoryFact[];
  answers: StoryAnswer[];
  health: StoryHealthInfo;
}

export interface StoryLibrary {
  stories: StoryItem[];
  /** Best answers, for the "Answers that tell this story" picker. */
  answers: (StoryAnswer & { storyId: string | null; words: number })[];
  /** Achievement and metric facts, for the "Achievements it proves" picker. */
  achievements: (StoryFact & { inStory: boolean })[];
  /** Competency names from your jobs, so stories use the same words. */
  competencyNames: string[];
}

/** An answer's text as said, sentence after sentence. */
export const answerText = (answer: readonly CitedSentence[]) => answer.map((s) => s.text.trim()).filter(Boolean).join(" ");
export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/** Every competency name on your jobs, first spelling kept, A to Z. */
export function competencyNames(db: DbExecutor): string[] {
  return dedupe(db.select({ c: roles.competencies }).from(roles).all().flatMap((r) => r.c)).sort((a, b) => a.localeCompare(b));
}

function libraryAnswers(db: DbExecutor) {
  return db
    .select({ entry: answerLibrary, question: questions.text, questionComps: questions.competencies })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .orderBy(asc(questions.text))
    .all();
}

const toAnswer = (r: ReturnType<typeof libraryAnswers>[number]): StoryAnswer => ({
  entryId: r.entry.id,
  questionId: r.entry.questionId,
  question: r.question,
  methodology: r.entry.methodology,
  status: r.entry.status,
  stale: r.entry.stale,
});

export function listStoryLibrary(db: AppDatabase): StoryLibrary {
  const rows = db.select().from(stories).orderBy(asc(stories.createdAt)).all();
  const answerRows = libraryAnswers(db);
  const factRows = db
    .select({ id: facts.id, text: facts.text, verified: facts.verified, type: facts.type })
    .from(facts)
    .orderBy(asc(facts.createdAt))
    .all();
  const factById = new Map(factRows.map((f) => [f.id, f]));
  const inStory = new Set(rows.flatMap((s) => s.factIds));
  const items: StoryItem[] = rows.map((s) => ({
    id: s.id,
    title: s.title,
    headline: s.headline,
    situation: s.situation,
    task: s.task,
    action: s.action,
    result: s.result,
    competencies: s.competencies,
    facts: s.factIds.flatMap((id) => {
      const f = factById.get(id);
      return f ? [{ id: f.id, text: f.text, verified: f.verified }] : [];
    }),
    answers: answerRows.filter((r) => r.entry.storyId === s.id).map(toAnswer),
    health: storyHealth(s),
  }));
  return {
    stories: items,
    answers: answerRows.map((r) => ({ ...toAnswer(r), storyId: r.entry.storyId, words: wordCount(answerText(r.entry.answer)) })),
    achievements: factRows
      .filter((f) => f.type === "achievement" || f.type === "metric")
      .map((f) => ({ id: f.id, text: f.text, verified: f.verified, inStory: inStory.has(f.id) })),
    competencyNames: competencyNames(db),
  };
}

// ── Draft from my answers ───────────────────────────────────────────────────

export interface DraftableAnswers {
  /** Best answers with no story yet, long enough to hold one: what a run sends. */
  sendable: { entryId: string; question: string; text: string }[];
  /** Best answers with no story that are too short to hold one; never sent. */
  tooShort: number;
  /** Best answers that already tell a story. */
  linked: number;
}

/** Best answers a Draft from my answers run would read. Newest answers first, so a capped run reads the freshest. */
export function draftableAnswers(db: DbExecutor): DraftableAnswers {
  const rows = libraryAnswers(db).sort((a, b) => b.entry.updatedAt.getTime() - a.entry.updatedAt.getTime());
  const out: DraftableAnswers = { sendable: [], tooShort: 0, linked: 0 };
  for (const r of rows) {
    if (r.entry.storyId) {
      out.linked += 1;
      continue;
    }
    const text = answerText(r.entry.answer);
    if (wordCount(text) < MIN_STORY_WORDS) out.tooShort += 1;
    else out.sendable.push({ entryId: r.entry.id, question: r.question, text });
  }
  return out;
}

export interface DraftRunOutcome {
  sent: number;
  proposed: number;
  fits: number;
}

/**
 * Has Claude read your longer best answers that tell no story yet and propose
 * stories from them. The proposals replace any from an earlier run; nothing
 * becomes a story until you save it, and the answers are not changed.
 */
export async function runStoryDrafts(db: AppDatabase, client: ClaudeClient): Promise<DraftRunOutcome> {
  const sendable = draftableAnswers(db).sendable.slice(0, MAX_DRAFT_ANSWERS);
  if (!sendable.length) throw new Error(`No best answer without a story is ${MIN_STORY_WORDS} words or longer.`);
  const existing = db.select({ id: stories.id, title: stories.title, headline: stories.headline }).from(stories).orderBy(asc(stories.createdAt)).all();
  const achievements = db
    .select({ id: facts.id, text: facts.text })
    .from(facts)
    .where(inArray(facts.type, ["achievement", "metric"]))
    .orderBy(asc(facts.createdAt))
    .all();
  const outcome = await draftStories(client, {
    answers: sendable.map((a) => ({ question: a.question, text: a.text })),
    stories: existing.map((s) => ({ title: s.title, headline: s.headline })),
    achievements: achievements.map((f) => f.text),
    competencies: competencyNames(db),
  });
  db.transaction((tx) => {
    tx.delete(storyDrafts).run();
    for (const s of outcome.stories) {
      tx.insert(storyDrafts)
        .values({
          title: s.title,
          headline: s.headline,
          situation: s.situation,
          task: s.task,
          action: s.action,
          result: s.result,
          factIds: s.achievementIndexes.flatMap((i) => (achievements[i] ? [achievements[i].id] : [])),
          newAchievement: s.newAchievement,
          competencies: s.competencies,
          answerIds: s.answerIndexes.flatMap((i) => (sendable[i] ? [sendable[i].entryId] : [])),
        })
        .run();
    }
    for (const f of outcome.fits) {
      const story = existing[f.storyIndex];
      const answer = sendable[f.answerIndex];
      if (!story || !answer) continue;
      tx.insert(storyDrafts).values({ title: story.title, answerIds: [answer.entryId], fitsStoryId: story.id }).run();
    }
  });
  return { sent: sendable.length, proposed: outcome.stories.length, fits: outcome.fits.length };
}

export interface StoryDraftItem {
  id: string;
  title: string;
  headline: string | null;
  situation: string;
  task: string;
  action: string;
  result: string;
  facts: StoryFact[];
  newAchievement: string | null;
  competencies: string[];
  answers: { entryId: string; question: string }[];
  /** Set when Claude thinks the answers tell this story you already have. */
  fitsStory: { id: string; title: string } | null;
}

export function listStoryDrafts(db: AppDatabase): StoryDraftItem[] {
  const rows = db.select().from(storyDrafts).orderBy(asc(storyDrafts.createdAt)).all();
  if (!rows.length) return [];
  const entryIds = [...new Set(rows.flatMap((r) => r.answerIds))];
  const answers = entryIds.length
    ? db
        .select({ id: answerLibrary.id, question: questions.text })
        .from(answerLibrary)
        .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
        .where(inArray(answerLibrary.id, entryIds))
        .all()
    : [];
  const questionById = new Map(answers.map((a) => [a.id, a.question]));
  const factIds = [...new Set(rows.flatMap((r) => r.factIds))];
  const factRows = factIds.length ? db.select({ id: facts.id, text: facts.text, verified: facts.verified }).from(facts).where(inArray(facts.id, factIds)).all() : [];
  const factById = new Map(factRows.map((f) => [f.id, f]));
  const storyIds = [...new Set(rows.flatMap((r) => (r.fitsStoryId ? [r.fitsStoryId] : [])))];
  const storyTitles = new Map(
    (storyIds.length ? db.select({ id: stories.id, title: stories.title }).from(stories).where(inArray(stories.id, storyIds)).all() : []).map((s) => [s.id, s.title]),
  );
  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      headline: r.headline,
      situation: r.situation,
      task: r.task,
      action: r.action,
      result: r.result,
      facts: r.factIds.flatMap((id) => {
        const f = factById.get(id);
        return f ? [f] : [];
      }),
      newAchievement: r.newAchievement,
      competencies: r.competencies,
      answers: r.answerIds.flatMap((id) => {
        const q = questionById.get(id);
        return q ? [{ entryId: id, question: q }] : [];
      }),
      fitsStory: r.fitsStoryId ? { id: r.fitsStoryId, title: storyTitles.get(r.fitsStoryId) ?? r.title } : null,
    }))
    .filter((d) => d.answers.length > 0);
}

/**
 * Saves a proposed story as your own. An achievement the answers stated that
 * was not on your Profile is added there unverified, for you to check. The
 * answers it came from now point at the story, unless you linked them
 * elsewhere meanwhile.
 */
export function saveDraftAsStory(db: AppDatabase, draftId: string): string {
  return db.transaction((tx) => {
    const d = tx.select().from(storyDrafts).where(eq(storyDrafts.id, draftId)).get();
    if (!d) throw new Error("That proposal is gone; run Draft from my answers again.");
    if (d.fitsStoryId) throw new Error("This proposal points at a story you already have.");
    const factIds = [...d.factIds];
    if (d.newAchievement) {
      factIds.push(tx.insert(facts).values({ type: "achievement", text: d.newAchievement, verified: false }).returning({ id: facts.id }).get().id);
    }
    const id = createStory(tx, {
      title: d.title,
      headline: d.headline ?? undefined,
      situation: d.situation,
      task: d.task,
      action: d.action,
      result: d.result,
      competencies: d.competencies,
      factIds,
    });
    linkUnlinked(tx, d.answerIds, id);
    tx.delete(storyDrafts).where(eq(storyDrafts.id, draftId)).run();
    return id;
  });
}

/** Points the proposal's answers at the story you already have that they tell. */
export function applyDraftFit(db: AppDatabase, draftId: string): string {
  return db.transaction((tx) => {
    const d = tx.select().from(storyDrafts).where(eq(storyDrafts.id, draftId)).get();
    if (!d?.fitsStoryId) throw new Error("That proposal is gone; run Draft from my answers again.");
    linkUnlinked(tx, d.answerIds, d.fitsStoryId);
    tx.delete(storyDrafts).where(eq(storyDrafts.id, draftId)).run();
    return d.fitsStoryId;
  });
}

export function discardDraft(db: AppDatabase, draftId: string): void {
  db.delete(storyDrafts).where(eq(storyDrafts.id, draftId)).run();
}

function linkUnlinked(tx: DbExecutor, entryIds: readonly string[], storyId: string): void {
  if (!entryIds.length) return;
  tx.update(answerLibrary)
    .set({ storyId })
    .where(and(inArray(answerLibrary.id, [...entryIds]), isNull(answerLibrary.storyId)))
    .run();
}

// ── Story map ───────────────────────────────────────────────────────────────

export interface MapStory {
  id: string;
  title: string;
  headline: string | null;
  health: StoryHealthInfo;
  /** The role's competencies this story proves, by the role's own names. */
  competencies: string[];
  /** The questions this story is told to. */
  answers: { entryId: string; questionId: string; question: string }[];
}

export interface CompetencyRow {
  name: string;
  weight: number | null;
  storyIds: string[];
  /** Up to three questions for this role that test it. */
  suggestedQuestions: { id: string; text: string }[];
}

export interface StoryMap {
  role: { id: string; title: string; company: string | null };
  competencies: CompetencyRow[];
  /** Stories that prove at least one of the role's competencies, most competencies first. */
  stories: MapStory[];
  /** Your stories that prove none of this role's competencies. */
  unmatched: number;
  /** Best answers that tell no story: they stay in My best answers and are not on the map. */
  answersWithoutStory: number;
  /** Competencies with no story at all, weightiest first. */
  gaps: string[];
  /** A story that is the only one for two or more competencies: one repeat away from a thin loop. */
  singlePoints: { storyId: string; competencies: string[] }[];
}

/**
 * A job description's competencies against your stories. A story proves a
 * competency when you tagged it so, or when an answer that tells it answers a
 * question the job's analysis tied to that competency. Worked out on this
 * computer; nothing is sent anywhere.
 */
export function storyMap(db: AppDatabase, roleId: string): StoryMap | null {
  const role = db
    .select({ id: roles.id, title: roles.title, company: companies.name, competencies: roles.competencies, analysis: roles.jdAnalysis })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!role) return null;
  const roleNames = new Map(role.competencies.map((c) => [norm(c), c]));
  const weights = new Map((role.analysis?.competencies ?? []).map((c) => [norm(c.name), c.weight]));

  const targets = db
    .select({ questionId: roleQuestionTargets.questionId, competencies: roleQuestionTargets.competencies, relevance: roleQuestionTargets.relevance, text: questions.text })
    .from(roleQuestionTargets)
    .innerJoin(questions, eq(roleQuestionTargets.questionId, questions.id))
    .where(eq(roleQuestionTargets.roleId, roleId))
    .all();
  const targetComps = new Map(targets.map((t) => [t.questionId, t.competencies]));

  const answerRows = libraryAnswers(db);
  const storyRows = db.select().from(stories).orderBy(asc(stories.createdAt)).all();

  const all: MapStory[] = storyRows.map((s) => {
    const told = answerRows.filter((r) => r.entry.storyId === s.id);
    const names = new Set<string>();
    for (const c of [...s.competencies, ...told.flatMap((r) => [...(targetComps.get(r.entry.questionId) ?? []), ...r.questionComps])]) {
      const name = roleNames.get(norm(c));
      if (name) names.add(name);
    }
    return {
      id: s.id,
      title: s.title,
      headline: s.headline,
      health: storyHealth(s),
      competencies: role.competencies.filter((c) => names.has(c)),
      answers: told.map((r) => ({ entryId: r.entry.id, questionId: r.entry.questionId, question: r.question })),
    };
  });
  const mapped = all
    .filter((s) => s.competencies.length > 0)
    .sort((a, b) => b.competencies.length - a.competencies.length || a.title.localeCompare(b.title));

  const competencies: CompetencyRow[] = role.competencies.map((name) => ({
    name,
    weight: weights.get(norm(name)) ?? null,
    storyIds: mapped.filter((s) => s.competencies.includes(name)).map((s) => s.id),
    suggestedQuestions: targets
      .filter((t) => t.competencies.some((c) => norm(c) === norm(name)))
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, 3)
      .map((t) => ({ id: t.questionId, text: t.text })),
  }));
  const gaps = competencies
    .filter((c) => c.storyIds.length === 0)
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
    .map((c) => c.name);
  const soleOwner = new Map<string, string[]>();
  for (const c of competencies) {
    const only = c.storyIds.length === 1 ? c.storyIds[0] : undefined;
    if (only) soleOwner.set(only, [...(soleOwner.get(only) ?? []), c.name]);
  }
  return {
    role: { id: role.id, title: role.title, company: role.company },
    competencies,
    stories: mapped,
    unmatched: all.length - mapped.length,
    answersWithoutStory: answerRows.filter((r) => !r.entry.storyId).length,
    gaps,
    singlePoints: [...soleOwner.entries()].filter(([, cs]) => cs.length >= 2).map(([storyId, cs]) => ({ storyId, competencies: cs })),
  };
}
