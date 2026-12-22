import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { callsThatFit, type SuggestionCall, suggestLessons } from "../ai/lesson-suggestions";
import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import {
  type AiLessonSuggestion,
  attempts,
  companies,
  COUNT_METRICS,
  type CountMetric,
  debriefLessonPoints,
  interviewRounds,
  lessons,
  type LessonSuggestionDecision,
  lessonSuggestions,
  practiceSessions,
  roles,
  scoreReviews,
  sourceDocuments,
} from "../db/schema";
import { callAnswers } from "../ingest/call-answers";
import { debriefPoints, pointKey } from "../jobs/job-lessons";
import { countCall, type CountedCall, COUNTED, countRule, fillerRate, fillerWords, measure, mostlyLine, showsPattern } from "../lessons/counted";
import type { Rubric } from "../rubrics";
import { countingDoc } from "./lesson-score";
import { checkColumns, type Lesson, lessonSchema, listLessons, matchLesson, MAX_LESSONS } from "./lessons";
import { getWordLists } from "./settings";

/*
 * Possible lessons: what the user's own calls suggest they should add to their
 * lessons learned. Three sources need no AI and are worked out on each visit:
 * counts over the labeled transcripts, the scores their interview answers
 * already have, and the do-better points of their debriefs. The fourth is what
 * the model found when the user pressed Look deeper with AI, which is stored.
 *
 * A counted or scored pattern has to show in two calls before it is suggested;
 * one seen in a single call is kept apart, since one odd call is not a habit.
 */

/** Calls a pattern must show in before it is suggested. */
export const MIN_CALLS = 2;
/** A dismissed pattern comes back once it is this much worse than when it was dismissed. */
export const WORSE_BY = 1.25;
/** Scored answers a call needs before its average on a rubric part means anything. */
const MIN_SCORED_ANSWERS = 2;
/** An average below this, of 5, is a weak part. */
const WEAK_SCORE = 3;
const MAX_EXAMPLES = 3;

export type SuggestionSource = "counted" | "scores" | "debrief" | "ai";

export interface SuggestionCallRow {
  docId: string;
  label: string;
  /** The figure for this call, such as "6.8" or "9 of 21". */
  shown: string;
  /** 0 to 1, for the bar. */
  fill: number;
  over: boolean;
  /** Such as "um and uh left out". */
  note: string;
}

export interface SuggestionExample {
  docId: string;
  label: string;
  /** Null when there is no time to show. */
  at: { ms: number; exact: boolean } | null;
  quote: string;
  note: string;
}

export interface PossibleLesson {
  key: string;
  source: SuggestionSource;
  title: string;
  text: string;
  /** One or two sentences on what was seen. */
  why: string;
  /** "3 of 3 calls", or the interview a debrief point came from. */
  seen: string;
  /** Calls it showed in. */
  seenIn: number;
  calls: SuggestionCallRow[];
  /** Where the limit sits on the calls' bars, 0 to 1. */
  limitAt: number | null;
  examples: SuggestionExample[];
  /** How bad it is; higher is worse. Kept with a dismissal. */
  level: number;
  check:
    | { kind: "count"; metric: CountMetric; target: number; min: number; max: number; unit: string; rule: string }
    | { kind: "answer" | "call"; keptWhen: string; missedWhen: string }
    | null;
  /** For a debrief point. */
  point: { roleId: string; roundId: string; pointKey: string } | null;
  /** A lesson worded like this one, offered first under Same as. */
  like: { id: string; title: string } | null;
}

export interface KnownPattern {
  item: PossibleLesson;
  lesson: { id: string; title: string };
  /** Matched by the lesson's words only, not decided by the user. */
  guess: boolean;
}

export interface PossibleLessons {
  /** Labeled calls with answers of the user's. */
  calls: number;
  suggested: PossibleLesson[];
  /** Counted, scored or AI patterns seen in one call only. */
  once: PossibleLesson[];
  known: KnownPattern[];
  dismissed: PossibleLesson[];
}

interface LabeledCall extends SuggestionCall {
  label: string;
  counted: CountedCall;
}

