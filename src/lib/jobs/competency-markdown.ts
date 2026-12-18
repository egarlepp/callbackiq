/*
 * A job's competencies as Markdown, so they can be read and edited as text:
 *
 *   ## Core
 *   - **Team building & hiring**
 *     > build and scale a team of 12+ Solutions Engineers
 *
 * The heading sets the weight (Core, Important, Nice to have, or Yours for
 * your own additions) and the quote under a name is the job description's
 * evidence for it. Pure: no React, no database.
 */

export const WEIGHT_HEADINGS = [
  { weight: 3, heading: "Core" },
  { weight: 2, heading: "Important" },
  { weight: 1, heading: "Nice to have" },
  { weight: null, heading: "Yours" },
] as const;

export interface MarkdownCompetency {
  name: string;
  /** 3, 2 or 1 from the analysis; null for your own additions. */
  weight: 3 | 2 | 1 | null;
  evidence: string | null;
}

export const MAX_COMPETENCIES = 20;
const MAX_NAME = 80;
const MAX_EVIDENCE = 400;

export function competenciesToMarkdown(list: readonly { name: string; weight: number | null; evidence: string | null }[]): string {
  const sections: string[] = [];
  for (const { weight, heading } of WEIGHT_HEADINGS) {
    const items = list.filter((c) => (weight === null ? c.weight !== 3 && c.weight !== 2 && c.weight !== 1 : c.weight === weight));
    if (!items.length) continue;
    const lines = items.flatMap((c) => [`- **${c.name}**`, ...(c.evidence?.trim() ? [`  > ${c.evidence.trim().replace(/\s+/g, " ")}`] : [])]);
    sections.push([`## ${heading}`, ...lines].join("\n"));
  }
  return sections.join("\n\n");
}

const HEADING_WEIGHTS = new Map<string, 3 | 2 | 1 | null>([
  ["core", 3],
  ["important", 2],
  ["nice to have", 1],
  ["nice", 1],
  ["yours", null],
  ["mine", null],
]);

export type ParseResult = { ok: true; competencies: MarkdownCompetency[] } | { ok: false; error: string };

const stripMarks = (s: string) =>
  s
    .replace(/^\*\*(.*)\*\*$/, "$1")
    .replace(/^__(.*)__$/, "$1")
    .replace(/^\*(.*)\*$/, "$1")
    .trim();
const stripQuotes = (s: string) => s.replace(/^["“”']+|["“”']+$/g, "").trim();

/**
 * Reads the Markdown back. Bullets before any heading are your own; a quote
 * ("> …") or an indented line under a bullet is its evidence. Repeats keep
 * the first. Unknown headings are an error, so a typo can't silently change
 * a weight.
 */
export function parseCompetencyMarkdown(md: string): ParseResult {
  const out: MarkdownCompetency[] = [];
  const seen = new Set<string>();
  let weight: MarkdownCompetency["weight"] = null;
  let current: MarkdownCompetency | null = null;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (heading) {
      const label = (heading[1] ?? "")
        .replace(/[·:(].*$/, "")
        .trim()
        .toLowerCase();
      if (!HEADING_WEIGHTS.has(label))
        return { ok: false, error: `“${heading[1]}” isn't a heading Job Fit knows. Use Core, Important, Nice to have or Yours.` };
      weight = HEADING_WEIGHTS.get(label) ?? null;
      current = null;
      continue;
    }
    const bullet = /^\s{0,1}[-*+]\s+(.+)$/.exec(line) ?? /^\d+[.)]\s+(.+)$/.exec(line.trim());
    if (bullet && !/^\s{2,}/.test(line)) {
      const name = stripMarks((bullet[1] ?? "").trim());
      if (!name) continue;
      if (name.length > MAX_NAME) return { ok: false, error: `Keep each competency name to ${MAX_NAME} characters (“${name.slice(0, 30)}…”).` };
      const key = name.toLowerCase();
      if (seen.has(key)) {
        current = null;
        continue;
      }
      seen.add(key);
      current = { name, weight, evidence: null };
      out.push(current);
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    const text = stripQuotes(quote ? (quote[1] ?? "") : line.trim());
    if (current && text) {
      const evidence = current.evidence ? `${current.evidence} ${text}` : text;
      current.evidence = evidence.slice(0, MAX_EVIDENCE);
      continue;
    }
    if (!current && text) return { ok: false, error: `Put each competency on a line starting with “- ”. This line has none: “${text.slice(0, 40)}”.` };
  }
  if (out.length > MAX_COMPETENCIES) return { ok: false, error: `Keep it to ${MAX_COMPETENCIES} competencies or fewer.` };
  return { ok: true, competencies: out };
}
