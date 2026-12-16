import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { addQuestionCategoryIds, questionCategoryIds } from "./work-categories";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { aiAnswers, answerLibrary, attempts, questions, questionSources, questionStats, roleQuestionTargets } from "../db/schema";
import type { DuplicateCandidate } from "./dedup";

/*
 * Questions that ask the same thing in other words. One question is the main
 * one, shown in the bank; the others point at it (questions.canonicalId) and
 * are listed under it as "Also asked as". Everything known about a linked
 * question (where it was asked, your answers, practice history) moves to the
 * main question, so the bank, Practice and the job pages see one question.
 */

export interface QuestionWording {
  id: string;
  text: string;
}

/** Most wordings one question takes in a single request. */
export const MAX_WORDINGS = 20;

/** Other wordings of each main question, oldest first, by main question id. */
export function wordingsByQuestion(db: DbExecutor): Map<string, QuestionWording[]> {
  const out = new Map<string, QuestionWording[]>();
  for (const v of db
    .select({ id: questions.id, text: questions.text, canonicalId: questions.canonicalId })
    .from(questions)
    .where(and(isNotNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .orderBy(asc(questions.createdAt))
    .all()) {
    const list = out.get(v.canonicalId as string) ?? [];
    list.push({ id: v.id, text: v.text });
    out.set(v.canonicalId as string, list);
  }
  return out;
}

/**
 * Every wording the bank knows, each under its main question's id: what a
 * look-alike check compares new text against, so a question worded like an
 * "Also asked as" line is matched to its main question.
 */
export function bankCandidates(db: DbExecutor): DuplicateCandidate[] {
  return db
    .select({ id: questions.id, text: questions.text, canonicalId: questions.canonicalId })
    .from(questions)
    // Mock follow-ups are not bank questions, so nothing is merged into one.
    .where(eq(questions.mockFollowUp, false))
    .orderBy(asc(questions.createdAt))
    .all()
    .map((q) => ({ id: q.canonicalId ?? q.id, text: q.text }));
}

const wordingText = z.string().trim().min(5, "Each wording needs at least 5 characters.").max(1000);

/** Adds other ways of asking a main question, skipping any it already has. Returns how many were added. */
export function addWordings(db: DbExecutor, questionId: string, texts: readonly string[]): number {
  const main = db.select().from(questions).where(eq(questions.id, questionId)).get();
  if (!main || main.canonicalId) throw new Error("That question is no longer in the bank.");
  const wanted = texts.map((t) => wordingText.parse(t));
  if (wanted.length > MAX_WORDINGS) throw new Error(`Add at most ${MAX_WORDINGS} wordings at a time.`);
  const key = (t: string) => t.toLowerCase().replace(/\s+/g, " ");
  const have = new Set([main.text, ...(wordingsByQuestion(db).get(main.id) ?? []).map((w) => w.text)].map(key));
  let added = 0;
  for (const text of wanted) {
    if (have.has(key(text))) continue;
    have.add(key(text));
    db.insert(questions).values({ text, category: main.category, canonicalId: main.id }).run();
    added += 1;
  }
  return added;
}

export const linkQuestionsSchema = z.object({
  mainId: z.string().min(1),
  otherIds: z.array(z.string().min(1)).min(1, "Tick at least two questions to link.").max(100),
});

/**
 * Links questions as the same question asked in other words. The others stop
 * being rows of their own: where they were asked, your answers and practice
 * history move to the main question. A best answer, AI answer, job target or
 * practice schedule moves only when the main question has none of its own;
 * otherwise it stays with the linked wording and returns if it is unlinked.
 * Returns how many questions were linked.
 */
export function linkQuestions(db: AppDatabase, input: z.input<typeof linkQuestionsSchema>): number {
  const v = linkQuestionsSchema.parse(input);
  return db.transaction((tx) => {
    const main = tx.select().from(questions).where(eq(questions.id, v.mainId)).get();
    if (!main || main.canonicalId || main.mockFollowUp) throw new Error("Pick a question from the bank as the main one.");
    const others = tx
      .select()
      .from(questions)
      .where(and(inArray(questions.id, [...new Set(v.otherIds)].filter((id) => id !== main.id)), isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
      .all();
    if (!others.length) throw new Error("Tick at least two questions to link.");

    const mainSlots = (table: typeof answerLibrary | typeof aiAnswers) =>
      new Set(tx.select({ methodology: table.methodology }).from(table).where(eq(table.questionId, main.id)).all().map((r) => r.methodology));
    const bestTaken = mainSlots(answerLibrary);
    const aiTaken = mainSlots(aiAnswers);
    const targetRoles = new Set(tx.select({ roleId: roleQuestionTargets.roleId }).from(roleQuestionTargets).where(eq(roleQuestionTargets.questionId, main.id)).all().map((r) => r.roleId));
    let hasStats = Boolean(tx.select({ id: questionStats.questionId }).from(questionStats).where(eq(questionStats.questionId, main.id)).get());
    let theme = main.theme;
    let tip = main.tip;
    const askedIn = new Set(main.askedIn);
    const regions = new Set(main.regions);

    for (const other of others) {
      // Wordings already linked to this one follow it to the new main question.
      tx.update(questions).set({ canonicalId: main.id }).where(eq(questions.canonicalId, other.id)).run();
      tx.update(questionSources).set({ questionId: main.id }).where(eq(questionSources.questionId, other.id)).run();
      tx.update(attempts).set({ questionId: main.id }).where(eq(attempts.questionId, other.id)).run();
      for (const e of tx.select({ id: answerLibrary.id, methodology: answerLibrary.methodology }).from(answerLibrary).where(eq(answerLibrary.questionId, other.id)).all()) {
        if (bestTaken.has(e.methodology)) continue;
        tx.update(answerLibrary).set({ questionId: main.id }).where(eq(answerLibrary.id, e.id)).run();
        bestTaken.add(e.methodology);
      }
      for (const e of tx.select({ id: aiAnswers.id, methodology: aiAnswers.methodology }).from(aiAnswers).where(eq(aiAnswers.questionId, other.id)).all()) {
        if (aiTaken.has(e.methodology)) continue;
        tx.update(aiAnswers).set({ questionId: main.id }).where(eq(aiAnswers.id, e.id)).run();
        aiTaken.add(e.methodology);
      }
      for (const t of tx.select({ roleId: roleQuestionTargets.roleId }).from(roleQuestionTargets).where(eq(roleQuestionTargets.questionId, other.id)).all()) {
        if (targetRoles.has(t.roleId)) continue;
        tx.update(roleQuestionTargets).set({ questionId: main.id }).where(and(eq(roleQuestionTargets.questionId, other.id), eq(roleQuestionTargets.roleId, t.roleId))).run();
        targetRoles.add(t.roleId);
      }
      if (!hasStats && tx.select({ id: questionStats.questionId }).from(questionStats).where(eq(questionStats.questionId, other.id)).get()) {
        tx.update(questionStats).set({ questionId: main.id }).where(eq(questionStats.questionId, other.id)).run();
        hasStats = true;
      }
      theme ??= other.theme;
      tip ??= other.tip;
      for (const r of other.askedIn) askedIn.add(r);
      for (const r of other.regions) regions.add(r);
      addQuestionCategoryIds(tx, main.id, questionCategoryIds(tx, other.id));
      tx.update(questions).set({ canonicalId: main.id }).where(eq(questions.id, other.id)).run();
    }
    tx.update(questions).set({ theme, tip, askedIn: [...askedIn], regions: [...regions] }).where(eq(questions.id, main.id)).run();
    return others.length;
  });
}

/**
 * Makes a linked wording a question of its own again. What moved to the main
 * question when it was linked (askings, answers, practice history) stays there.
 */
export function unlinkWording(db: AppDatabase, wordingId: string): void {
  const row = db.select({ canonicalId: questions.canonicalId }).from(questions).where(eq(questions.id, wordingId)).get();
  if (!row?.canonicalId) throw new Error("That wording is no longer linked.");
  db.update(questions).set({ canonicalId: null }).where(eq(questions.id, wordingId)).run();
}

/** Removes a linked wording. Anything that stayed with it (see linkQuestions) goes too. */
export function deleteWording(db: AppDatabase, wordingId: string): void {
  db.delete(questions).where(and(eq(questions.id, wordingId), isNotNull(questions.canonicalId))).run();
}

/** Makes a linked wording the main one: the question shows under that wording, and the old main wording becomes "Also asked as". */
export function makeWordingMain(db: AppDatabase, wordingId: string): void {
  db.transaction((tx) => {
    const wording = tx.select().from(questions).where(eq(questions.id, wordingId)).get();
    if (!wording?.canonicalId) throw new Error("That wording is no longer linked.");
    const main = tx.select().from(questions).where(eq(questions.id, wording.canonicalId)).get();
    if (!main) throw new Error("That question is no longer in the bank.");
    // Swapping the two texts keeps every link to the main question (answers, askings, practice) in place.
    tx.update(questions).set({ text: wording.text }).where(eq(questions.id, main.id)).run();
    tx.update(questions).set({ text: main.text }).where(eq(questions.id, wording.id)).run();
  });
}