/** Each interview's labeled transcript (the one that kept um and uh, when it has several), newest first. A transcript tied to no interview counts as its own call. */
function labeledCalls(db: AppDatabase): { calls: LabeledCall[]; docCall: Map<string, string> } {
  const rows = db
    .select({
      id: sourceDocuments.id,
      title: sourceDocuments.title,
      speakers: sourceDocuments.speakers,
      roundId: sourceDocuments.roundId,
      createdAt: sourceDocuments.createdAt,
      round: interviewRounds.name,
      date: interviewRounds.date,
      job: roles.title,
      company: companies.name,
    })
    .from(sourceDocuments)
    .leftJoin(interviewRounds, eq(sourceDocuments.roundId, interviewRounds.id))
    .leftJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(and(eq(sourceDocuments.kind, "transcript"), isNotNull(sourceDocuments.speakers)))
    .all();
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(r.roundId ?? r.id, [...(groups.get(r.roundId ?? r.id) ?? []), r]);
  const lists = getWordLists(db);
  const docCall = new Map<string, string>();
  const calls: (LabeledCall & { when: string })[] = [];
  for (const docs of groups.values()) {
    const d = countingDoc(docs);
    if (!d?.speakers) continue;
    const read = callAnswers(d.speakers);
    if (!read.answers.length) continue;
    for (const x of docs) docCall.set(x.id, d.id);
    calls.push({
      docId: d.id,
      round: d.round,
      label: d.round ? [d.round, d.company ?? d.job].filter(Boolean).join(", ") : d.title,
      exact: read.exact,
      answers: read.answers,
      counted: countCall(read, d.speakers.parts, lists),
      when: d.date ?? d.createdAt.toISOString().slice(0, 10),
    });
  }
  return { calls: calls.sort((a, b) => b.when.localeCompare(a.when)), docCall };
}

const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);
const callsOf = (n: number, total: number) => `${n} of ${total} ${total === 1 ? "call" : "calls"}`;
const examplesFrom = (rows: readonly SuggestionExample[]) => rows.slice(0, MAX_EXAMPLES);

/** Every count that shows as a pattern in at least one call, against the limit of the lesson that already counts it, if any. */
function countedPatterns(calls: readonly LabeledCall[], all: readonly Lesson[]): PossibleLesson[] {
  return COUNT_METRICS.flatMap((metric): PossibleLesson[] => {
    const own = all.find((l) => l.checkKind === "count" && l.countMetric === metric)?.countTarget;
    const def = { ...COUNTED[metric], target: own ?? COUNTED[metric].target };
    const read = calls.map((c) => ({ c, m: measure(metric, def.target, c.counted), rate: metric === "fillers" ? fillerRate(c.counted) : null }));
    // A filler count that is too short to judge is out; one that reads low stays, marked, so the calls can be compared.
    const usable = read.filter((r) => (metric === "fillers" ? r.rate !== null : r.m.applicable > 0));
    const over = usable.filter((r) => showsPattern(metric, r.m));
    if (!over.length) return [];
    const base = {
      key: `count:${metric}`,
      source: "counted" as const,
      title: def.title,
      text: def.text,
      seen: callsOf(over.length, usable.length),
      seenIn: over.length,
      check: { kind: "count" as const, metric, target: def.target, min: def.min, max: def.max, unit: def.unit, rule: countRule(metric, def.target) },
      point: null,
      like: null,
    };
    const examples = examplesFrom(over.flatMap(({ c, m }) => m.missed.slice(0, 2).map((f) => ({ docId: c.docId, label: c.label, at: f.at ?? null, quote: f.quote, note: f.note }))));
    if (metric === "fillers") {
      const all = fillerRate({ facts: over.flatMap((r) => r.c.counted.facts) }) ?? 0;
      const top = Math.max(def.target * 2, ...usable.map((r) => r.rate ?? 0));
      return [
        {
          ...base,
          why: `${oneDecimal(all)} filler words a minute; the target is ${def.target}. ${mostlyLine(fillerWords(over.map((r) => r.c.counted)))}`.trim(),
          level: all,
          limitAt: def.target / top,
          examples,
          calls: usable.map(({ c, m, rate }) => ({
            docId: c.docId,
            label: c.label,
            shown: oneDecimal(rate ?? 0),
            fill: (rate ?? 0) / top,
            over: showsPattern(metric, m),
            note: c.counted.keepsUms ? "" : "no um or uh in this transcript, so it reads low",
          })),
        },
      ];
    }
    const missed = usable.reduce((n, r) => n + r.m.applicable - r.m.kept, 0);
    const applicable = usable.reduce((n, r) => n + r.m.applicable, 0);
    const said: Record<Exclude<CountMetric, "fillers">, string> = {
      lead_in: `${missed} of ${applicable} answers took more than ${def.target} words to get going.`,
      length: `${missed} of ${applicable} answers ran past ${def.target} seconds.`,
      hedges: `${missed} of ${applicable} answers had more than ${def.target} hedges.`,
      numbers: `${missed} of ${applicable} longer answers had ${def.target > 1 ? `fewer than ${def.target} figures` : "no figure"} in them.`,
    };
    return [
      {
        ...base,
        why: said[metric],
        level: missed / applicable,
        limitAt: null,
        examples,
        calls: usable.map(({ c, m }) => ({ docId: c.docId, label: c.label, shown: m.counted, fill: (m.applicable - m.kept) / m.applicable, over: showsPattern(metric, m), note: "" })),
      },
    ];
  });
}

