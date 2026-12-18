/*
 * How Job Fit's question list reads its URL: search, filters, the quick
 * lists, grouping by competency and the page. Kept free of React and the
 * database so it can be unit tested. The Matrix view shows the same page.
 */

import { DEFAULT_PAGE_SIZE, paginate, parsePage, parsePageSize, type Paged, type PageSize } from "@/lib/questions/bank-view";

export const FIT_LISTS = [
  { id: "all", label: "All", title: "Every question that tests this job's competencies" },
  { id: "never", label: "Never practiced", title: "Questions you have not practiced yet" },
  { id: "nobest", label: "No best answer", title: "Questions with no verified, up-to-date best answer" },
  { id: "predicted", label: "Predicted", title: "Questions Claude predicted from the job description" },
] as const;
export type FitList = (typeof FIT_LISTS)[number]["id"];

export const RELEVANCE_LABELS: Record<number, string> = { 3: "High", 2: "Medium", 1: "Low" };
export const PRACTICED_FILTERS = { yes: "Practiced", no: "Not practiced" } as const;
export const BEST_FILTERS = { verified: "Verified", draft: "Draft only", none: "None yet" } as const;
export type PracticedFilter = keyof typeof PRACTICED_FILTERS;
export type BestFilter = keyof typeof BEST_FILTERS;

export interface FitQuestionState {
  /** Words the question must contain. */
  search: string;
  comp: string | null;
  relevance: 1 | 2 | 3 | null;
  practiced: PracticedFilter | null;
  best: BestFilter | null;
  list: FitList;
  grouped: boolean;
  /** Open every best answer on the page. */
  answers: boolean;
  page: number;
  size: PageSize;
}

/** The URL parameters behind FitQuestionState, in the order links write them. */
export const FIT_QUESTION_KEYS = ["comp", "fq", "rel", "pr", "ba", "list", "group", "ans", "page", "size"] as const;
export type FitQuestionKey = (typeof FIT_QUESTION_KEYS)[number];

type Raw = Partial<Record<FitQuestionKey | "mx", string | undefined>>;

/** Reads the list's state from the URL. The old Matrix filter (mx) still works as a quick list. */
export function parseFitQuestionState(sp: Raw): FitQuestionState {
  const rel = Number(sp.rel);
  const legacy: FitList | undefined = sp.mx === "unpracticed" ? "never" : sp.mx === "nobest" ? "nobest" : undefined;
  return {
    search: (sp.fq ?? "").trim().slice(0, 200),
    comp: sp.comp?.trim() || null,
    relevance: rel === 1 || rel === 2 || rel === 3 ? rel : null,
    practiced: sp.pr && sp.pr in PRACTICED_FILTERS ? (sp.pr as PracticedFilter) : null,
    best: sp.ba && sp.ba in BEST_FILTERS ? (sp.ba as BestFilter) : null,
    list: FIT_LISTS.some((l) => l.id === sp.list) ? (sp.list as FitList) : (legacy ?? "all"),
    grouped: sp.group === "1",
    answers: sp.ans === "1",
    page: parsePage(sp.page),
    size: parsePageSize(sp.size),
  };
}

/** The URL parameters for a state; defaults are left out so links stay short. */
export function fitQuestionParams(s: FitQuestionState): Partial<Record<FitQuestionKey, string>> {
  const out: Partial<Record<FitQuestionKey, string>> = {};
  if (s.comp) out.comp = s.comp;
  if (s.search) out.fq = s.search;
  if (s.relevance) out.rel = String(s.relevance);
  if (s.practiced) out.pr = s.practiced;
  if (s.best) out.ba = s.best;
  if (s.list !== "all") out.list = s.list;
  if (s.grouped) out.group = "1";
  if (s.answers) out.ans = "1";
  if (s.page > 1) out.page = String(s.page);
  if (s.size !== DEFAULT_PAGE_SIZE) out.size = String(s.size);
  return out;
}

