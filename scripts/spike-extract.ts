/**
 * Phase 0 check 1: does question extraction find the questions you were asked?
 *
 *   npm run spike:extract -- --source path/to/transcript.md --expected path/to/questions.txt
 *
 * --expected is a plain-text file with one question per line, written by you
 * from memory or by reading the transcript. Gate: recall of at least 90%.
 * Your transcript is read where it is and sent to the Claude API; nothing is
 * copied or written to disk.
 */
import { extname } from "node:path";
import { parseArgs } from "node:util";
import { extractQuestions, type SourceMetadata } from "../src/lib/ai/extract-questions";
import { measureRecall } from "../src/lib/spike/matching";
import { claude, fail, out, pct, readText } from "./_shared";

const GATE = 0.9;

const { values } = parseArgs({
  options: {
    source: { type: "string" },
    expected: { type: "string" },
    company: { type: "string" },
    role: { type: "string" },
    threshold: { type: "string", default: "0.5" },
  },
});
if (!values.source) fail("Usage: npm run spike:extract -- --source <transcript> [--expected <questions.txt>] [--company X] [--role Y]");

const ext = extname(values.source).toLowerCase();
const format: SourceMetadata["format"] = ext === ".md" ? "markdown" : ext === ".txt" ? "text" : "notes";
const result = await extractQuestions(claude(), readText(values.source), {
  format,
  ...(values.company ? { company: values.company } : {}),
  ...(values.role ? { role: values.role } : {}),
});

out(`Extracted ${result.questions.length} questions from ${result.interviewers.length} interviewer(s).\n`);
result.questions.forEach((q, i) => {
  const follow = q.followUpOf === null ? "" : ` (follow-up to #${q.followUpOf + 1})`;
  out(`${String(i + 1).padStart(2)}. [${q.category}] ${q.question}${follow}`);
  out(`    asked by: ${q.askedBy ?? "unknown"} · competencies: ${q.competencies.join(", ") || "none"} · difficulty ${q.difficulty}`);
});

if (values.expected) {
  const expected = readText(values.expected)
    .split("\n")
    .map((l) => l.replace(/^\s*[-*\d.)]+\s*/, "").trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const report = measureRecall(expected, result.questions.map((q) => q.question), Number(values.threshold));
  out(`\nRecall: ${pct(report.recall)} (${report.matched.length} of ${expected.length}). Gate: ${pct(GATE)}.`);
  if (report.missed.length) {
    out("\nMissed (check whether the match threshold or the extractor is at fault):");
    for (const m of report.missed) out(`  - ${m}`);
  }
  if (report.extra.length) {
    out("\nExtracted but not on your list (real questions you forgot, or false positives):");
    for (const x of report.extra) out(`  - ${x}`);
  }
  out(report.recall >= GATE ? "\nPASS" : "\nBELOW GATE");
  process.exitCode = report.recall >= GATE ? 0 : 1;
}
