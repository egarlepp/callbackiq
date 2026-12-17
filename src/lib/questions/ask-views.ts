import { ROUND_KIND_LABELS } from "../jobs/round-catalog";
import { tagMatches } from "../services/ask-library";
import { normalizeText } from "../services/similar";

/*
 * The three looks of the Questions to ask page and the pure helpers behind
 * them. Table: every question with its tags, for tagging in bulk. By stage:
 * one stage of the process at a time, built around the next interview of that
 * stage. Lists: a rail of ready-made lists, a compact table and one question
 * in a side panel.
 */

export const ASK_VIEWS = ["table", "stages", "lists"] as const;
export type AskView = (typeof ASK_VIEWS)[number];
export const DEFAULT_ASK_VIEW: AskView = "table";
/** Remembers the look picked last, so the page opens on it next time. */
export const ASK_VIEW_COOKIE = "callbackiq-ask-view";

export function parseAskView(value: string | undefined | null): AskView | null {
  return (ASK_VIEWS as readonly string[]).includes(value ?? "") ? (value as AskView) : null;
}

/** The stage strip's entry for questions with no stage tag. */
export const ANY_STAGE = "__any";

/** Where a stage sits in the hiring process: the first round kind it names ("Final round" is a "Final interview"). */
function stageRank(stage: string): number {
  const exact = ROUND_KIND_LABELS.findIndex((l) => l.toLowerCase() === stage.toLowerCase());
  if (exact >= 0) return exact;
  const loose = ROUND_KIND_LABELS.findIndex((l) => tagMatches(stage, l));
  return loose >= 0 ? loose : Number.MAX_SAFE_INTEGER;
}

/** Stages in the order of the hiring process (the round catalog), then any others A to Z. */
export function orderStages(stages: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const s of stages) {
    const t = s.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()].sort((a, b) => {
    return stageRank(a) - stageRank(b) || a.localeCompare(b);
  });
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The questions tagged with a stage; ANY_STAGE: the ones with no stage tag. */
export function questionsForStage<T extends { stages: readonly string[] }>(questions: readonly T[], stage: string): T[] {
  return stage === ANY_STAGE ? questions.filter((q) => !q.stages.length) : questions.filter((q) => q.stages.some((s) => same(s, stage)));
}

export const ANYONE = "Anyone";

/**
 * Groups questions by who to ask, one audience per question so a question
 * shows once. Groups that fit come first, then the rest in the order their
 * first question had; "Anyone" (no audience) comes last.
 */
export function groupByAudience<T extends { audiences: readonly string[] }>(
  questions: readonly T[],
  /** Audiences to prefer, such as the people on the interview: a question goes under the first of its audiences that fits, and those groups come first. */
  fits: (audience: string) => boolean = () => false,
): { audience: string; questions: T[] }[] {
  const groups = new Map<string, { audience: string; questions: T[] }>();
  for (const q of questions) {
    const audience = (q.audiences.find(fits) ?? q.audiences[0])?.trim() || ANYONE;
    const key = audience.toLowerCase();
    const g = groups.get(key) ?? { audience, questions: [] };
    g.questions.push(q);
    groups.set(key, g);
  }
  const list = [...groups.values()];
  const rank = (g: { audience: string }) => (g.audience === ANYONE ? 2 : fits(g.audience) ? 0 : 1);
  return list.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map(({ g }) => g);
}

/** Whether a question's wording is on an interview's list. */
export function onList(text: string, list: readonly string[]): boolean {
  const key = normalizeText(text);
  return list.some((l) => normalizeText(l) === key);
}

/** Themes in the library that none of the interview's listed questions has. */
export function themeGaps(library: readonly { text: string; theme: string | null }[], list: readonly string[]): string[] {
  const keys = new Set(list.map(normalizeText));
  const all = new Map<string, string>();
  const covered = new Set<string>();
  for (const q of library) {
    if (!q.theme) continue;
    const t = q.theme.toLowerCase();
    if (!all.has(t)) all.set(t, q.theme);
    if (keys.has(normalizeText(q.text))) covered.add(t);
  }
  return [...all.entries()].filter(([k]) => !covered.has(k)).map(([, v]) => v);
}