/** Headlines for the shipped rubrics' parts; a part not here gets a plain one from its name. */
const SCORE_TITLES: Record<string, string> = {
  relevance: "Answer the exact question first",
  structure: "Give every answer a clear shape",
  specificity: "Back each point with one real example",
  impact: "Finish each story with the result",
  role_fit: "Tie the answer back to this role",
  question_quality: "Ask questions only this team could answer",
  accuracy: "Check the technical details you plan to use",
  depth: "Go one level deeper on technical answers",
  tradeoffs: "Name the trade-off you made",
  headline: "Lead with the headline",
  engagement: "Check in once, then carry on",
  authenticity: "Say why it matters to you",
  company_specificity: "Name what draws you to this company",
  composure: "Take a breath before a surprise question",
  judgment: "Say how you would decide, not just what",
  owns_gap: "Own the gap, then say what you did about it",
  reasoning: "Think out loud, one step at a time",
  stakeholders: "Say who else you would bring in",
};
/** Judged by the counts instead. */
const COUNTED_DIMENSIONS = new Set(["delivery"]);

/** Rubric parts that score low across answers already scored from the user's calls. Their own review of a score wins over Claude's. */
function scorePatterns(db: AppDatabase, rubrics: readonly Rubric[], calls: readonly LabeledCall[], docCall: ReadonlyMap<string, string>): PossibleLesson[] {
  const rows = db
    .select({
      filters: practiceSessions.filters,
      dimensions: attempts.dimensionScores,
      rubricId: attempts.rubricId,
      rubricVersion: attempts.rubricVersion,
      methodology: attempts.methodology,
      reviewMethodology: scoreReviews.methodology,
      review: scoreReviews.scores,
    })
    .from(attempts)
    .innerJoin(practiceSessions, eq(attempts.sessionId, practiceSessions.id))
    .leftJoin(scoreReviews, eq(scoreReviews.attemptId, attempts.id))
    .where(and(eq(attempts.status, "scored"), eq(attempts.transcriptSource, "imported"), isNotNull(attempts.dimensionScores)))
    .orderBy(desc(attempts.createdAt))
    .all()
    // One row per answer: a review under another method belongs to another score.
    .filter((r) => r.reviewMethodology === null || r.reviewMethodology === (r.methodology ?? "classic"));
  const label = new Map(calls.map((c) => [c.docId, c.label]));
  const parts = new Map<string, { name: string; five: string; one: string; byCall: Map<string, number[]> }>();
  for (const r of rows) {
    const doc = r.filters["sourceDocId"];
    const call = typeof doc === "string" ? docCall.get(doc) : undefined;
    const rubric = rubrics.find((x) => x.id === r.rubricId && x.version === r.rubricVersion);
    if (!call || !rubric) continue;
    for (const d of r.dimensions ?? []) {
      const def = rubric.dimensions.find((x) => x.key === d.key);
      if (!def || COUNTED_DIMENSIONS.has(d.key)) continue;
      const p = parts.get(d.key) ?? { name: def.name, five: def.anchors["5"], one: def.anchors["1"], byCall: new Map<string, number[]>() };
      p.byCall.set(call, [...(p.byCall.get(call) ?? []), r.review?.[d.key] ?? d.score]);
      parts.set(d.key, p);
    }
  }
  const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [...parts].flatMap(([key, p]) => {
    const usable = [...p.byCall].filter(([, s]) => s.length >= MIN_SCORED_ANSWERS).map(([docId, s]) => ({ docId, average: mean(s), n: s.length }));
    const weak = usable.filter((c) => c.average < WEAK_SCORE);
    if (!weak.length) return [];
    const all = weak.flatMap((c) => p.byCall.get(c.docId) ?? []);
    const low = all.filter((s) => s < WEAK_SCORE).length;
    return [
      {
        key: `score:${key}`,
        source: "scores" as const,
        title: SCORE_TITLES[key] ?? `Work on ${p.name.toLowerCase()}`,
        text: "",
        why: `${p.name} averaged ${oneDecimal(mean(all))} of 5 and scored 1 or 2 on ${low} of ${all.length} answers.`,
        seen: callsOf(weak.length, usable.length),
        seenIn: weak.length,
        level: 5 - mean(all),
        limitAt: WEAK_SCORE / 5,
        examples: [],
        calls: usable.map((c) => ({ docId: c.docId, label: label.get(c.docId) ?? "A call", shown: `${oneDecimal(c.average)} of 5`, fill: c.average / 5, over: c.average < WEAK_SCORE, note: `${c.n} answers` })),
        check: { kind: "answer" as const, keptWhen: p.five.slice(0, 500), missedWhen: p.one.slice(0, 500) },
        point: null,
        like: null,
      },
    ];
  });
}

