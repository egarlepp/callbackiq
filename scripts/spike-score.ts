/**
 * Phase 0 check 2: does the scorer agree with your own grades?
 *
 *   npm run spike:score -- --graded path/to/graded-answers.json [--repeat 2]
 *                          [--methodology classic|demo] [--rubric-version N]
 *
 * See fixtures/spike/graded-answers.example.json for the format. Grade each
 * answer on as many rubric dimensions as you like (1-5). Gate: the scorer is
 * within ±1 of every dimension you graded on at least 80% of answers.
 * --repeat scores each answer N times and reports how often the scorer
 * disagrees with itself.
 * --methodology picks the rubric set (default classic); an item can override it
 * with its own "methodology" field. --rubric-version pins a rubric version.
 * Under demo, only each rubric's gate dimensions count toward the pass.
 */
import { parseArgs } from "node:util";
import { z } from "zod";
import { scoreAnswer } from "../src/lib/ai/score-answer";
import { DEFAULT_METHODOLOGY, METHODOLOGIES, QUESTION_CATEGORIES } from "../src/lib/db/schema";
import { gateDimensionsOf, getRubric, loadRubrics } from "../src/lib/rubrics";
import { measureAgreement, type GradedPair } from "../src/lib/spike/agreement";
import { claude, fail, out, pct, readText } from "./_shared";

const GATE = 0.8;

const gradedFileSchema = z.array(
  z.object({
    id: z.string().min(1),
    category: z.enum(QUESTION_CATEGORIES),
    methodology: z.enum(METHODOLOGIES).optional(),
    question: z.string().min(1),
    answer: z.string().min(1),
    grades: z.record(z.string(), z.number().int().min(1).max(5)),
    roleCompetencies: z.array(z.string()).optional(),
    /** What the interviewer said just before the question. */
    priorTurns: z.string().optional(),
  }),
);

const { values } = parseArgs({
  options: {
    graded: { type: "string" },
    repeat: { type: "string", default: "1" },
    methodology: { type: "string", default: DEFAULT_METHODOLOGY },
    "rubric-version": { type: "string" },
  },
});
if (!values.graded) {
  fail("Usage: npm run spike:score -- --graded <graded-answers.json> [--repeat N] [--methodology classic|demo] [--rubric-version N]");
}
const repeat = Number(values.repeat);
if (!Number.isInteger(repeat) || repeat < 1 || repeat > 5) fail("--repeat must be 1 to 5");
const defaultMethodology = z.enum(METHODOLOGIES).safeParse(values.methodology);
if (!defaultMethodology.success) fail(`--methodology must be one of ${METHODOLOGIES.join(", ")}`);
const versionArg = values["rubric-version"];
const rubricVersion = versionArg === undefined ? undefined : Number(versionArg);
if (rubricVersion !== undefined && (!Number.isInteger(rubricVersion) || rubricVersion < 1)) fail("--rubric-version must be a whole number from 1");

const parsed = gradedFileSchema.safeParse(JSON.parse(readText(values.graded)));
if (!parsed.success) fail(`Invalid graded file: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

const rubrics = loadRubrics();
const client = claude();
const pairs: GradedPair[] = [];
const selfPairs: GradedPair[] = [];

for (const item of parsed.data) {
  const rubric = getRubric(rubrics, item.category, {
    methodology: item.methodology ?? defaultMethodology.data,
    ...(rubricVersion === undefined ? {} : { version: rubricVersion }),
  });
  const unknown = Object.keys(item.grades).filter((k) => !rubric.dimensions.some((d) => d.key === k));
  if (unknown.length) fail(`${item.id}: ${unknown.join(", ")} not in rubric ${rubric.id} (${rubric.dimensions.map((d) => d.key).join(", ")})`);

  const runs = [];
  for (let r = 0; r < repeat; r += 1) {
    runs.push(
      await scoreAnswer(client, {
        rubric,
        question: item.question,
        answer: item.answer,
        ...(item.roleCompetencies ? { roleCompetencies: item.roleCompetencies } : {}),
        ...(item.priorTurns ? { priorTurns: item.priorTurns } : {}),
      }),
    );
  }
  const first = runs[0];
  if (!first) continue;
  const model = Object.fromEntries(first.dimensions.map((d) => [d.key, d.score]));
  pairs.push({ id: item.id, human: item.grades, model, gate: gateDimensionsOf(rubric) });
  for (const other of runs.slice(1)) {
    selfPairs.push({ id: item.id, human: model, model: Object.fromEntries(other.dimensions.map((d) => [d.key, d.score])) });
  }
  out(`${item.id}: overall ${first.overall}/100 · ${first.dimensions.map((d) => `${d.key} ${d.score}${item.grades[d.key] === undefined ? "" : ` (you ${item.grades[d.key]})`}`).join(", ")}`);
}

const report = measureAgreement(pairs);
out(`\nAnswers within ±1 on every gated dimension you graded: ${pct(report.answerAgreement)} of ${report.gatedAnswers}. Gate: ${pct(GATE)}.`);
out(`Individual grades within ±1: ${pct(report.dimensionAgreement)}.`);
out("\nPer dimension (mean difference > 0 means the scorer is more generous than you):");
for (const [key, s] of Object.entries(report.perDimension)) {
  out(`  ${key.padEnd(20)} ${pct(s.agreement).padStart(4)} agree · mean difference ${s.meanDifference >= 0 ? "+" : ""}${s.meanDifference.toFixed(2)} · n=${s.count}`);
}
if (report.disagreements.length) {
  out("\nDisagreements by more than 1 point:");
  for (const d of report.disagreements) out(`  ${d.id} ${d.key}: you ${d.human}, scorer ${d.model}`);
}
if (selfPairs.length) {
  const self = measureAgreement(selfPairs, 0);
  out(`\nSelf-consistency across repeats: identical scores on ${pct(self.dimensionAgreement)} of dimension grades.`);
}
out(report.answerAgreement >= GATE ? "\nPASS" : "\nBELOW GATE");
process.exitCode = report.answerAgreement >= GATE ? 0 : 1;
