import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { appSettings, questions, questionWorkCategories, workCategories } from "../db/schema";
import { COMPANY_COLORS, colorFromName, companyColorSchema, type CompanyColor } from "../jobs/company-look";

/*
 * Question categories: the user's own list of what part of the job a question
 * tests ("Hiring", "Coaching", "Demo capability"). A question can be in several.
 * Separate from the type (behavioral, situational...) and from the playbook theme.
 */

/** The list a new vault starts with. The user renames, adds and archives from there. */
export const DEFAULT_CATEGORIES: readonly { name: string; description: string }[] = [
  { name: "Hiring", description: "Finding, interviewing and closing people; building a bench" },
  { name: "Coaching", description: "Raising someone's performance in the role they have now" },
  { name: "Mentoring", description: "Long-term career growth and sponsorship" },
  { name: "Enablement", description: "Ramp programs, training, certifications and content" },
  { name: "Strategy", description: "Team design, coverage models, where to invest" },
  { name: "Demo capability", description: "Running and teaching demos that win the technical decision" },
  { name: "Collaboration", description: "Working with sales, product, support and partners" },
  { name: "Deal execution", description: "Working deals: discovery, evaluations, closing the technical win" },
  { name: "Technical depth", description: "Knowledge of the product, architecture and the problems it solves" },
  { name: "Customer trust", description: "Credibility with customers, handling escalations and hard news" },
  { name: "Performance issues", description: "Underperformance, difficult conversations, letting people go" },
];

const SEEDED_KEY = "categories.seeded";
export const CATEGORY_NAME_MAX = 60;
export const CATEGORY_DESCRIPTION_MAX = 300;
/** How many categories Claude may put on one question. */
export const MAX_SUGGESTED_CATEGORIES = 3;

export interface WorkCategory {
  id: string;
  name: string;
  color: CompanyColor;
  hex: string;
  description: string | null;
  aliases: string[];
  archived: boolean;
}

export interface WorkCategoryWithCount extends WorkCategory {
  /** Bank questions in it (main wordings only). */
  questions: number;
}

const isColor = (v: unknown): v is CompanyColor => typeof v === "string" && v in COMPANY_COLORS;

function toCategory(row: typeof workCategories.$inferSelect): WorkCategory {
  const color = isColor(row.color) ? row.color : colorFromName(row.name);
  return { id: row.id, name: row.name, color, hex: COMPANY_COLORS[color].hex, description: row.description, aliases: row.aliases, archived: row.archived };
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Fills the starting list once per vault. Deleting every category later does not bring them back. */
export function ensureDefaultCategories(db: DbExecutor): void {
  const seeded = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SEEDED_KEY)).get();
  if (seeded) return;
  const existing = db.select({ n: count() }).from(workCategories).get()?.n ?? 0;
  if (existing === 0) db.insert(workCategories).values(DEFAULT_CATEGORIES.map((c) => ({ name: c.name, description: c.description }))).run();
  db.insert(appSettings).values({ key: SEEDED_KEY, value: "1" }).onConflictDoNothing().run();
}