/** Do-better points of every debrief that are neither decided (here or on the job's Lessons tab) nor a lesson word for word. Newest interview first. */
function debriefSuggestions(db: AppDatabase, all: readonly Lesson[]): PossibleLesson[] {
  const decided = new Set(db.select().from(debriefLessonPoints).all().map((d) => `${d.roundId}\u0000${d.pointKey}`));
  const have = new Set(all.map((l) => pointKey(l.title)));
  return db
    .select({ id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, debrief: interviewRounds.debrief, job: roles.title, company: companies.name })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(isNotNull(interviewRounds.debrief))
    .orderBy(desc(interviewRounds.date))
    .all()
    .flatMap((r) =>
      debriefPoints(r.debrief?.improve).flatMap((title) => {
        const key = pointKey(title);
        if (decided.has(`${r.id}\u0000${key}`) || have.has(key)) return [];
        return [
          {
            key: `debrief:${r.id}:${key}`,
            source: "debrief" as const,
            title,
            text: "",
            why: "You wrote this under Do better.",
            seen: `${r.name}, ${r.company ?? r.job}`,
            seenIn: 1,
            level: 0,
            limitAt: null,
            examples: [],
            calls: [],
            check: null,
            point: { roleId: r.roleId, roundId: r.id, pointKey: key },
            like: null,
          },
        ];
      }),
    );
}

function fromAi(key: string, ai: AiLessonSuggestion, calls: readonly LabeledCall[], docCall: ReadonlyMap<string, string>): PossibleLesson | null {
  const byDoc = new Map(calls.map((c) => [c.docId, c]));
  const examples = ai.evidence.flatMap((e) => {
    const call = byDoc.get(docCall.get(e.docId) ?? "");
    if (!call) return [];
    // Times are only known for the transcript the finding came from.
    const answer = call.docId === e.docId ? call.answers.find((a) => a.part === e.part) : undefined;
    return [{ docId: e.docId, label: call.label, at: answer ? { ms: answer.startMs, exact: call.exact } : null, quote: e.quote, note: e.note, call: call.docId }];
  });
  // Every transcript it came from is gone: there is nothing left to show for it.
  if (!examples.length) return null;
  const seenIn = new Set(examples.map((e) => e.call)).size;
  return {
    key,
    source: "ai",
    title: ai.title,
    text: ai.text,
    why: ai.why,
    seen: `${seenIn} ${seenIn === 1 ? "call" : "calls"}`,
    seenIn,
    level: 0,
    limitAt: null,
    examples: examples.map(({ call: _c, ...e }) => e),
    calls: [],
    check: { kind: ai.kind, keptWhen: ai.keptWhen, missedWhen: ai.missedWhen },
    point: null,
    like: null,
  };
}

