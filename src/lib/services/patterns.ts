import { eq } from "drizzle-orm";
import type { DbExecutor } from "../db/client";
import { companies, hiringSteps, interviewers, interviewRounds, questions, questionSources, roles, sourceDocuments, type QuestionCategory } from "../db/schema";
import { kindForName, roundKind } from "../jobs/round-catalog";
import { categoriesByQuestion, listCategories } from "./work-categories";

/*
 * Patterns across interviews: which questions, question types and categories
 * each kind of interviewer and each kind of round asks, across every company
 * and job. Worked out from the askings already in the vault; nothing is sent
 * to Claude. With few interviews a "pattern" is mostly one person's habit, so
 * every group carries how much evidence it rests on, and shares are only
 * called out once there is enough of it.
 */

export const PATTERN_VIEWS = ["interviewer", "round"] as const;
export type PatternView = (typeof PATTERN_VIEWS)[number];

export function parsePatternView(v: unknown): PatternView {
  return v === "round" ? "round" : "interviewer";
}

/**
 * How much a group's numbers can be trusted:
 * - "single": one interview, so it shows what one call asked, not a pattern;
 * - "one_company": several interviews, all at one company, so it may be that company's habit;
 * - "emerging": two companies, or under PATTERN_MIN_INTERVIEWS interviews;
 * - "pattern": at least PATTERN_MIN_INTERVIEWS interviews across at least two companies.
 */
export const PATTERN_STRENGTHS = ["single", "one_company", "emerging", "pattern"] as const;
export type PatternStrength = (typeof PATTERN_STRENGTHS)[number];

export const PATTERN_STRENGTH_LABELS: Record<PatternStrength, string> = {
  single: "One interview",
  one_company: "One company",
  emerging: "Early signal",
  pattern: "Pattern",
};

export const PATTERN_STRENGTH_HINTS: Record<PatternStrength, string> = {
  single: "Everything here comes from one interview: it shows what that call asked, not a pattern.",
  one_company: "Every interview here was at one company, so this may be that company's habit rather than the role's.",
  emerging: "A few interviews at more than one company: worth watching, too early to rely on.",
  pattern: "Seen across several interviews at more than one company.",
};

/** Interviews needed (with two companies) before a group counts as a pattern. */
export const PATTERN_MIN_INTERVIEWS = 4;
/** A question type or category is called out as leading only with at least this many askings... */
export const LEAD_MIN_COUNT = 3;
/** ...and at least this share of the group's askings. */
export const LEAD_MIN_SHARE = 0.4;
/** Questions listed per group, most asked first. */
export const TOP_QUESTIONS = 5;

export const UNSET_INTERVIEWER = "__unset";
export const UNSET_ROUND = "__unset";

export interface PatternCount {
  key: string;
  label: string;
  count: number;
  /** Share of the group's askings, 0 to 1. */
  share: number;
  /** Category color, when this is a work category. */
  hex?: string;
}

export interface PatternQuestion {
  id: string;
  text: string;
  category: QuestionCategory;
  /** Times asked within this group. */
  times: number;
  /** Companies that asked it within this group. */
  companies: number;
}

export interface PatternGroup {
  /** The interviewer role in lower case, a round catalog key, or UNSET_*. */
  key: string;
  label: string;
  unset: boolean;
  askings: number;
  questions: number;
  interviews: number;
  companies: number;
  people: number;
  strength: PatternStrength;
  types: PatternCount[];
  categories: PatternCount[];
  /** Askings with no work category, counted in the share's denominator. */
  uncategorized: number;
  top: PatternQuestion[];
  /** The leading type and category, when the evidence is strong enough to call one. Null otherwise. */
  leadType: PatternCount | null;
  leadCategory: PatternCount | null;
}

export interface RepeatQuestion {
  id: string;
  text: string;
  category: QuestionCategory;
  companies: string[];
  times: number;
  /** The interviewer roles and round kinds it came from (set ones only). */
  roles: string[];
  rounds: string[];
}

