import type { CheatSheetContent, SheetItem } from "../db/schema";
import { SECTIONS, type SectionDef } from "./model";

/*
 * Where the sheet's column sections print. Each section has a home column;
 * when a whole column has nothing in it (no company research, say), the
 * sections that do have lines are spread over three columns in their usual
 * order, so the page never collapses to one long column or prints a blank
 * stripe.
 */

/** How much taller than an even split the tallest home column may be before the sections are spread evenly. */
const LOPSIDED = 1.15;

/** The reading order of an interviewer page's columns. */
const INTERVIEWER_ORDER = ["people", "read", "common", "org", "customers", "competitors", "news", "snapshot", "terms", "language", "compliance", "stack", "topics", "fundamentals", "stories", "numbers", "said", "risks", "custom", "expected", "ask", "flow"];

/** Sections shown in the title block, not in a column. */
const HEAD_KEYS = new Set(["intro", "lead"]);

/** Rough printed height of a section: its heading plus its lines, longer lines counting for more. */
export function sectionWeight(items: readonly SheetItem[]): number {
  return 2 + items.reduce((n, it) => n + 1 + Math.floor((it.label.length + it.text.length) / 70), 0);
}

/** The best split of `weights` into three runs, in order: the one whose heaviest run is lightest. */
function splitInThree(weights: readonly number[]): [number, number] {
  let best: [number, number] = [1, 2];
  let bestMax = Infinity;
  const sum = (from: number, to: number) => weights.slice(from, to).reduce((a, b) => a + b, 0);
  for (let i = 1; i < weights.length - 1; i += 1) {
    for (let j = i + 1; j < weights.length; j += 1) {
      const max = Math.max(sum(0, i), sum(i, j), sum(j, weights.length));
      if (max < bestMax) {
        bestMax = max;
        best = [i, j];
      }
    }
  }
  return best;
}

/**
 * The sections of each printed column, left to right. Three columns whenever
 * at least three sections have lines; fewer only when there are fewer sections
 * than that.
 */
export function sheetColumns(content: Pick<CheatSheetContent, "sections" | "focus">): SectionDef[][] {
  const has = (d: SectionDef) => d.column !== "band" && !HEAD_KEYS.has(d.key) && (content.sections[d.key] ?? []).length > 0;
  if (content.focus === "interviewer") {
    // The person and their team first, then the stories, then the questions: always spread evenly.
    const order = [...INTERVIEWER_ORDER.flatMap((k) => SECTIONS.filter((d) => d.key === k)), ...SECTIONS.filter((d) => !INTERVIEWER_ORDER.includes(d.key))].filter(has);
    if (order.length <= 3) return order.length ? order.map((d) => [d]) : [[]];
    const [a, b] = splitInThree(order.map((d) => sectionWeight(content.sections[d.key] ?? [])));
    return [order.slice(0, a), order.slice(a, b), order.slice(b)];
  }
  const filled = SECTIONS.filter(has);
  const home = ([1, 2, 3] as const).map((n) => filled.filter((d) => d.column === n));
  if (filled.length <= 3) return home.every((c) => c.length > 0) ? home : filled.length ? filled.map((d) => [d]) : [[]];
  const weight = (defs: readonly SectionDef[]) => defs.reduce((n, d) => n + sectionWeight(content.sections[d.key] ?? []), 0);
  const [i, j] = splitInThree(filled.map((d) => weight([d])));
  const even = [filled.slice(0, i), filled.slice(i, j), filled.slice(j)];
  // Home columns are kept unless one is empty or one runs well past the others,
  // which is what pushes a full sheet onto a second page.
  const tallest = (cols: SectionDef[][]) => Math.max(...cols.map(weight));
  return home.every((c) => c.length > 0) && tallest(home) <= tallest(even) * LOPSIDED ? home : even;
}