const ORDER: Record<SuggestionSource, number> = { counted: 0, scores: 1, ai: 2, debrief: 3 };

/** The counted pattern a lesson already covers: it counts the same thing, or its words say it. */
function coveredBy(p: PossibleLesson, all: readonly Lesson[], separate: boolean): { lesson: Lesson; guess: boolean } | null {
  if (p.check?.kind !== "count") return null;
  const metric = p.check.metric;
  const counts = all.find((l) => l.checkKind === "count" && l.countMetric === metric);
  if (counts) return { lesson: counts, guess: false };
  const worded = separate ? undefined : all.find((l) => COUNTED[metric].alreadySaid.test(l.title));
  return worded ? { lesson: worded, guess: true } : null;
}

export function possibleLessons(db: AppDatabase, rubrics: readonly Rubric[]): PossibleLessons {
  const all = listLessons(db);
  const byId = new Map(all.map((l) => [l.id, l]));
  const { calls, docCall } = labeledCalls(db);
  const decisions = db.select().from(lessonSuggestions).all();
  const byKey = new Map(decisions.map((d) => [d.key, d]));
  const found = decisions.flatMap((d) => (d.ai ? (fromAi(d.key, d.ai, calls, docCall) ?? []) : []));
  const items = [...countedPatterns(calls, all), ...scorePatterns(db, rubrics, calls, docCall), ...found, ...debriefSuggestions(db, all)];

  const out: PossibleLessons = { calls: calls.length, suggested: [], once: [], known: [], dismissed: [] };
  for (const item of items) {
    const d = byKey.get(item.key);
    // A lesson deleted since leaves its decision with no lesson, and the pattern is open again.
    const lesson = d?.lessonId && (d.decision === "added" || d.decision === "same") ? byId.get(d.lessonId) : undefined;
    const covered = lesson ? { lesson, guess: false } : coveredBy(item, all, d?.decision === "separate");
    if (covered) {
      // What the model found or the debrief said is dealt with once it is a lesson; a count or a score keeps showing how it goes.
      if (item.source === "counted" || item.source === "scores") out.known.push({ item, lesson: { id: covered.lesson.id, title: covered.lesson.title }, guess: covered.guess });
      continue;
    }
    if (d?.decision === "dismissed" && (item.source === "ai" || item.level < (d.level ?? 0) * WORSE_BY)) {
      out.dismissed.push(item);
      continue;
    }
    const match = matchLesson(all, item);
    const shown = { ...item, like: match ? { id: match.id, title: match.title } : null };
    if (item.source !== "debrief" && item.seenIn < MIN_CALLS) out.once.push(shown);
    else out.suggested.push(shown);
  }
  const sort = (xs: PossibleLesson[]) => xs.sort((a, b) => ORDER[a.source] - ORDER[b.source] || b.seenIn - a.seenIn);
  sort(out.suggested);
  sort(out.once);
  return out;
}

// ── Actions ─────────────────────────────────────────────────────────────────

const GONE = "That suggestion is no longer there. The page now shows what your calls say today.";

/** A counted, scored or AI suggestion as it stands now. Debrief points are decided through their own functions. */
function current(db: AppDatabase, rubrics: readonly Rubric[], key: string): PossibleLesson {
  const p = possibleLessons(db, rubrics);
  const item = [...p.suggested, ...p.once, ...p.dismissed, ...p.known.map((k) => k.item)].find((x) => x.key === key);
  if (!item || item.point) throw new Error(GONE);
  return item;
}

type Tx = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

function decide(db: AppDatabase | Tx, key: string, decision: LessonSuggestionDecision, values: { lessonId?: string | null; level?: number | null } = {}): void {
  const set = { decision, lessonId: values.lessonId ?? null, level: values.level ?? null };
  db.insert(lessonSuggestions)
    .values({ key, ...set })
    .onConflictDoUpdate({ target: lessonSuggestions.key, set: { ...set, updatedAt: new Date() } })
    .run();
}