export interface InterviewPatterns {
  view: PatternView;
  groups: PatternGroup[];
  /** Questions asked at two or more companies: the strongest signal there is. */
  repeats: RepeatQuestion[];
  totals: { askings: number; questions: number; interviews: number; companies: number };
  /** Askings with no interviewer role, and with no round kind (each count left out of no view). */
  unsetInterviewer: number;
  unsetRound: number;
  /** How many groups (set ones) reach each strength. */
  strengths: Record<PatternStrength, number>;
}

/** The strength a group's evidence reaches. */
export function patternStrength(interviews: number, companies: number): PatternStrength {
  if (interviews <= 1) return "single";
  if (companies <= 1) return "one_company";
  if (interviews < PATTERN_MIN_INTERVIEWS) return "emerging";
  return "pattern";
}

/** The leading item of a mix, or null when nothing clears the count and share bar or the group is a single interview. */
export function leadOf(counts: readonly PatternCount[], strength: PatternStrength): PatternCount | null {
  if (strength === "single") return null;
  const top = counts[0];
  if (!top || top.count < LEAD_MIN_COUNT || top.share < LEAD_MIN_SHARE) return null;
  // A tie for first is not a lead.
  if (counts[1] && counts[1].count === top.count) return null;
  return top;
}

export const roleKey = (role: string | null) => role?.trim().replace(/\s+/g, " ").toLowerCase() || null;

export interface Asking {
  questionId: string;
  question: { text: string; category: QuestionCategory };
  roundId: string | null;
  companyId: string | null;
  interviewerId: string | null;
  role: { key: string; label: string } | null;
  round: { key: string; label: string } | null;
}

/** Reads each interview's kind of round: its hiring step's catalog kind, else what its name says, else the step's own name. */
export function roundKinds(db: DbExecutor): (roundId: string | null) => { key: string; label: string } | null {
  const rounds = new Map(
    db.select({ id: interviewRounds.id, name: interviewRounds.name }).from(interviewRounds).all().map((r) => [r.id, r]),
  );
  const steps = new Map(
    db
      .select({ roundId: hiringSteps.interviewRoundId, kind: hiringSteps.kind, name: hiringSteps.name })
      .from(hiringSteps)
      .all()
      .filter((s): s is typeof s & { roundId: string } => Boolean(s.roundId))
      .map((s) => [s.roundId, s]),
  );

  return (roundId) => {
    if (!roundId) return null;
    const step = steps.get(roundId);
    const fromStep = roundKind(step?.kind);
    if (fromStep) return { key: fromStep.key, label: fromStep.label };
    const named = kindForName(step?.name) ?? kindForName(rounds.get(roundId)?.name);
    if (named) return { key: named.key, label: named.label };
    // A kind the user named themselves on the Rounds builder.
    const own = step?.name?.trim();
    return own ? { key: `own:${own.toLowerCase()}`, label: own } : null;
  };
}

