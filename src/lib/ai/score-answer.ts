import { z } from "zod";
import { bucketFor, overallScore, type Rubric } from "../rubrics";
import { scorerCountsLine } from "../text/delivery-facts";
import type { ClaudeClient, Effort } from "./client";

export interface DeliveryMetrics {
  durationSeconds: number;
  wordsPerMinute: number;
  fillersPerMinute: number;
}

export interface ScoreRequest {
  rubric: Rubric;
  question: string;
  answer: string;
  /** Competencies from the target job description, if any. */
  roleCompetencies?: string[];
  delivery?: DeliveryMetrics;
  /** What the interviewer said just before the question, for judging callbacks and engagement. */
  priorTurns?: string;
}

const modelOutputSchema = z.object({
  dimensions: z.array(
    z.object({
      key: z.string(),
      score: z.number().int().min(1).max(5),
      rationale: z.string().min(1),
      /** One concrete change that would raise this score. Empty when the score is 5. */
      fix: z.string(),
    }),
  ),
  redFlags: z.array(z.string()),
});

export interface DimensionResult {
  key: string;
  name: string;
  score: number;
  rationale: string;
  fix: string;
}

export interface ScoreResult {
  rubricId: string;
  rubricVersion: number;
  methodology: Rubric["methodology"];
  overall: number;
  dimensions: DimensionResult[];
  good: string[];
  bad: string[];
  ugly: string[];
}

const CLASSIC_FRAMING = "You are a strict, consistent interview coach scoring one spoken answer against a fixed rubric.";

/**
 * The rubric part of the prompt is identical across calls, so it is cached.
 * Classic rubrics carry no framing or notes, so their prompt is unchanged from before methodologies existed.
 */
export function rubricPrompt(rubric: Rubric): string {
  const dims = rubric.dimensions
    .map(
      (d) =>
        `- ${d.key} (${d.name}, weight ${d.weight})\n  1: ${d.anchors["1"]}\n  3: ${d.anchors["3"]}\n  5: ${d.anchors["5"]}`,
    )
    .join("\n");
  const notes = (rubric.scorerNotes ?? []).map((n) => `\n- ${n}`).join("");
  return `${rubric.framing ?? CLASSIC_FRAMING}

Rubric: ${rubric.id} v${rubric.version}. ${rubric.description}
Score every dimension below with an integer from 1 to 5. Use the anchors exactly; 2 and 4 sit between them.
${dims}

Delivery target: ${rubric.target.durationSeconds.min}-${rubric.target.durationSeconds.max} seconds, ${rubric.target.wordsPerMinute.min}-${rubric.target.wordsPerMinute.max} words per minute, at most ${rubric.target.maxFillersPerMinute} filler words per minute. If no delivery metrics are given, score delivery from the text alone and say so in the rationale.

Red flags to report verbatim if present: ${rubric.redFlags.join("; ")}.

Rules:
- Return exactly one entry per dimension key listed, in the same order.
- Judge only what the candidate said. Do not reward claims for sounding impressive; reward specificity and evidence.
- Each rationale is one or two sentences quoting or pointing at the answer. Each fix is one concrete change.
- The same answer must get the same scores every time; do not grade on a curve.${notes}`;
}

/** A score plus the model that actually produced it (the API may fall back to another model). */
export type ScoredAnswer = ScoreResult & { model: string };

export async function scoreAnswer(client: ClaudeClient, req: ScoreRequest, effort: Effort = "high"): Promise<ScoredAnswer> {
  const parts: string[] = [];
  if (req.priorTurns?.trim()) parts.push(`<prior_turns>\n${req.priorTurns.trim()}\n</prior_turns>`);
  parts.push(`<question>\n${req.question}\n</question>`, `<answer>\n${req.answer}\n</answer>`);
  parts.push(scorerCountsLine(req.answer));
  if (req.roleCompetencies?.length) parts.push(`Role competencies: ${req.roleCompetencies.join(", ")}`);
  if (req.delivery) {
    const d = req.delivery;
    parts.push(
      `Delivery metrics: ${d.durationSeconds.toFixed(0)} s, ${d.wordsPerMinute.toFixed(0)} words per minute, ${d.fillersPerMinute.toFixed(1)} fillers per minute`,
    );
  }
  const { data, model } = await client.generateStructured({
    feature: "score-answer",
    system: rubricPrompt(req.rubric),
    input: parts.join("\n\n"),
    schema: modelOutputSchema,
    effort,
  });
  return { ...assembleScore(req.rubric, data), model };
}

/** Checks the model covered every rubric dimension, then derives the overall score and feedback buckets in code. */
export function assembleScore(rubric: Rubric, output: z.infer<typeof modelOutputSchema>): ScoreResult {
  const byKey = new Map(output.dimensions.map((d) => [d.key, d]));
  const missing = rubric.dimensions.filter((d) => !byKey.has(d.key)).map((d) => d.key);
  if (missing.length > 0) throw new Error(`Scorer omitted dimensions: ${missing.join(", ")}`);

  const dimensions: DimensionResult[] = rubric.dimensions.map((d) => {
    const out = byKey.get(d.key);
    if (!out) throw new Error(`Scorer omitted dimension ${d.key}`);
    return { key: d.key, name: d.name, score: out.score, rationale: out.rationale, fix: out.fix };
  });
  const good: string[] = [];
  const bad: string[] = [];
  const ugly: string[] = [...output.redFlags];
  for (const d of dimensions) {
    const bucket = bucketFor(d.score);
    if (bucket === "good") good.push(`${d.name}: ${d.rationale}`);
    else if (bucket === "bad") bad.push(`${d.name}: ${d.rationale} Fix: ${d.fix}`);
    else ugly.push(`${d.name}: ${d.rationale} Fix: ${d.fix}`);
  }
  return {
    rubricId: rubric.id,
    rubricVersion: rubric.version,
    methodology: rubric.methodology,
    overall: overallScore(rubric, Object.fromEntries(dimensions.map((d) => [d.key, d.score]))),
    dimensions,
    good,
    bad,
    ugly,
  };
}