/**
 * Makes a suggestion a lesson. A counted one starts scoring at once, at the
 * limit given; a check for Claude to judge by is saved switched off, like any
 * other drafted check. Returns the lesson's id.
 */
export function addSuggestedLesson(db: AppDatabase, rubrics: readonly Rubric[], key: string, target?: number): string {
  const item = current(db, rubrics, key);
  const valid = lessonSchema.parse({ title: item.title, text: item.text });
  const check =
    item.check?.kind === "count"
      ? checkColumns({ kind: "count", metric: item.check.metric, target: target ?? item.check.target, on: true })
      : item.check
        ? checkColumns({ ...item.check, on: false })
        : {};
  // The headline names the limit, so it follows the number picked.
  if (item.check?.kind === "count" && item.check.metric === "length" && target) valid.title = `Keep answers under ${target} seconds`;
  return db.transaction((tx) => {
    if (tx.select({ id: lessons.id }).from(lessons).all().length >= MAX_LESSONS) throw new Error(`You can keep up to ${MAX_LESSONS} lessons.`);
    const id = tx.insert(lessons).values({ ...valid, ...check }).returning({ id: lessons.id }).get().id;
    decide(tx, key, "added", { lessonId: id });
    return id;
  });
}

/** Marks a suggestion as covered by a lesson the user already has. */
export function matchSuggestedLesson(db: AppDatabase, rubrics: readonly Rubric[], key: string, lessonId: string): void {
  current(db, rubrics, key);
  if (!db.select({ id: lessons.id }).from(lessons).where(eq(lessons.id, lessonId)).get()) throw new Error("That lesson no longer exists.");
  decide(db, key, "same", { lessonId });
}

/** Puts a suggestion away until it gets clearly worse. */
export function dismissSuggestedLesson(db: AppDatabase, rubrics: readonly Rubric[], key: string): void {
  decide(db, key, "dismissed", { level: current(db, rubrics, key).level });
}

/** Suggests a pattern again: one dismissed, matched to a lesson, or taken as covered because of a lesson's words. */
export function reopenSuggestedLesson(db: AppDatabase, rubrics: readonly Rubric[], key: string): void {
  const item = current(db, rubrics, key);
  if (item.source === "ai") db.update(lessonSuggestions).set({ decision: null, lessonId: null, level: null }).where(eq(lessonSuggestions.key, key)).run();
  else decide(db, key, "separate");
}

// ── Look deeper with AI ─────────────────────────────────────────────────────

/** The calls the next Look deeper run would send. */
export function callsToRead(db: AppDatabase): SuggestionCall[] {
  return callsThatFit(labeledCalls(db).calls);
}

/**
 * Has the model read the newest labeled calls for lessons counting can't find.
 * New findings replace the ones still waiting from the last run; anything
 * already decided stays as it was. Returns how many are new and how many calls were read.
 */
export async function findLessonsWithAi(db: AppDatabase, client: ClaudeClient): Promise<{ found: number; calls: number }> {
  const { calls: labeled } = labeledCalls(db);
  if (!labeled.length) throw new Error("Label who said what on a call's transcript first: your answers are found from the labeled parts.");
  const calls = callsThatFit(labeled);
  if (!calls.length) throw new Error("Your newest call is too long to read in one go (about two hours at most).");
  const before = db.select({ key: lessonSuggestions.key, ai: lessonSuggestions.ai }).from(lessonSuggestions).where(and(isNotNull(lessonSuggestions.ai), isNotNull(lessonSuggestions.decision))).all();
  const known = [...listLessons(db).map((l) => l.title), ...before.flatMap((b) => (b.ai ? [b.ai.title] : []))];
  const suggestions = await suggestLessons(client, calls, known);
  const have = listLessons(db);
  return db.transaction((tx) => {
    tx.delete(lessonSuggestions).where(isNull(lessonSuggestions.decision)).run();
    let found = 0;
    for (const ai of suggestions) {
      if (matchLesson(have, ai)?.level === "same") continue;
      found += tx.insert(lessonSuggestions).values({ key: `ai:${pointKey(ai.title)}`, ai }).onConflictDoNothing().run().changes;
    }
    return { found, calls: calls.length };
  });
}
