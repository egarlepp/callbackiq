import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { industryByKey, isLevelKey, NAME_MAX, newProfile, profileLabel, roleByKey, type LevelKey, type SheetProfile } from "../cheatsheet/role-profile";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  answerLibrary,
  companies,
  questions,
  questionSources,
  questionWorkCategories,
  ROLE_CATEGORY_WEIGHTS,
  roleProfiles,
  roles,
  roleWorkCategories,
  type JobStage,
  type RoleCategoryWeight,
} from "../db/schema";
import { listSavedProfiles, RoleProfileError, type SavedProfile } from "./role-profiles";
import { ensureDefaultCategories, listCategories, matchCategory, type WorkCategory } from "./work-categories";

/*
 * The Roles page: the user's roles (saved role profiles), the question
 * categories each is about, and how ready the user is for them. Coverage is
 * the share of a category's questions with a verified best answer; a gap is a
 * core category with no questions yet or under half covered.
 */

export { ROLE_CATEGORY_WEIGHTS, type RoleCategoryWeight };

export const WEIGHT_LABELS: Record<RoleCategoryWeight, string> = { core: "Core", sometimes: "Sometimes" };
export const isWeight = (v: unknown): v is RoleCategoryWeight => typeof v === "string" && (ROLE_CATEGORY_WEIGHTS as readonly string[]).includes(v);

/** Coverage under this share, in percent, makes a core category a gap. */
export const GAP_BELOW = 50;

// ── Suggested categories, from the role and level, in code ──────────────────

interface Suggestion {
  core: readonly string[];
  sometimes: readonly string[];
}

/** For someone doing the work. Names are the default categories'; ones the user deleted are skipped. */
const ROLE_CATEGORIES: Record<string, Suggestion> = {
  "sales-engineer": { core: ["Demo capability", "Technical depth", "Deal execution", "Customer trust"], sometimes: ["Collaboration", "Enablement"] },
  "solutions-architect": { core: ["Technical depth", "Customer trust", "Collaboration"], sometimes: ["Demo capability", "Deal execution"] },
  "network-engineer": { core: ["Technical depth", "Collaboration"], sometimes: ["Customer trust"] },
  "security-engineer": { core: ["Technical depth", "Collaboration"], sometimes: ["Customer trust"] },
  "forward-deployed-engineer": { core: ["Technical depth", "Customer trust", "Collaboration"], sometimes: ["Demo capability"] },
  "professional-services-consultant": { core: ["Customer trust", "Collaboration", "Technical depth"], sometimes: ["Enablement"] },
  "customer-success-manager": { core: ["Customer trust", "Collaboration"], sometimes: ["Enablement", "Deal execution"] },
  "account-executive": { core: ["Deal execution", "Customer trust"], sometimes: ["Collaboration", "Strategy"] },
  "software-engineer": { core: ["Technical depth", "Collaboration"], sometimes: ["Mentoring"] },
  "product-manager": { core: ["Strategy", "Collaboration", "Customer trust"], sometimes: ["Technical depth"] },
  teacher: { core: ["Coaching", "Collaboration"], sometimes: ["Mentoring"] },
};
const GENERIC: Suggestion = { core: ["Collaboration"], sometimes: ["Technical depth"] };

/** What leading adds at each level. */
const LEVEL_CATEGORIES: Record<LevelKey, Suggestion> = {
  ic: { core: [], sometimes: [] },
  player: { core: ["Mentoring"], sometimes: ["Coaching", "Hiring"] },
  manager: { core: ["Hiring", "Coaching", "Performance issues"], sometimes: ["Strategy", "Enablement"] },
  executive: { core: ["Strategy", "Hiring", "Coaching"], sometimes: ["Performance issues", "Enablement"] },
};

/**
 * The categories a role usually tests, by name: the work's own first, then
 * leading. At manager and executive level the work's own categories drop to
 * "sometimes" except the first. Each name once; core wins.
 */
export function suggestedCategoryNames(profile: Pick<SheetProfile, "role" | "level">): { name: string; weight: RoleCategoryWeight }[] {
  const work = (profile.role.key ? ROLE_CATEGORIES[profile.role.key] : undefined) ?? GENERIC;
  const lead = LEVEL_CATEGORIES[profile.level];
  const leads = profile.level === "manager" || profile.level === "executive";
  const out = new Map<string, RoleCategoryWeight>();
  const put = (name: string, weight: RoleCategoryWeight) => {
    if (out.get(name) !== "core") out.set(name, weight);
  };
  work.core.forEach((n, i) => put(n, leads && i > 0 ? "sometimes" : "core"));
  lead.core.forEach((n) => put(n, "core"));
  work.sometimes.forEach((n) => put(n, "sometimes"));
  lead.sometimes.forEach((n) => put(n, "sometimes"));
  const ordered = [...out.entries()].map(([name, weight]) => ({ name, weight }));
  return [...ordered.filter((c) => c.weight === "core"), ...ordered.filter((c) => c.weight === "sometimes")];
}