/** Every category, alphabetical; archived ones only when asked for. */
export function listCategories(db: DbExecutor, opts: { includeArchived?: boolean } = {}): WorkCategory[] {
  ensureDefaultCategories(db);
  return db
    .select()
    .from(workCategories)
    .where(opts.includeArchived ? undefined : eq(workCategories.archived, false))
    .orderBy(asc(workCategories.name))
    .all()
    .map(toCategory)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Every category with how many bank questions are in it, for the Categories page. */
export function listCategoriesWithCounts(db: AppDatabase): WorkCategoryWithCount[] {
  const counts = new Map<string, number>();
  for (const r of db
    .select({ categoryId: questionWorkCategories.categoryId, n: count() })
    .from(questionWorkCategories)
    .innerJoin(questions, and(eq(questions.id, questionWorkCategories.questionId), isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .groupBy(questionWorkCategories.categoryId)
    .all())
    counts.set(r.categoryId, r.n);
  return listCategories(db, { includeArchived: true }).map((c) => ({ ...c, questions: counts.get(c.id) ?? 0 }));
}

/** The category a name means, by name or a merged-in alias, without case. */
export function matchCategory<T extends Pick<WorkCategory, "name" | "aliases">>(list: readonly T[], name: string): T | null {
  const n = norm(name);
  if (!n) return null;
  return list.find((c) => norm(c.name) === n) ?? list.find((c) => c.aliases.some((a) => norm(a) === n)) ?? null;
}

export const categoryInputSchema = z.object({
  name: z.string().trim().min(1, "Type a name.").max(CATEGORY_NAME_MAX).transform((s) => s.replace(/\s+/g, " ")),
  color: companyColorSchema.nullable().optional(),
  description: z
    .string()
    .trim()
    .max(CATEGORY_DESCRIPTION_MAX)
    .optional()
    .transform((s) => s || null),
});

/**
 * Adds a category, or returns the one already named that (an archived one
 * comes back into the pickers). Typed anywhere a category can be picked.
 */
export function addCategory(db: DbExecutor, input: z.input<typeof categoryInputSchema>): string {
  const v = categoryInputSchema.parse(input);
  // Seed first, so a category typed before the list was ever shown doesn't stop the defaults arriving.
  ensureDefaultCategories(db);
  const all = db.select().from(workCategories).all().map(toCategory);
  const found = matchCategory(all, v.name);
  if (found) {
    if (found.archived) db.update(workCategories).set({ archived: false }).where(eq(workCategories.id, found.id)).run();
    return found.id;
  }
  return db
    .insert(workCategories)
    .values({ name: v.name, color: v.color ?? null, description: v.description ?? null })
    .returning({ id: workCategories.id })
    .get().id;
}

/** Renames, recolors or re-describes a category. Every question in it shows the new name. */
export function updateCategory(db: AppDatabase, id: string, input: z.input<typeof categoryInputSchema>): void {
  const v = categoryInputSchema.parse(input);
  ensureDefaultCategories(db);
  const others = db.select().from(workCategories).all().map(toCategory).filter((c) => c.id !== id);
  const clash = others.find((c) => norm(c.name) === norm(v.name));
  if (clash) throw new Error(`There is already a category called "${clash.name}". Merge the two instead.`);
  const res = db
    .update(workCategories)
    .set({ name: v.name, color: v.color ?? null, description: v.description ?? null })
    .where(eq(workCategories.id, id))
    .run();
  if (res.changes === 0) throw new Error("That category no longer exists.");
}

/** Archives (or brings back) a category. Its questions keep it; it leaves the pickers and Claude's list. */
export function setCategoryArchived(db: AppDatabase, id: string, archived: boolean): void {
  const res = db.update(workCategories).set({ archived }).where(eq(workCategories.id, id)).run();
  if (res.changes === 0) throw new Error("That category no longer exists.");
}

/** Deletes a category and takes it off every question. */
export function deleteCategory(db: AppDatabase, id: string): void {
  const res = db.delete(workCategories).where(eq(workCategories.id, id)).run();
  if (res.changes === 0) throw new Error("That category no longer exists.");
}

/**
 * Merges categories into one: their questions move to it, and their names
 * become its aliases so Claude's suggestions and the filter still find it.
 */
export function mergeCategories(db: AppDatabase, keepId: string, mergeIds: readonly string[]): number {
  const others = [...new Set(mergeIds)].filter((id) => id !== keepId);
  if (others.length === 0) throw new Error("Tick at least two categories to merge.");
  return db.transaction((tx) => {
    const keep = tx.select().from(workCategories).where(eq(workCategories.id, keepId)).get();
    if (!keep) throw new Error("The category to keep no longer exists.");
    const merged = tx.select().from(workCategories).where(inArray(workCategories.id, others)).all();
    if (merged.length !== others.length) throw new Error("A category to merge no longer exists.");
    const links = tx.select().from(questionWorkCategories).where(inArray(questionWorkCategories.categoryId, others)).all();
    for (const l of links) tx.insert(questionWorkCategories).values({ questionId: l.questionId, categoryId: keepId }).onConflictDoNothing().run();
    const aliases = [...new Set([...keep.aliases, ...merged.flatMap((m) => [m.name, ...m.aliases])])].filter((a) => norm(a) !== norm(keep.name));
    tx.update(workCategories).set({ aliases, archived: false }).where(eq(workCategories.id, keepId)).run();
    tx.delete(workCategories).where(inArray(workCategories.id, others)).run();
    return merged.length;
  });
}

/**
 * What a category picker sends: an existing category's id, or "new:<name>"
 * for one typed there (or a Claude suggestion the user ticked).
 */
export const NEW_CATEGORY_PREFIX = "new:";
export const categoryPicksSchema = z.array(z.string().trim().min(1).max(CATEGORY_NAME_MAX + NEW_CATEGORY_PREFIX.length)).max(30);

/** Turns picker values into category ids, adding typed ones to the list. Unknown ids are dropped. */
export function resolveCategoryPicks(tx: DbExecutor, picks: readonly string[]): string[] {
  const valid = categoryPicksSchema.parse([...picks]);
  const ids = new Set<string>();
  const known = new Set(tx.select({ id: workCategories.id }).from(workCategories).all().map((r) => r.id));
  for (const p of valid) {
    if (p.startsWith(NEW_CATEGORY_PREFIX)) {
      const name = p.slice(NEW_CATEGORY_PREFIX.length).trim();
      if (name) {
        const id = addCategory(tx, { name });
        ids.add(id);
        known.add(id);
      }
    } else if (known.has(p)) ids.add(p);
  }
  return [...ids];
}

/** Category ids per question, for every question that has any. */
export function categoriesByQuestion(db: DbExecutor): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of db.select().from(questionWorkCategories).all()) out.set(r.questionId, [...(out.get(r.questionId) ?? []), r.categoryId]);
  return out;
}

export function questionCategoryIds(db: DbExecutor, questionId: string): string[] {
  return db
    .select({ id: questionWorkCategories.categoryId })
    .from(questionWorkCategories)
    .where(eq(questionWorkCategories.questionId, questionId))
    .all()
    .map((r) => r.id);
}

/** Puts a question in exactly these categories. */
export function setQuestionCategoryIds(tx: DbExecutor, questionId: string, ids: readonly string[]): void {
  tx.delete(questionWorkCategories).where(eq(questionWorkCategories.questionId, questionId)).run();
  for (const categoryId of new Set(ids)) tx.insert(questionWorkCategories).values({ questionId, categoryId }).onConflictDoNothing().run();
}

/** Adds categories to a question, keeping the ones it has. */
export function addQuestionCategoryIds(tx: DbExecutor, questionId: string, ids: readonly string[]): void {
  for (const categoryId of new Set(ids)) tx.insert(questionWorkCategories).values({ questionId, categoryId }).onConflictDoNothing().run();
}

/** Takes categories off a question. */
export function removeQuestionCategoryIds(tx: DbExecutor, questionId: string, ids: readonly string[]): void {
  if (ids.length === 0) return;
  tx.delete(questionWorkCategories)
    .where(and(eq(questionWorkCategories.questionId, questionId), inArray(questionWorkCategories.categoryId, [...ids])))
    .run();
}

/** Sets one question's categories from a picker, whatever it was imported from. */
export function setQuestionCategories(db: AppDatabase, questionId: string, picks: readonly string[]): void {
  db.transaction((tx) => {
    const q = tx.select({ id: questions.id }).from(questions).where(eq(questions.id, questionId)).get();
    if (!q) throw new Error("That question no longer exists.");
    setQuestionCategoryIds(tx, questionId, resolveCategoryPicks(tx, picks));
  });
}

/**
 * Sorts what Claude suggested into categories already on the list (by name or
 * alias) and new names it proposed. New names are only offered: the user ticks
 * one to add it to the list.
 */
export function sortSuggestions(list: readonly WorkCategory[], suggested: readonly string[] | undefined): { known: WorkCategory[]; proposed: string[] } {
  const known = new Map<string, WorkCategory>();
  const proposed = new Map<string, string>();
  for (const s of (suggested ?? []).slice(0, MAX_SUGGESTED_CATEGORIES)) {
    const name = s.trim().replace(/\s+/g, " ").slice(0, CATEGORY_NAME_MAX);
    if (!name) continue;
    const hit = matchCategory(list, name);
    if (hit) known.set(hit.id, hit);
    else if (!proposed.has(norm(name))) proposed.set(norm(name), name);
  }
  return { known: [...known.values()], proposed: [...proposed.values()] };
}
