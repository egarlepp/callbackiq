import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  DEFAULT_METHODOLOGY,
  METHODOLOGIES,
  QUESTION_CATEGORIES,
  type Methodology,
  type QuestionCategory,
} from "../db/schema";

const anchorText = z.string().min(1);

export const rubricSchema = z
  .object({
    id: z.string().regex(/^[a-z_]+$/),
    version: z.number().int().min(1),
    category: z.enum(QUESTION_CATEGORIES),
    /** Files written before methodologies existed are classic. */
    methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
    /** Replaces the scorer's opening framing sentence. Classic rubrics leave it out, keeping the original prompt. */
    framing: z.string().min(1).optional(),
    /** Extra scorer rules appended after the standard ones. */
    scorerNotes: z.array(z.string().min(1)).optional(),
    /**
     * Dimensions the agreement check gates on. Others are still scored and reported,
     * but leave out the ones a single answer can't show reliably. Defaults to all.
     */
    gateDimensions: z.array(z.string().regex(/^[a-z_]+$/)).min(1).optional(),
    description: z.string().min(1),
    target: z.object({
      durationSeconds: z.object({ min: z.number().positive(), max: z.number().positive() }),
      wordsPerMinute: z.object({ min: z.number().positive(), max: z.number().positive() }),
      maxFillersPerMinute: z.number().nonnegative(),
    }),
    dimensions: z
      .array(
        z.object({
          key: z.string().regex(/^[a-z_]+$/),
          name: z.string().min(1),
          weight: z.number().gt(0).lte(1),
          anchors: z.object({ "1": anchorText, "3": anchorText, "5": anchorText }),
        }),
      )
      .min(1),
    redFlags: z.array(z.string().min(1)),
  })
  .superRefine((r, ctx) => {
    const total = r.dimensions.reduce((sum, d) => sum + d.weight, 0);
    if (Math.abs(total - 1) > 1e-6) ctx.addIssue({ code: "custom", message: `weights sum to ${total}, expected 1` });
    const keys = new Set(r.dimensions.map((d) => d.key));
    if (keys.size !== r.dimensions.length) ctx.addIssue({ code: "custom", message: "dimension keys must be unique" });
    if (r.target.durationSeconds.min > r.target.durationSeconds.max) {
      ctx.addIssue({ code: "custom", message: "durationSeconds.min exceeds max" });
    }
    for (const g of r.gateDimensions ?? []) {
      if (!keys.has(g)) ctx.addIssue({ code: "custom", message: `gate dimension ${g} is not a rubric dimension` });
    }
    const expectedId = rubricIdFor(r.category, r.methodology);
    if (r.id !== expectedId) ctx.addIssue({ code: "custom", message: `id must be ${expectedId} for a ${r.methodology} ${r.category} rubric` });
  });
export type Rubric = z.infer<typeof rubricSchema>;

/** Classic rubric ids are the bare category ("behavioral"); others add the methodology ("behavioral_demo"). */
export function rubricIdFor(category: QuestionCategory, methodology: Methodology): string {
  return methodology === DEFAULT_METHODOLOGY ? category : `${category}_${methodology}`;
}

const FILE_PATTERN = /^([a-z_]+)\.v(\d+)\.json$/;

/** Loads and validates every rubric file. Throws on the first invalid file. */
// Rubrics are read at runtime from the project folder; the ignore comments stop
// Next's file tracer from bundling the whole project because of these reads.
export function loadRubrics(dir: string = path.join(/*turbopackIgnore: true*/ process.cwd(), "rubrics")): Rubric[] {
  const rubrics: Rubric[] = [];
  for (const name of readdirSync(/*turbopackIgnore: true*/ dir).sort()) {
    const match = FILE_PATTERN.exec(name);
    if (!match) continue;
    const parsed = rubricSchema.safeParse(JSON.parse(readFileSync(path.join(/*turbopackIgnore: true*/ dir, name), "utf8")));
    if (!parsed.success) throw new Error(`Invalid rubric ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
    if (parsed.data.id !== match[1] || parsed.data.version !== Number(match[2])) {
      throw new Error(`Rubric ${name}: id and version must match the file name`);
    }
    rubrics.push(parsed.data);
  }
  return rubrics;
}

export interface RubricQuery {
  /** Defaults to classic. */
  methodology?: Methodology;
  /** A specific version for re-scoring; defaults to the newest. */
  version?: number;
}

/** The newest (or a specific) rubric for a category under a methodology. */
export function getRubric(rubrics: readonly Rubric[], category: QuestionCategory, query: RubricQuery = {}): Rubric {
  const methodology = query.methodology ?? DEFAULT_METHODOLOGY;
  const candidates = rubrics.filter(
    (r) => r.category === category && r.methodology === methodology && (query.version === undefined || r.version === query.version),
  );
  const best = candidates.sort((a, b) => b.version - a.version)[0];
  if (!best) throw new Error(`No ${methodology} rubric for ${category}${query.version === undefined ? "" : ` v${query.version}`}`);
  return best;
}

/** The exact rubric a score or grade was recorded under, for re-scoring it like for like. */
export function getRubricById(rubrics: readonly Rubric[], id: string, version: number): Rubric {
  const found = rubrics.find((r) => r.id === id && r.version === version);
  if (!found) throw new Error(`Rubric ${id} v${version} is no longer installed`);
  return found;
}

/** Dimension keys the agreement check gates on. */
export function gateDimensionsOf(rubric: Rubric): string[] {
  return rubric.gateDimensions ?? rubric.dimensions.map((d) => d.key);
}

export type FeedbackBucket = "good" | "bad" | "ugly";

/** Maps a 1-5 dimension score to Good (4-5), Bad (2-3) or Ugly (1). */
export function bucketFor(score: number): FeedbackBucket {
  if (!Number.isInteger(score) || score < 1 || score > 5) throw new RangeError("score must be an integer from 1 to 5");
  if (score >= 4) return "good";
  if (score >= 2) return "bad";
  return "ugly";
}

/** Weighted 0-100 overall score from 1-5 dimension scores. */
export function overallScore(rubric: Rubric, scores: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const d of rubric.dimensions) {
    const s = scores[d.key];
    if (s === undefined) throw new Error(`Missing score for dimension ${d.key}`);
    bucketFor(s);
    total += d.weight * ((s - 1) / 4);
  }
  return Math.round(total * 100);
}