// ── Reading ─────────────────────────────────────────────────────────────────

export interface RoleCategoryRow {
  category: WorkCategory;
  weight: RoleCategoryWeight;
  position: number;
  /** Questions in the category (main wordings only). */
  questions: number;
  /** How many times its questions were asked in your interviews, and at how many companies. */
  askedTimes: number;
  askedCompanies: number;
  /** Of those, how many have a verified best answer. */
  verified: number;
  /** verified / questions, in whole percent; null with no questions. */
  coverage: number | null;
}

export interface RoleJob {
  id: string;
  title: string;
  company: string | null;
  stage: JobStage;
  /** True when the job has its own version of the structure. */
  own: boolean;
}

export interface RoleSummary extends SavedProfile {
  label: string;
  categories: RoleCategoryRow[];
  jobs: RoleJob[];
  /** Distinct questions across the role's categories. */
  questions: number;
  verified: number;
  coverage: number | null;
  gaps: RoleCategoryRow[];
}

const pct = (part: number, whole: number): number | null => (whole ? Math.round((100 * part) / whole) : null);

function jobsByRole(db: DbExecutor): Map<string, RoleJob[]> {
  const out = new Map<string, RoleJob[]>();
  const rows = db
    .select({ id: roles.id, title: roles.title, stage: roles.stage, company: companies.name, roleProfileId: roles.roleProfileId, own: sql<number>`${roles.sheetProfile} is not null` })
    .from(roles)
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(sql`${roles.roleProfileId} is not null`)
    .orderBy(asc(roles.title))
    .all();
  for (const r of rows) {
    if (!r.roleProfileId) continue;
    const list = out.get(r.roleProfileId) ?? [];
    list.push({ id: r.id, title: r.title, stage: r.stage, company: r.company, own: Boolean(r.own) });
    out.set(r.roleProfileId, list);
  }
  return out;
}

/** For each category: its main-wording question ids. */
function questionIdsByCategory(db: DbExecutor, categoryIds: readonly string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!categoryIds.length) return out;
  const rows = db
    .select({ categoryId: questionWorkCategories.categoryId, questionId: questionWorkCategories.questionId })
    .from(questionWorkCategories)
    .innerJoin(questions, and(eq(questions.id, questionWorkCategories.questionId), isNull(questions.canonicalId), eq(questions.mockFollowUp, false)))
    .where(inArray(questionWorkCategories.categoryId, [...categoryIds]))
    .all();
  for (const r of rows) {
    const set = out.get(r.categoryId) ?? new Set<string>();
    set.add(r.questionId);
    out.set(r.categoryId, set);
  }
  return out;
}

function verifiedQuestionIds(db: DbExecutor): Set<string> {
  return new Set(
    db
      .select({ id: answerLibrary.questionId })
      .from(answerLibrary)
      .where(eq(answerLibrary.status, "verified"))
      .all()
      .map((r) => r.id),
  );
}

/** Every time a question was asked in an interview: the question and the company that asked (null if not known). */
function askings(db: DbExecutor): Map<string, (string | null)[]> {
  const out = new Map<string, (string | null)[]>();
  const rows = db
    .select({ questionId: questionSources.questionId, companyId: sql<string | null>`coalesce(${questionSources.companyId}, ${roles.companyId})` })
    .from(questionSources)
    .leftJoin(roles, eq(roles.id, questionSources.roleId))
    .all();
  for (const r of rows) {
    const list = out.get(r.questionId) ?? [];
    list.push(r.companyId);
    out.set(r.questionId, list);
  }
  return out;
}

function summarize(
  role: SavedProfile,
  links: readonly (typeof roleWorkCategories.$inferSelect)[],
  cats: Map<string, WorkCategory>,
  byCategory: Map<string, Set<string>>,
  verified: Set<string>,
  asked: Map<string, (string | null)[]>,
  jobs: RoleJob[],
): RoleSummary {
  const categories: RoleCategoryRow[] = links
    .filter((l) => cats.has(l.categoryId))
    .sort((a, b) => a.position - b.position)
    .map((l) => {
      const ids = [...(byCategory.get(l.categoryId) ?? [])];
      const v = ids.filter((id) => verified.has(id)).length;
      const times = ids.flatMap((id) => asked.get(id) ?? []);
      return {
        category: cats.get(l.categoryId) as WorkCategory,
        weight: l.weight,
        position: l.position,
        questions: ids.length,
        askedTimes: times.length,
        askedCompanies: new Set(times.filter(Boolean)).size,
        verified: v,
        coverage: pct(v, ids.length),
      };
    });
  const all = new Set(categories.flatMap((c) => [...(byCategory.get(c.category.id) ?? [])]));
  const v = [...all].filter((id) => verified.has(id)).length;
  return {
    ...role,
    label: profileLabel(role.profile),
    categories,
    jobs,
    questions: all.size,
    verified: v,
    coverage: pct(v, all.size),
    gaps: categories.filter((c) => c.weight === "core" && !c.category.archived && (c.questions === 0 || (c.coverage ?? 0) < GAP_BELOW)),
  };
}

