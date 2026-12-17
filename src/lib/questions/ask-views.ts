import {
  exactKindForName,
  kindForName,
  ROUND_KINDS,
  roundKind,
} from "../jobs/round-catalog";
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
  return (ASK_VIEWS as readonly string[]).includes(value ?? "")
    ? (value as AskView)
    : null;
}

/** The stage strip's entry for questions with no stage tag. */
export const ANY_STAGE = "__any";

const defaultKindOf = (stage: string) => kindForName(stage)?.key ?? null;

/** Where a stage sits in the hiring process: the catalog position of its kind of round. */
function stageRank(
  stage: string,
  kindOf: (stage: string) => string | null,
): number {
  const kind = kindOf(stage);
  const at = kind ? ROUND_KINDS.findIndex((k) => k.key === kind) : -1;
  return at >= 0 ? at : Number.MAX_SAFE_INTEGER;
}

/** Stages in the order of the hiring process (the round catalog), then any others A to Z. */
export function orderStages(
  stages: readonly string[],
  kindOf: (stage: string) => string | null = defaultKindOf,
): string[] {
  const seen = new Map<string, string>();
  for (const s of stages) {
    const t = s.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()].sort(
    (a, b) => stageRank(a, kindOf) - stageRank(b, kindOf) || a.localeCompare(b),
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface StageRound {
  roundId: string;
  name: string;
  date: string;
  /** The kind of round of the hiring step it was booked from. */
  kind: string | null;
}

export interface StageMap {
  /** The stages, in process order: the stage tags in use, plus a stage for each interview coming up that fits none. */
  stages: string[];
  /** The stage a question's tag belongs to: a tag naming one interview, such as "Sami Hamdan - Hiring manager interview", belongs to that interview's stage. */
  stageOfTag: (tag: string) => string;
  /** The stage of each interview, by round id. */
  roundStage: ReadonlyMap<string, string>;
}

/**
 * Fits the interviews of every job into the stages. An interview goes under
 * the first stage of its kind of round (from its hiring step, else its name);
 * with no such stage, under a stage named after the kind. A stage tag that is
 * an interview's name (a cheat sheet import tags its questions that way) is
 * folded into that interview's stage, unless it is itself a catalog name.
 */
export function buildStageMap(
  tags: readonly string[],
  rounds: readonly StageRound[],
  today: string,
  kindOf: (stage: string) => string | null = defaultKindOf,
): StageMap {
  const roundsByName = new Map<string, StageRound>();
  for (const r of rounds)
    if (!roundsByName.has(r.name.trim().toLowerCase()))
      roundsByName.set(r.name.trim().toLowerCase(), r);
  const base = orderStages(
    tags.filter(
      (t) =>
        !roundsByName.has(t.trim().toLowerCase()) ||
        exactKindForName(t) !== null,
    ),
    kindOf,
  );
  const baseKeys = new Map(base.map((b) => [b.toLowerCase(), b]));
  const roundStage = new Map<string, string>();
  for (const r of rounds) {
    const kind = r.kind ?? kindForName(r.name)?.key ?? null;
    const stage = kind
      ? (base.find((b) => kindOf(b) === kind) ??
        roundKind(kind)?.label ??
        r.name)
      : (base.find((b) => tagMatches(b, r.name)) ?? r.name.trim());
    roundStage.set(r.roundId, stage);
  }
  const stageOfTag = (tag: string) => {
    const key = tag.trim().toLowerCase();
    const b = baseKeys.get(key);
    if (b) return b;
    const r = roundsByName.get(key);
    return r ? (roundStage.get(r.roundId) ?? tag.trim()) : tag.trim();
  };
  const tagged = new Set(tags.map((t) => t.trim().toLowerCase()));
  const extra = rounds
    .filter((r) => r.date >= today || tagged.has(r.name.trim().toLowerCase()))
    .map((r) => roundStage.get(r.roundId) ?? r.name);
  const derivedKindOf = (s: string) => kindOf(s) ?? kindForName(s)?.key ?? null;
  return {
    stages: orderStages(
      [...base, ...tags.map(stageOfTag), ...extra],
      derivedKindOf,
    ),
    stageOfTag,
    roundStage,
  };
}

/** The questions tagged with a stage, a tag folded into it included; ANY_STAGE: the ones with no stage tag. */
export function questionsForStage<T extends { stages: readonly string[] }>(
  questions: readonly T[],
  stage: string,
  stageOfTag: (tag: string) => string = (t) => t,
): T[] {
  return stage === ANY_STAGE
    ? questions.filter((q) => !q.stages.length)
    : questions.filter((q) => q.stages.some((s) => same(stageOfTag(s), stage)));
}

/** Questions written for one interview: tagged with its name. */
export function questionsForRound<T extends { stages: readonly string[] }>(
  questions: readonly T[],
  roundName: string,
): T[] {
  return questions.filter((q) => q.stages.some((s) => same(s, roundName)));
}

/** A stage card's color, from the company color palette: one per position, slate for "Any stage". */
export const STAGE_COLORS = [
  "#6CC3D5",
  "#8DB2F7",
  "#BAA6F2",
  "#F3A5C9",
  "#F6A397",
  "#F7BA85",
  "#EDD27E",
  "#A6D795",
  "#7FD7BA",
] as const;
export const ANY_STAGE_COLOR = "#B5C2D0";
export function stageColor(index: number): string {
  return (
    STAGE_COLORS[
      ((index % STAGE_COLORS.length) + STAGE_COLORS.length) %
        STAGE_COLORS.length
    ] ?? STAGE_COLORS[0]
  );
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
    const audience =
      (q.audiences.find(fits) ?? q.audiences[0])?.trim() || ANYONE;
    const key = audience.toLowerCase();
    const g = groups.get(key) ?? { audience, questions: [] };
    g.questions.push(q);
    groups.set(key, g);
  }
  const list = [...groups.values()];
  const rank = (g: { audience: string }) =>
    g.audience === ANYONE ? 2 : fits(g.audience) ? 0 : 1;
  return list
    .map((g, i) => ({ g, i }))
    .sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i)
    .map(({ g }) => g);
}

/** Whether a question's wording is on an interview's list. */
export function onList(text: string, list: readonly string[]): boolean {
  const key = normalizeText(text);
  return list.some((l) => normalizeText(l) === key);
}

/** Themes in the library that none of the interview's listed questions has. */
export function themeGaps(
  library: readonly { text: string; theme: string | null }[],
  list: readonly string[],
): string[] {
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
