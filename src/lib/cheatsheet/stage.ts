import { kindForName, roundKind, type RoundKind } from "../jobs/round-catalog";

/*
 * Where an interview sits in its job's hiring process, and what that means
 * for the sheet. The app decides, from the round catalog, whether the band
 * carries a first-90-days plan (hiring-manager rounds and later), a likely
 * prompt with a structure (case studies and other "show your work" rounds),
 * or neither (first screens, offer steps). Claude is told which, and a plan
 * it writes for a round that should have none is dropped in code.
 */

export const PLAN_KINDS = ["ninety", "case", "pov"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

/** The band section's heading for each kind. Fixed here, never written by Claude. */
export const PLAN_TITLES: Record<PlanKind, string> = {
  ninety: "First 90 days",
  case: "Likely prompt and structure",
  pov: "Your point of view",
};

export interface SheetStage {
  /** The catalog kind's label, such as "Hiring manager interview"; null when the round fits none. */
  kind: string | null;
  /** The catalog kind's key and group, for the role profile's rules; null when the round fits none. */
  kindKey: string | null;
  group: string | null;
  /** What this kind of round usually tests. */
  tests: string | null;
  /** 1 for the first round of the process; null when the interview is not one of the job's rounds. */
  position: number | null;
  total: number | null;
  /** True when this is the process's last interview round. */
  isFinal: boolean;
  /** The rounds of the process in order, as names, for context. */
  process: string[];
  /** What the band's plan section holds for this round, or null for none. */
  plan: PlanKind | null;
  /** Which page to write: the company page for first screens, the interviewer page from the hiring manager on. */
  focus: SheetFocus;
  /**
   * The band as the job's role profile sets it (see role-profile.ts): its
   * heading and steps, in the user's saved words. Absent with no profile.
   */
  band?: { title: string; steps: string[] };
}

export type SheetFocus = "company" | "interviewer";

/**
 * The most lines a section may have on each page, where that differs from the
 * section's own cap. 0 leaves the section off the page. An interviewer page
 * gives its room to the person, their team and the candidate's stories, and
 * keeps only a short company block; a company page has no story cards.
 */
export const FOCUS_CAPS: Record<SheetFocus, Readonly<Record<string, number>>> = {
  company: { stories: 0 },
  interviewer: { snapshot: 4, news: 4, sells: 0, rivals: 0, terms: 0, basics: 0, expected: 6, flow: 4 },
};

/**
 * Cuts a sheet's sections to its page's caps. Runs in code after compose,
 * whatever the model wrote. A section the user added themselves (`keep`) is
 * never cut by the page: they asked for it on this sheet.
 */
export function applyFocus<T extends { sections: Record<string, unknown[]>; focus?: SheetFocus }>(content: T, keep: readonly string[] = []): T {
  const caps = FOCUS_CAPS[content.focus ?? "company"];
  const sections = Object.fromEntries(
    Object.entries(content.sections)
      .map(([key, list]) => [key, caps[key] === undefined || keep.includes(key) ? list : list.slice(0, caps[key])] as const)
      .filter(([, list]) => list.length > 0),
  );
  return { ...content, sections };
}

/** About what one landscape page holds at the sheet's print size. */
export const PAGE_WORDS = 1150;

/** "Show your work" kinds that are a plan in themselves, so the 90-day form fits. */
const PLAN_ROUNDS = new Set(["plan-30-60-90", "org-plan"]);

/**
 * The plan a round calls for. Work rounds get a prompt and structure; screens
 * before the hiring manager and the steps after the decision get none;
 * everything from the hiring manager on gets the first 90 days. A round the
 * catalog does not know gets the 90 days unless it opens a longer process.
 */
export function planFor(kind: RoundKind | null, position: number | null, total: number | null): PlanKind | null {
  if (!kind) return position === 1 && (total ?? 0) > 1 ? null : "ninety";
  if (kind.group === "work") return PLAN_ROUNDS.has(kind.key) ? "ninety" : "case";
  if (kind.group === "screens") return kind.key === "hiring-manager-screen" ? "ninety" : null;
  if (kind.group === "closing") return kind.key === "final" ? "ninety" : null;
  return "ninety";
}

export function stageOf(round: { name: string }, step: { kind: string | null; name: string; isFinal: boolean } | null, position: number | null, process: readonly string[]): SheetStage {
  const kind = roundKind(step?.kind) ?? kindForName(step?.name) ?? kindForName(round.name);
  const total = process.length || null;
  return {
    kind: kind?.label ?? null,
    kindKey: kind?.key ?? null,
    group: kind?.group ?? null,
    tests: kind?.tests ?? null,
    position,
    total,
    isFinal: step?.isFinal ?? false,
    process: [...process],
    plan: planFor(kind, position, total),
    // The interviewer page goes with the rounds that get a plan: the hiring manager and everyone after.
    focus: planFor(kind, position, total) ? "interviewer" : "company",
  };
}

const PLAN_ASK: Record<PlanKind, string> = {
  ninety:
    "Write the plan section as the candidate's first 90 days: one line each for days 1-30, 31-60 and 61-90 (label is the span), then one line labeled Metrics with the measures the candidate would report, phrased in this interviewer's terms.",
  case: "Write the plan section for a case-study round: the likely prompt (label Likely prompt), then a structure for working through it, one step per line (label is the step).",
  pov: "Write the plan section as the candidate's point of view for a senior interviewer: where the function is today, what they would change, and how they would measure it, one line each (label is the step).",
};

const FOCUS_ASK: Record<SheetFocus, string> = {
  company:
    "Page: a company sheet for a first conversation. Fill the company sections (snapshot, news, sells, rivals, terms, basics). Leave stories empty: the expected questions carry the answers.",
  interviewer:
    "Page: an interviewer sheet. The candidate already knows the company, so the page is about this person, their team and the candidate's stories. Write stories (up to 5 cards, told for this interviewer's concerns), org, read and common in full. Keep the company to snapshot (at most 4 lines that matter for this conversation) and news (at most 4, the newest first). Leave sells, rivals, terms and basics empty. In expected (at most 6), point to the story that answers each question, such as \"Story 2\", instead of repeating it.",
};

/** The stage lines of the interview block in a prompt. */
export function stageLines(stage: SheetStage | null): string[] {
  if (!stage) return [];
  const where = stage.position && stage.total ? `round ${stage.position} of ${stage.total} in this job's hiring process${stage.isFinal ? ", the final round" : ""}` : null;
  return [
    `Stage: ${[stage.kind ?? "kind of round not recorded", where].filter(Boolean).join(", ")}`,
    stage.tests ? `This kind of round usually tests: ${stage.tests}` : null,
    stage.process.length > 1 ? `The process: ${stage.process.map((n, i) => `${i + 1}. ${n}`).join("; ")}` : null,
    // With a role profile the band's instruction comes with the profile's lines (see profileBrief), not from here.
    stage.band ? null : stage.plan ? PLAN_ASK[stage.plan] : "Leave the plan section empty: this round does not call for one.",
    FOCUS_ASK[stage.focus],
    `The whole sheet must print on one landscape page: about ${PAGE_WORDS} words in all. Spend them where this round is decided, and leave a section short rather than pad it.`,
  ].filter((l): l is string => l !== null);
}
