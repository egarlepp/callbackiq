import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { LESSON_CHECK_KINDS, lessons } from "../db/schema";
import { normalizeText, rankSimilar, type MatchLevel } from "./similar";

/*
 * Lessons learned: short patterns from past interview loops, such as "Lead
 * with the outcome". One list for all jobs, shown on every job page while
 * preparing. Added by hand or imported from a playbook.
 */

export const MAX_LESSONS = 200;

export const lessonSchema = z.object({
  title: z.string().trim().min(3, "Give the lesson a short headline").max(300),
  text: z.string().trim().max(2000).default(""),
});

export type Lesson = typeof lessons.$inferSelect;

/**
 * A lesson's check: how a call is judged for it. "reminder" lessons are never
 * scored. A check counts toward the score only once the user turns it on, and
 * only with something to judge by.
 */
export const lessonCheckSchema = z
  .object({
    kind: z.enum(LESSON_CHECK_KINDS),
    keptWhen: z.string().trim().max(500).default(""),
    missedWhen: z.string().trim().max(500).default(""),
    appliesTo: z.string().trim().max(200).default(""),
    on: z.boolean().default(false),
  })
  .transform((c) => (c.kind === "reminder" ? { ...c, keptWhen: "", missedWhen: "", appliesTo: "", on: false } : c))
  .refine((c) => !c.on || Boolean(c.keptWhen || c.missedWhen), { message: "Say what counts as kept or missed before you turn scoring on." });

/** The lesson is scored in calls: its check is on and says how to judge it. */
export function isScored(l: Pick<Lesson, "checkKind" | "checkOn" | "keptWhen" | "missedWhen">): boolean {
  return l.checkOn && (l.checkKind === "answer" || l.checkKind === "call") && Boolean(l.keptWhen.trim() || l.missedWhen.trim());
}

export function saveLessonCheck(db: AppDatabase, id: string, input: z.input<typeof lessonCheckSchema>): void {
  const c = lessonCheckSchema.parse(input);
  const res = db.update(lessons).set({ checkKind: c.kind, keptWhen: c.keptWhen, missedWhen: c.missedWhen, appliesTo: c.appliesTo, checkOn: c.on }).where(eq(lessons.id, id)).run();
  if (res.changes === 0) throw new Error("That lesson no longer exists.");
}

export function listLessons(db: DbExecutor): Lesson[] {
  return db.select().from(lessons).orderBy(asc(lessons.createdAt)).all();
}

export function getLesson(db: DbExecutor, id: string): Lesson | null {
  return db.select().from(lessons).where(eq(lessons.id, id)).get() ?? null;
}

export function addLesson(db: AppDatabase, input: z.input<typeof lessonSchema>): string {
  const valid = lessonSchema.parse(input);
  if (db.select({ id: lessons.id }).from(lessons).all().length >= MAX_LESSONS) throw new Error(`You can keep up to ${MAX_LESSONS} lessons.`);
  return db.insert(lessons).values(valid).returning({ id: lessons.id }).get().id;
}

export function updateLesson(db: AppDatabase, id: string, input: z.input<typeof lessonSchema>): void {
  const valid = lessonSchema.parse(input);
  const res = db.update(lessons).set(valid).where(eq(lessons.id, id)).run();
  if (res.changes === 0) throw new Error("That lesson no longer exists.");
}

export function deleteLesson(db: AppDatabase, id: string): void {
  db.delete(lessons).where(eq(lessons.id, id)).run();
}

export interface LessonMatch {
  id: string;
  title: string;
  text: string;
  score: number;
  /** "same": the same headline. */
  level: MatchLevel;
}

const whole = (l: { title: string; text: string }) => `${l.title} ${l.text}`;

/** The lesson already in the list that this one repeats or resembles, or null. */
export function matchLesson(existing: readonly Lesson[], item: { title: string; text: string }): LessonMatch | null {
  const key = normalizeText(item.title);
  const same = existing.find((l) => normalizeText(l.title) === key);
  if (same) return { id: same.id, title: same.title, text: same.text, score: 1, level: "same" };
  // Headlines are short, so compare headline with headline and the whole lesson with the whole lesson.
  const best = [...rankSimilar(item.title, existing, (l) => l.title, { limit: 1 }), ...rankSimilar(whole(item), existing, whole, { limit: 1 })].sort(
    (a, b) => b.score - a.score,
  )[0];
  return best ? { id: best.item.id, title: best.item.title, text: best.item.text, score: best.score, level: "similar" } : null;
}

/** What to do with one imported lesson: add it, leave it out, or put it in place of the lesson it resembles. */
export const LESSON_CHOICES = ["add", "skip", "replace"] as const;
export type LessonChoice = (typeof LESSON_CHOICES)[number];

/**
 * Adds imported lessons as the user chose, item by item. Without a choice a
 * lesson is added unless it repeats or resembles one already in the list.
 * "replace" rewrites the matched lesson in place; with no match it adds.
 * Returns how many were added or replaced.
 */
export function importLessons(
  db: DbExecutor,
  items: readonly { title: string; text: string }[],
  sourceDocId: string | null,
  choices?: readonly (LessonChoice | undefined)[],
): number {
  const list = listLessons(db);
  let count = list.length;
  let changed = 0;
  items.forEach((item, i) => {
    const parsed = lessonSchema.safeParse(item);
    if (!parsed.success) return;
    const match = matchLesson(list, parsed.data);
    const choice = choices?.[i] ?? (match ? "skip" : "add");
    if (choice === "skip") return;
    if (choice === "replace" && match) {
      db.update(lessons).set({ ...parsed.data, sourceDocId }).where(eq(lessons.id, match.id)).run();
      const at = list.findIndex((l) => l.id === match.id);
      if (at >= 0) list[at] = { ...(list[at] as Lesson), ...parsed.data };
      changed += 1;
      return;
    }
    if (count >= MAX_LESSONS) return;
    const row = db.insert(lessons).values({ ...parsed.data, sourceDocId }).returning().get();
    list.push(row);
    count += 1;
    changed += 1;
  });
  return changed;
}