/** Every real asking: canonical question, its interview, company, interviewer role and round kind. */
export function loadAskings(db: DbExecutor): Asking[] {
  const allQs = db
    .select({ id: questions.id, text: questions.text, category: questions.category, canonicalId: questions.canonicalId, synthetic: questions.isSynthetic, mock: questions.mockFollowUp })
    .from(questions)
    .all();
  const canonicalOf = new Map(allQs.map((q) => [q.id, q.canonicalId ?? q.id]));
  const real = new Map(allQs.filter((q) => !q.canonicalId && !q.synthetic && !q.mock).map((q) => [q.id, { text: q.text, category: q.category }]));

  const rounds = new Map(
    db.select({ id: interviewRounds.id, roleId: interviewRounds.roleId }).from(interviewRounds).all().map((r) => [r.id, r]),
  );
  const roleCompany = new Map(db.select({ id: roles.id, companyId: roles.companyId }).from(roles).all().map((r) => [r.id, r.companyId]));

  const roundKindOf = roundKinds(db);

  const rows = db
    .select({
      questionId: questionSources.questionId,
      ownRoundId: questionSources.roundId,
      docRoundId: sourceDocuments.roundId,
      roleId: questionSources.roleId,
      ownCompanyId: questionSources.companyId,
      docCompanyId: sourceDocuments.companyId,
      interviewerId: questionSources.interviewerId,
      interviewRole: interviewers.interviewRole,
      interviewerCompanyId: interviewers.companyId,
    })
    .from(questionSources)
    .leftJoin(sourceDocuments, eq(questionSources.sourceDocId, sourceDocuments.id))
    .leftJoin(interviewers, eq(questionSources.interviewerId, interviewers.id))
    .all();

  // One label per role, the first spelling seen, so "Recruiter" and " recruiter " read as one.
  const roleLabels = new Map<string, string>();
  const askings: Asking[] = [];
  for (const r of rows) {
    const questionId = canonicalOf.get(r.questionId) ?? r.questionId;
    const question = real.get(questionId);
    if (!question) continue;
    const roundId = r.ownRoundId ?? r.docRoundId ?? null;
    const roundRole = roundId ? rounds.get(roundId)?.roleId : undefined;
    const roleId = r.roleId ?? roundRole ?? null;
    const companyId = (roleId ? roleCompany.get(roleId) : null) ?? r.ownCompanyId ?? r.docCompanyId ?? r.interviewerCompanyId ?? null;
    const key = roleKey(r.interviewRole);
    const label = key ? (roleLabels.get(key) ?? (r.interviewRole ?? "").trim().replace(/\s+/g, " ")) : null;
    if (key && label) roleLabels.set(key, label);
    askings.push({
      questionId,
      question,
      roundId,
      companyId,
      interviewerId: r.interviewerId,
      role: key && label ? { key, label } : null,
      round: roundKindOf(roundId),
    });
  }
  return askings;
}

