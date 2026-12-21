import { and, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { attempts, humanGrades, scoreReviews, userRubrics } from "../db/schema";
import { rubricSchema, type Rubric } from "../rubrics";

/** Your versions start here, well above any shipped file's version. */
export const USER_VERSION_START = 101;
export const MAX_RUBRIC_TEXT = 600;
export const MAX_RED_FLAGS = 12;

/** True for a version you made in the app rather than a file in rubrics/. */
export function isUserVersion(version: number): boolean {
  return version >= USER_VERSION_START;
}

export interface UserRubricInfo {
  rubricId: string;
  version: number;
  basedOnVersion: number;
  note: string | null;
  createdAt: Date;
}

/**
 * Your rubric versions, validated like the files. One that no longer passes
 * (a schema change in a later release) is left out rather than stopping scoring.
 */
export function listUserRubrics(db: AppDatabase): Rubric[] {
  const out: Rubric[] = [];
  for (const row of db.select().from(userRubrics).all()) {
    const parsed = rubricSchema.safeParse(row.body);
    if (parsed.success && parsed.data.id === row.rubricId && parsed.data.version === row.version) out.push(parsed.data);
    else console.warn(`[rubrics] your version ${row.rubricId} v${row.version} is not valid and was left out`);
  }
  return out;
}

export function userRubricInfo(db: AppDatabase): UserRubricInfo[] {
  return db
    .select({
      rubricId: userRubrics.rubricId,
      version: userRubrics.version,
      basedOnVersion: userRubrics.basedOnVersion,
      note: userRubrics.note,
      createdAt: userRubrics.createdAt,
    })
    .from(userRubrics)
    .orderBy(desc(userRubrics.createdAt))
    .all();
}

const anchor = z.string().trim().min(1, "Every anchor needs text").max(MAX_RUBRIC_TEXT);

export const rubricEditSchema = z.object({
  description: z.string().trim().min(1, "Add a description").max(MAX_RUBRIC_TEXT),
  dimensions: z
    .array(
      z.object({
        key: z.string(),
        name: z.string().trim().min(1, "Every dimension needs a name").max(80),
        weightPercent: z.number().int().min(1, "Each weight is at least 1%").max(100),
        anchors: z.object({ "1": anchor, "3": anchor, "5": anchor }),
        gate: z.boolean(),
      }),
    )
    .min(1),
  redFlags: z.array(z.string().trim().min(1).max(MAX_RUBRIC_TEXT)).max(MAX_RED_FLAGS),
  target: z.object({
    durationSeconds: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
    wordsPerMinute: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
    maxFillersPerMinute: z.number().nonnegative().max(60),
  }),
  note: z.string().trim().max(MAX_RUBRIC_TEXT).optional(),
});
export type RubricEdit = z.infer<typeof rubricEditSchema>;

/** The edit form's starting values for a rubric. */
export function editFromRubric(r: Rubric): RubricEdit {
  const gate = new Set(r.gateDimensions ?? r.dimensions.map((d) => d.key));
  return {
    description: r.description,
    dimensions: r.dimensions.map((d) => ({
      key: d.key,
      name: d.name,
      weightPercent: Math.round(d.weight * 100),
      anchors: { ...d.anchors },
      gate: gate.has(d.key),
    })),
    redFlags: [...r.redFlags],
    target: structuredClone(r.target),
  };
}

/**
 * Saves your version of a rubric: a copy of `from` with your edits, as the
 * next version. Dimension keys stay the same, so grades and scores made under
 * earlier versions still line up. New scores use it from now on, and it starts
 * uncalibrated until an agreement check passes under it.
 */
export function createUserRubric(db: AppDatabase, installed: readonly Rubric[], from: Rubric, input: RubricEdit): Rubric {
  const edit = rubricEditSchema.parse(input);
  const keys = from.dimensions.map((d) => d.key);
  if (edit.dimensions.length !== keys.length || edit.dimensions.some((d, i) => d.key !== keys[i])) {
    throw new Error("Dimensions can be renamed and reweighted, not added or removed");
  }
  const total = edit.dimensions.reduce((n, d) => n + d.weightPercent, 0);
  if (total !== 100) throw new Error(`Weights add up to ${total}%; they must add up to 100%`);
  if (edit.target.durationSeconds.min > edit.target.durationSeconds.max) throw new Error("The shortest answer length is longer than the longest");
  if (edit.target.wordsPerMinute.min > edit.target.wordsPerMinute.max) throw new Error("The slowest pace is faster than the fastest");
  const gate = edit.dimensions.filter((d) => d.gate).map((d) => d.key);
  if (gate.length === 0) throw new Error("Keep at least one dimension in the agreement check");

  const newest = Math.max(0, ...installed.filter((r) => r.id === from.id).map((r) => r.version));
  const version = Math.max(USER_VERSION_START, newest + 1);
  const body = rubricSchema.parse({
    ...from,
    version,
    description: edit.description,
    target: edit.target,
    redFlags: edit.redFlags,
    gateDimensions: gate.length === keys.length && from.gateDimensions === undefined ? undefined : gate,
    dimensions: edit.dimensions.map((d) => ({ key: d.key, name: d.name, weight: d.weightPercent / 100, anchors: d.anchors })),
  });
  db.insert(userRubrics)
    .values({ rubricId: from.id, version, basedOnVersion: from.version, body: body as unknown as Record<string, unknown>, note: edit.note || null })
    .run();
  return body;
}

export interface RubricUsage {
  scores: number;
  grades: number;
  reviews: number;
}

/** How many scores, grades and reviews were made under one rubric version. */
export function rubricUsage(db: AppDatabase, rubricId: string, version: number): RubricUsage {
  const scores = db.select({ n: count() }).from(attempts).where(and(eq(attempts.rubricId, rubricId), eq(attempts.rubricVersion, version))).get()?.n ?? 0;
  const grades = db.select({ n: count() }).from(humanGrades).where(and(eq(humanGrades.rubricId, rubricId), eq(humanGrades.rubricVersion, version))).get()?.n ?? 0;
  const reviews = db.select({ n: count() }).from(scoreReviews).where(and(eq(scoreReviews.rubricId, rubricId), eq(scoreReviews.rubricVersion, version))).get()?.n ?? 0;
  return { scores, grades, reviews };
}

/**
 * Deletes one of your versions. Only while nothing was scored, graded or
 * reviewed under it: those records name the version, and without it they
 * could no longer be shown or rechecked like for like.
 */
export function deleteUserRubric(db: AppDatabase, rubricId: string, version: number): void {
  if (!isUserVersion(version)) throw new Error("Only your own versions can be deleted");
  const used = rubricUsage(db, rubricId, version);
  if (used.scores + used.grades + used.reviews > 0) {
    throw new Error("This version has scores, grades or reviews made under it, so it stays. Make a new version instead");
  }
  db.delete(userRubrics).where(and(eq(userRubrics.rubricId, rubricId), eq(userRubrics.version, version))).run();
}

export interface DimensionHint {
  key: string;
  reviews: number;
  changed: number;
  /** Average of your score minus Claude's, over the reviews that changed it. */
  meanChange: number;
  notes: string[];
}

/** Where you changed Claude's scores under one rubric version, per dimension, with your latest notes. */
export function reviewHints(db: AppDatabase, rubricId: string, version: number): DimensionHint[] {
  const rows = db
    .select({ claude: scoreReviews.claudeScores, scores: scoreReviews.scores, notes: scoreReviews.notes })
    .from(scoreReviews)
    .where(and(eq(scoreReviews.rubricId, rubricId), eq(scoreReviews.rubricVersion, version)))
    .orderBy(desc(scoreReviews.updatedAt))
    .all();
  const byKey = new Map<string, DimensionHint & { diffSum: number }>();
  for (const r of rows) {
    for (const [key, mine] of Object.entries(r.scores)) {
      const h = byKey.get(key) ?? { key, reviews: 0, changed: 0, meanChange: 0, notes: [], diffSum: 0 };
      h.reviews += 1;
      const claude = r.claude[key];
      if (claude !== undefined && claude !== mine) {
        h.changed += 1;
        h.diffSum += mine - claude;
      }
      const note = r.notes[key];
      if (note && h.notes.length < 3) h.notes.push(note);
      byKey.set(key, h);
    }
  }
  return [...byKey.values()].map(({ diffSum, ...h }) => ({ ...h, meanChange: h.changed ? diffSum / h.changed : 0 }));
}