function loadAll(db: DbExecutor, only?: string): RoleSummary[] {
  const saved = listSavedProfiles(db as AppDatabase).filter((r) => !only || r.id === only);
  if (!saved.length) return [];
  const links = db
    .select()
    .from(roleWorkCategories)
    .where(inArray(roleWorkCategories.roleProfileId, saved.map((r) => r.id)))
    .all();
  const cats = new Map(listCategories(db, { includeArchived: true }).map((c) => [c.id, c]));
  const byCategory = questionIdsByCategory(db, [...new Set(links.map((l) => l.categoryId))]);
  const verified = verifiedQuestionIds(db);
  const jobs = jobsByRole(db);
  const asked = askings(db);
  return saved.map((r) =>
    summarize(
      r,
      links.filter((l) => l.roleProfileId === r.id),
      cats,
      byCategory,
      verified,
      asked,
      jobs.get(r.id) ?? [],
    ),
  );
}

export function listRoles(db: AppDatabase): RoleSummary[] {
  return loadAll(db);
}

export function getRole(db: AppDatabase, id: string): RoleSummary | null {
  return loadAll(db, id)[0] ?? null;
}

/** Each category's weight per role, for the Categories grid. */
export function categoryRoleGrid(db: AppDatabase): Map<string, Map<string, RoleCategoryWeight>> {
  const out = new Map<string, Map<string, RoleCategoryWeight>>();
  for (const l of db.select().from(roleWorkCategories).all()) {
    const m = out.get(l.categoryId) ?? new Map<string, RoleCategoryWeight>();
    m.set(l.roleProfileId, l.weight);
    out.set(l.categoryId, m);
  }
  return out;
}

/** The categories of a job's role, in the role's order, core first: offered first when tagging the job's questions. */
export function roleCategoriesForJob(db: DbExecutor, jobId: string | null | undefined): { roleName: string; ids: string[] } | null {
  if (!jobId) return null;
  const job = db
    .select({ roleProfileId: roles.roleProfileId, name: roleProfiles.name })
    .from(roles)
    .innerJoin(roleProfiles, eq(roleProfiles.id, roles.roleProfileId))
    .where(eq(roles.id, jobId))
    .get();
  if (!job?.roleProfileId) return null;
  const links = db.select().from(roleWorkCategories).where(eq(roleWorkCategories.roleProfileId, job.roleProfileId)).all();
  const order = (w: RoleCategoryWeight) => (w === "core" ? 0 : 1);
  const ids = links.sort((a, b) => order(a.weight) - order(b.weight) || a.position - b.position).map((l) => l.categoryId);
  return ids.length ? { roleName: job.name, ids } : null;
}

// ── Changing ────────────────────────────────────────────────────────────────

export const newRoleSchema = z.object({
  name: z.string().trim().max(NAME_MAX).optional().default(""),
  /** A listed role's key, or empty for one the user names. */
  base: z.string().trim().optional().default(""),
  level: z.string().refine(isLevelKey, "Pick a level."),
  industry: z.string().trim().optional().default(""),
});

/**
 * Adds a role: a listed one (its catalog structure) or one the user names (a
 * plain structure), with its usual categories. The structure is ready to use;
 * the user can refine it on the role's structure page.
 */