function mix(counts: Map<string, number>, total: number, label: (key: string) => string, hex?: (key: string) => string | undefined): PatternCount[] {
  return [...counts]
    .map(([key, count]) => ({ key, label: label(key), count, share: total ? count / total : 0, ...(hex?.(key) ? { hex: hex(key) } : {}) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

const CATEGORY_TYPE_LABELS: Record<QuestionCategory, string> = {
  behavioral: "Behavioral",
  technical: "Technical",
  situational: "Situational",
  motivation: "Motivation",
  curveball: "Curveball",
  closing: "Closing",
};

/** The patterns for one view: by interviewer role or by round kind. */
export function interviewPatterns(db: DbExecutor, view: PatternView = "interviewer"): InterviewPatterns {
  const askings = loadAskings(db);
  const cats = new Map(listCategories(db, { includeArchived: true }).map((c) => [c.id, c]));
  const catsOf = categoriesByQuestion(db);

  const groupOf = (a: Asking) => (view === "interviewer" ? a.role : a.round);
  const buckets = new Map<string, { label: string; unset: boolean; items: Asking[] }>();
  for (const a of askings) {
    const g = groupOf(a);
    const key = g?.key ?? (view === "interviewer" ? UNSET_INTERVIEWER : UNSET_ROUND);
    const b = buckets.get(key) ?? { label: g?.label ?? (view === "interviewer" ? "Interviewer role not set" : "Round kind not set"), unset: !g, items: [] };
    b.items.push(a);
    buckets.set(key, b);
  }

  const distinct = (xs: (string | null)[]) => new Set(xs.filter((x): x is string => Boolean(x))).size;

  const groups: PatternGroup[] = [...buckets].map(([key, b]) => {
    const interviews = distinct(b.items.map((a) => a.roundId));
    const companies = distinct(b.items.map((a) => a.companyId));
    const strength = patternStrength(interviews, companies);
    const typeCounts = new Map<string, number>();
    const catCounts = new Map<string, number>();
    let uncategorized = 0;
    const perQuestion = new Map<string, { text: string; category: QuestionCategory; times: number; companies: Set<string> }>();
    for (const a of b.items) {
      const q = a.question;
      typeCounts.set(q.category, (typeCounts.get(q.category) ?? 0) + 1);
      const ids = (catsOf.get(a.questionId) ?? []).filter((id) => cats.has(id));
      if (ids.length === 0) uncategorized++;
      for (const id of ids) catCounts.set(id, (catCounts.get(id) ?? 0) + 1);
      const pq = perQuestion.get(a.questionId) ?? { text: q.text, category: q.category, times: 0, companies: new Set<string>() };
      pq.times++;
      if (a.companyId) pq.companies.add(a.companyId);
      perQuestion.set(a.questionId, pq);
    }
    const types = mix(typeCounts, b.items.length, (k) => CATEGORY_TYPE_LABELS[k as QuestionCategory] ?? k);
    const categories = mix(catCounts, b.items.length, (k) => cats.get(k)?.name ?? k, (k) => cats.get(k)?.hex);
    const top = [...perQuestion]
      .map(([id, p]) => ({ id, text: p.text, category: p.category, times: p.times, companies: p.companies.size }))
      .sort((x, y) => y.companies - x.companies || y.times - x.times || x.text.localeCompare(y.text))
      .slice(0, TOP_QUESTIONS);
    return {
      key,
      label: b.label,
      unset: b.unset,
      askings: b.items.length,
      questions: perQuestion.size,
      interviews,
      companies,
      people: distinct(b.items.map((a) => a.interviewerId)),
      strength,
      types,
      categories,
      uncategorized,
      top,
      leadType: leadOf(types, strength),
      leadCategory: leadOf(categories, strength),
    };
  });
  const rank = (s: PatternStrength) => PATTERN_STRENGTHS.indexOf(s);
  groups.sort((a, b) => Number(a.unset) - Number(b.unset) || rank(b.strength) - rank(a.strength) || b.askings - a.askings || a.label.localeCompare(b.label));

  const byQuestion = new Map<string, Asking[]>();
  for (const a of askings) byQuestion.set(a.questionId, [...(byQuestion.get(a.questionId) ?? []), a]);
  const companyNames = companyNameMap(db);
  const sortedLabels = (xs: ({ label: string } | null)[]) => [...new Set(xs.filter((x): x is { label: string } => Boolean(x)).map((x) => x.label))].sort();
  const repeats: RepeatQuestion[] = [...byQuestion]
    .flatMap(([id, list]) => {
      const first = list[0];
      if (!first) return [];
      const ids = [...new Set(list.map((a) => a.companyId).filter((c): c is string => Boolean(c)))];
      return [{
        id,
        text: first.question.text,
        category: first.question.category,
        companies: ids.map((c) => companyNames.get(c) ?? "Unknown company").sort(),
        times: list.length,
        roles: sortedLabels(list.map((a) => a.role)),
        rounds: sortedLabels(list.map((a) => a.round)),
      }];
    })
    .filter((r) => r.companies.length >= 2)
    .sort((a, b) => b.companies.length - a.companies.length || b.times - a.times || a.text.localeCompare(b.text));

  const strengths = Object.fromEntries(PATTERN_STRENGTHS.map((s) => [s, 0])) as Record<PatternStrength, number>;
  for (const g of groups) if (!g.unset) strengths[g.strength]++;

  return {
    view,
    groups,
    repeats,
    totals: {
      askings: askings.length,
      questions: byQuestion.size,
      interviews: distinct(askings.map((a) => a.roundId)),
      companies: distinct(askings.map((a) => a.companyId)),
    },
    unsetInterviewer: askings.filter((a) => !a.role).length,
    unsetRound: askings.filter((a) => !a.round).length,
    strengths,
  };
}

function companyNameMap(db: DbExecutor): Map<string, string> {
  return new Map(db.select({ id: companies.id, name: companies.name }).from(companies).all().map((c) => [c.id, c.name]));
}
