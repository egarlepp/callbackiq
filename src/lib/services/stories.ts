import { eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import {
  answerLibrary,
  companies,
  facts,
  questions,
  roleQuestionTargets,
  roles,
  type FactType,
  type LibraryStatus,
  type Methodology,
} from "../db/schema";

/*
 * Story coverage map: a job description's competencies against the stories in
 * your best-answer library. A "story" is one piece of your experience: best
 * answers that cite the same achievement or metric facts are the same story
 * told to different questions. It is worked out in code from data you already
 * have, so it costs nothing and sends nothing anywhere.
 */

/** Only specific experience links answers into one story; a job title or a skill is shared by many stories. */
const LINKING_FACT_TYPES: ReadonlySet<FactType> = new Set(["achievement", "metric"]);

export interface StoryAnswer {
  entryId: string;
  questionId: string;
  question: string;
  methodology: Methodology;
  status: LibraryStatus;
  stale: boolean;
  /** Role competencies this answer's question tests, by the role's own names. */
  competencies: string[];
}

export interface Story {
  id: string;
  /** The fact the story is about, or the first question when it cites none. */
  label: string;
  answers: StoryAnswer[];
  competencies: string[];
  /** At least one answer is verified and up to date. */
  ready: boolean;
}

export interface CompetencyRow {
  name: string;
  weight: number | null;
  storyIds: string[];
  /** Up to three questions for this role that test it, to write a best answer for when there is no story. */
  suggestedQuestions: { id: string; text: string }[];
}

export interface StoryMap {
  role: { id: string; title: string; company: string | null };
  competencies: CompetencyRow[];
  /** Stories that touch at least one of the role's competencies, most competencies first. */
  stories: Story[];
  /** Stories in the library that test none of this role's competencies. */
  unmatched: number;
  /** Competencies with no story at all, weightiest first. */
  gaps: string[];
  /** A story that is the only one for two or more competencies: one repeat away from a thin loop. */
  singlePoints: { storyId: string; competencies: string[] }[];
}

const norm = (s: string) => s.trim().toLowerCase();

/** Groups library entries into stories: entries sharing any linking fact are one story (union-find). */
export function groupStories<T extends { entryId: string; factIds: readonly string[] }>(entries: readonly T[]): T[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    let cur = x;
    while (cur !== root) {
      const next = parent.get(cur) ?? root;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const e of entries) parent.set(e.entryId, e.entryId);
  const byFact = new Map<string, string>();
  for (const e of entries) {
    for (const f of e.factIds) {
      const first = byFact.get(f);
      if (first) union(first, e.entryId);
      else byFact.set(f, e.entryId);
    }
  }
  const groups = new Map<string, T[]>();
  for (const e of entries) {
    const root = find(e.entryId);
    groups.set(root, [...(groups.get(root) ?? []), e]);
  }
  return [...groups.values()];
}

/** Role-scoped story map, or null if the role does not exist. */
export function storyMap(db: AppDatabase, roleId: string): StoryMap | null {
  const role = db
    .select({ id: roles.id, title: roles.title, company: companies.name, competencies: roles.competencies, analysis: roles.jdAnalysis })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(roles.id, roleId))
    .get();
  if (!role) return null;
  const roleNames = new Map(role.competencies.map((c) => [norm(c), c]));
  const weights = new Map((role.analysis?.competencies ?? []).map((c) => [norm(c.name), c.weight]));

  const targets = db
    .select({ questionId: roleQuestionTargets.questionId, competencies: roleQuestionTargets.competencies, relevance: roleQuestionTargets.relevance, text: questions.text })
    .from(roleQuestionTargets)
    .innerJoin(questions, eq(roleQuestionTargets.questionId, questions.id))
    .where(eq(roleQuestionTargets.roleId, roleId))
    .all();
  const targetComps = new Map(targets.map((t) => [t.questionId, t.competencies]));

  const rows = db
    .select({ entry: answerLibrary, question: questions.text, questionComps: questions.competencies })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .all();
  const citedIds = [...new Set(rows.flatMap((r) => r.entry.answer.flatMap((s) => s.factIds)))];
  const factRows = citedIds.length
    ? db.select({ id: facts.id, type: facts.type, text: facts.text }).from(facts).where(inArray(facts.id, citedIds)).all()
    : [];
  const factById = new Map(factRows.map((f) => [f.id, f]));

  const entries = rows.map((r) => {
    const linking = [...new Set(r.entry.answer.flatMap((s) => s.factIds))].filter((id) => {
      const f = factById.get(id);
      return f !== undefined && LINKING_FACT_TYPES.has(f.type);
    });
    const comps = new Set<string>();
    for (const c of [...(targetComps.get(r.entry.questionId) ?? []), ...r.questionComps]) {
      const name = roleNames.get(norm(c));
      if (name) comps.add(name);
    }
    return {
      entryId: r.entry.id,
      factIds: linking,
      answer: {
        entryId: r.entry.id,
        questionId: r.entry.questionId,
        question: r.question,
        methodology: r.entry.methodology,
        status: r.entry.status,
        stale: r.entry.stale,
        competencies: [...comps],
      } satisfies StoryAnswer,
    };
  });

  const all: Story[] = groupStories(entries).map((group) => {
    const counts = new Map<string, number>();
    for (const e of group) for (const f of e.factIds) counts.set(f, (counts.get(f) ?? 0) + 1);
    const anchor = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const anchorText = anchor ? factById.get(anchor)?.text : undefined;
    const answers = group.map((e) => e.answer).sort((a, b) => a.question.localeCompare(b.question));
    const label = (anchorText ?? answers[0]?.question ?? "Story").trim();
    const competencies = role.competencies.filter((c) => answers.some((a) => a.competencies.includes(c)));
    return {
      id: group.map((e) => e.entryId).sort()[0] ?? label,
      label: label.length > 90 ? `${label.slice(0, 89).trimEnd()}…` : label,
      answers,
      competencies,
      ready: answers.some((a) => a.status === "verified" && !a.stale),
    };
  });
  const stories = all.filter((s) => s.competencies.length > 0).sort((a, b) => b.competencies.length - a.competencies.length || a.label.localeCompare(b.label));

  const competencies: CompetencyRow[] = role.competencies.map((name) => ({
    name,
    weight: weights.get(norm(name)) ?? null,
    storyIds: stories.filter((s) => s.competencies.includes(name)).map((s) => s.id),
    suggestedQuestions: targets
      .filter((t) => t.competencies.some((c) => norm(c) === norm(name)))
      .sort((a, b) => b.relevance - a.relevance)
      .slice(0, 3)
      .map((t) => ({ id: t.questionId, text: t.text })),
  }));
  const gaps = competencies
    .filter((c) => c.storyIds.length === 0)
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
    .map((c) => c.name);
  const soleOwner = new Map<string, string[]>();
  for (const c of competencies) {
    const only = c.storyIds.length === 1 ? c.storyIds[0] : undefined;
    if (only) soleOwner.set(only, [...(soleOwner.get(only) ?? []), c.name]);
  }
  return {
    role: { id: role.id, title: role.title, company: role.company },
    competencies,
    stories,
    unmatched: all.length - stories.length,
    gaps,
    singlePoints: [...soleOwner.entries()].filter(([, cs]) => cs.length >= 2).map(([storyId, cs]) => ({ storyId, competencies: cs })),
  };
}