export function addRole(db: AppDatabase, input: z.input<typeof newRoleSchema>): string {
  const parsed = newRoleSchema.safeParse(input);
  if (!parsed.success) throw new RoleProfileError(parsed.error.issues[0]?.message ?? "Check the role.");
  const { base, level, industry } = parsed.data;
  const listed = base ? roleByKey.get(base) : undefined;
  if (base && !listed) throw new RoleProfileError("Pick a listed role, or type a name.");
  const name = (parsed.data.name || listed?.label || "").replace(/\s+/g, " ").trim();
  if (!name) throw new RoleProfileError("Type a name for the role, or pick a listed one.");
  if (listSavedProfiles(db).some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new RoleProfileError(`You already have a role called "${name}".`);
  const ind = industry ? industryByKey.get(industry) : undefined;
  if (industry && !ind) throw new RoleProfileError("Pick a listed industry, or none.");
  const profile: SheetProfile = {
    ...newProfile(listed ? { key: listed.key, name: listed.label } : { key: null, name }, ind ? { key: ind.key, name: ind.label } : null, level as LevelKey),
    active: true,
  };
  return db.transaction((tx) => {
    const row = tx.insert(roleProfiles).values({ name, profile }).returning({ id: roleProfiles.id }).get();
    applySuggestedCategories(tx, row.id, profile);
    return row.id;
  });
}

export function renameRole(db: AppDatabase, id: string, name: string): void {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();
  if (!clean) throw new RoleProfileError("Type a name.");
  if (listSavedProfiles(db).some((r) => r.id !== id && r.name.toLowerCase() === clean.toLowerCase())) throw new RoleProfileError(`You already have a role called "${clean}".`);
  const done = db.update(roleProfiles).set({ name: clean, updatedAt: new Date() }).where(eq(roleProfiles.id, id)).run();
  if (!done.changes) throw new RoleProfileError("That role no longer exists.");
}

function requireRole(db: DbExecutor, id: string): SheetProfile {
  const row = db.select({ profile: roleProfiles.profile }).from(roleProfiles).where(eq(roleProfiles.id, id)).get();
  if (!row) throw new RoleProfileError("That role no longer exists.");
  return row.profile;
}

function nextPosition(db: DbExecutor, roleId: string): number {
  const row = db.select({ n: count() }).from(roleWorkCategories).where(eq(roleWorkCategories.roleProfileId, roleId)).get();
  return row?.n ?? 0;
}

/**
 * Adds the categories the role and level usually test that the role does not
 * have yet, and returns how many. Categories the user deleted or archived are
 * skipped; weights the user set are kept.
 */
export function applySuggestedCategories(db: DbExecutor, roleId: string, profile?: SheetProfile): number {
  ensureDefaultCategories(db);
  const p = profile ?? requireRole(db, roleId);
  const list = listCategories(db);
  const have = new Set(
    db
      .select({ id: roleWorkCategories.categoryId })
      .from(roleWorkCategories)
      .where(eq(roleWorkCategories.roleProfileId, roleId))
      .all()
      .map((r) => r.id),
  );
  let position = nextPosition(db, roleId);
  let added = 0;
  for (const s of suggestedCategoryNames(p)) {
    const cat = matchCategory(list, s.name);
    if (!cat || have.has(cat.id)) continue;
    db.insert(roleWorkCategories).values({ roleProfileId: roleId, categoryId: cat.id, weight: s.weight, position: position++ }).run();
    have.add(cat.id);
    added++;
  }
  return added;
}

/** Adds a category to a role, or changes its weight. */
export function setRoleCategory(db: AppDatabase, roleId: string, categoryId: string, weight: RoleCategoryWeight): void {
  if (!isWeight(weight)) throw new RoleProfileError("Pick Core or Sometimes.");
  db.transaction((tx) => {
    requireRole(tx, roleId);
    if (!listCategories(tx, { includeArchived: true }).some((c) => c.id === categoryId)) throw new RoleProfileError("That category no longer exists.");
    const done = tx
      .update(roleWorkCategories)
      .set({ weight })
      .where(and(eq(roleWorkCategories.roleProfileId, roleId), eq(roleWorkCategories.categoryId, categoryId)))
      .run();
    if (!done.changes) tx.insert(roleWorkCategories).values({ roleProfileId: roleId, categoryId, weight, position: nextPosition(tx, roleId) }).run();
  });
}

export function removeRoleCategory(db: AppDatabase, roleId: string, categoryId: string): void {
  db.delete(roleWorkCategories)
    .where(and(eq(roleWorkCategories.roleProfileId, roleId), eq(roleWorkCategories.categoryId, categoryId)))
    .run();
}

/** Moves a category one place up or down in the role's order. */
export function moveRoleCategory(db: AppDatabase, roleId: string, categoryId: string, direction: "up" | "down"): void {
  db.transaction((tx) => {
    const list = tx.select().from(roleWorkCategories).where(eq(roleWorkCategories.roleProfileId, roleId)).orderBy(asc(roleWorkCategories.position)).all();
    const at = list.findIndex((l) => l.categoryId === categoryId);
    const to = direction === "up" ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= list.length) return;
    const order = list.map((l) => l.categoryId);
    [order[at], order[to]] = [order[to] as string, order[at] as string];
    order.forEach((id, i) =>
      tx
        .update(roleWorkCategories)
        .set({ position: i })
        .where(and(eq(roleWorkCategories.roleProfileId, roleId), eq(roleWorkCategories.categoryId, id)))
        .run(),
    );
  });
}

/** The listed roles the user has not added yet, to offer on the Roles page. */
export function unaddedListedRoles(db: AppDatabase): { key: string; label: string }[] {
  const have = new Set(listSavedProfiles(db).map((r) => r.profile.role.key ?? `name:${r.name.toLowerCase()}`));
  return [...roleByKey.values()].filter((r) => !have.has(r.key)).map((r) => ({ key: r.key, label: r.label }));
}

