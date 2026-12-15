import type { CheatSheetContent, SheetProblem } from "../db/schema";
import { INTRO_MAX_NUMBERS, INTRO_MAX_WORDS, introWords, sectionByKey, sheetWords } from "./model";
import { PAGE_WORDS } from "./stage";
import { numbersIn } from "./said";

/*
 * Checks on a finished sheet. They only report: nothing here rewrites a line.
 *
 * The ones below are worked out in code, on every sheet however it was made,
 * each time it is shown: a figure about the candidate that none of the line's
 * cited facts holds, and an intro too long to say in 20 seconds. A second,
 * small Claude call (ai/cheat-sheet.ts checkSheetWithClaude) looks for what
 * code cannot see: figures reworded ("nearly 60%") and common ground on a
 * personal topic. Its findings are stored with the sheet.
 */

export const PROBLEM_LABELS: Record<SheetProblem["kind"], string> = {
  number: "Figure not in a cited fact",
  topic: "Personal topic",
  intro: "Intro too long to say in 20 seconds",
  length: "Too long for one page",
};

/** Sections whose figures must come from the cited facts. "said" quotes the wrong figure on purpose. */
const NUMBER_CHECKED = (key: string): boolean => sectionByKey.get(key)?.kind === "you" && key !== "said";

export function codeChecks(content: CheatSheetContent, factText: ReadonlyMap<string, string>): SheetProblem[] {
  const problems: SheetProblem[] = [];
  for (const [key, list] of Object.entries(content.sections)) {
    if (!NUMBER_CHECKED(key)) continue;
    list.forEach((it, index) => {
      // A line already marked as a fill-in is not presented as backed by anything.
      if (it.flag === "fill_in" || it.flag === "unverified" || !it.factIds.length) return;
      const backed = new Set(it.factIds.flatMap((id) => numbersIn(factText.get(id) ?? "")));
      const loose = [...new Set(numbersIn(it.text))].filter((n) => !backed.has(n));
      if (loose.length) problems.push({ section: key, index, kind: "number", message: `${loose.join(", ")} ${loose.length === 1 ? "appears" : "appear"} in no fact this line cites.` });
    });
  }
  const intro = content.sections.intro ?? [];
  const words = introWords(intro);
  if (words > INTRO_MAX_WORDS) problems.push({ section: "intro", index: 0, kind: "intro", message: `${words} words; ${INTRO_MAX_WORDS} is about 20 seconds.` });
  const figures = intro.flatMap((it) => numbersIn(it.text)).length;
  if (figures > INTRO_MAX_NUMBERS) problems.push({ section: "intro", index: 0, kind: "intro", message: `${figures} numbers; more than ${INTRO_MAX_NUMBERS} is hard to take in by ear.` });
  const total = sheetWords(content);
  if (total > PAGE_WORDS * 1.1) problems.push({ section: "intro", index: 0, kind: "length", message: `About ${total} words; one landscape page holds about ${PAGE_WORDS}. Shorten it under Edit the sheet, or it prints on two pages.` });
  return problems;
}

/** Code's findings first, then the stored ones that add something: the same line and kind is listed once. */
export function mergeProblems(code: readonly SheetProblem[], stored: readonly SheetProblem[]): SheetProblem[] {
  const seen = new Set(code.map((p) => `${p.section}:${p.index}:${p.kind}`));
  return [...code, ...stored.filter((p) => !seen.has(`${p.section}:${p.index}:${p.kind}`))];
}

/** "Lead with, line 2" for a problem's place on the sheet. */
export function problemPlace(p: Pick<SheetProblem, "section" | "index" | "kind">): string {
  if (p.kind === "length") return "Whole sheet";
  const def = sectionByKey.get(p.section);
  return `${def?.title ?? p.section}, line ${p.index + 1}`;
}