export interface FitQuestionLike {
  id: string;
  text: string;
  relevance: number;
  competencies: string[];
  predicted: boolean;
  seenCount: number;
  library: Partial<Record<string, { status: string; stale: boolean } | undefined>>;
}

const norm = (s: string) => s.trim().toLowerCase();

export function hasVerifiedBest(q: FitQuestionLike): boolean {
  return Object.values(q.library).some((e) => e?.status === "verified" && !e.stale);
}

function bestState(q: FitQuestionLike): BestFilter {
  if (hasVerifiedBest(q)) return "verified";
  return Object.values(q.library).some(Boolean) ? "draft" : "none";
}

function inList(q: FitQuestionLike, list: FitList): boolean {
  if (list === "never") return q.seenCount === 0;
  if (list === "nobest") return !hasVerifiedBest(q);
  if (list === "predicted") return q.predicted;
  return true;
}

/** How many questions each quick list holds, before the other filters. */
export function fitListCounts(questions: readonly FitQuestionLike[]): Record<FitList, number> {
  return Object.fromEntries(FIT_LISTS.map((l) => [l.id, questions.filter((q) => inList(q, l.id)).length])) as Record<FitList, number>;
}

/** The questions that pass the search, filters and quick list, in their original order. */
export function filterFitQuestions<T extends FitQuestionLike>(questions: readonly T[], s: FitQuestionState): T[] {
  const words = norm(s.search).split(/\s+/).filter(Boolean);
  return questions.filter(
    (q) =>
      inList(q, s.list) &&
      (!s.comp || q.competencies.some((c) => norm(c) === norm(s.comp ?? ""))) &&
      (!s.relevance || q.relevance === s.relevance) &&
      (!s.practiced || (s.practiced === "yes" ? q.seenCount > 0 : q.seenCount === 0)) &&
      (!s.best || bestState(q) === s.best) &&
      (!words.length || words.every((w) => q.text.toLowerCase().includes(w))),
  );
}

export interface FitQuestionGroup<T> {
  /** The competency's name, or null for questions tagged with none of this job's competencies. */
  competency: string | null;
  items: T[];
}

/**
 * Orders the list by competency, in the job's competency order, so a page of
 * a grouped list can be cut into runs. A question that tests several sits
 * under the first of them this job lists.
 */
export function sortByCompetency<T extends FitQuestionLike>(questions: readonly T[], order: readonly string[]): T[] {
  const rank = new Map(order.map((n, i) => [norm(n), i]));
  const first = (q: T) => Math.min(...q.competencies.map((c) => rank.get(norm(c)) ?? order.length), order.length);
  return questions
    .map((q, i) => ({ q, i, r: first(q) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.q);
}

/** Cuts one page of a competency-sorted list into runs, one per competency. */
export function groupByCompetency<T extends FitQuestionLike>(items: readonly T[], order: readonly string[]): FitQuestionGroup<T>[] {
  const byNorm = new Map(order.map((n) => [norm(n), n]));
  const groups: FitQuestionGroup<T>[] = [];
  for (const q of items) {
    const name = order.find((n) => q.competencies.some((c) => norm(c) === norm(n))) ?? null;
    const label = name ? (byNorm.get(norm(name)) ?? name) : null;
    const last = groups.at(-1);
    if (last && last.competency === label) last.items.push(q);
    else groups.push({ competency: label, items: [q] });
  }
  return groups;
}

/** Everything the questions card and the Matrix need: the filtered list's page, ready to draw. */
export function fitQuestionPage<T extends FitQuestionLike>(
  questions: readonly T[],
  s: FitQuestionState,
  order: readonly string[],
): Paged<T> & { matching: T[] } {
  const filtered = filterFitQuestions(questions, s);
  const ordered = s.grouped ? sortByCompetency(filtered, order) : filtered;
  return { ...paginate(ordered, s.page, s.size), matching: ordered };
}
