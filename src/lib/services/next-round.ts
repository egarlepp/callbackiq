import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  answerLibrary,
  attempts,
  companies,
  interviewRounds,
  practiceSessions,
  ROUND_RESULTS,
  type RoundResult,
  roles,
  scoreReviews,
  sourceDocuments,
  stories,
} from "../db/schema";
import { callAnswers } from "../ingest/call-answers";
import { countCall, fillerRate, LONGER_ANSWER_WORDS } from "../lessons/counted";
import { compare, type Comparison, type InterviewResult, readRounds, type RoundReading, VERDICTS } from "../next-round/compare";
import { overallScore, type Rubric } from "../rubrics";
import { hasEnded, roundEnds } from "./finished-interviews";
import { callLessonScores, countingDoc } from "./lesson-score";
import { pausedInterviewIds } from "./paused-rounds";
import { roundKinds } from "./patterns";
import { getWordLists } from "./settings";
import { contentTokens } from "./similar";

/*
 * What gets you to the next round: the interviews that led to another step
 * beside the ones that didn't, compared on your scores, how you answered, the
 * lessons you followed and the stories you told. Everything is worked out from
 * what is already stored; nothing is sent to the AI. The result is not a
 * cause: it is what the two groups had in common, with the counts to judge it.
 */

/** Fewer scored answers than this and an interview's average says little. */
const MIN_SCORED_ANSWERS = 2;
/** Fewer answers than this in a labeled call and its style is not averaged. */
const MIN_STYLE_ANSWERS = 2;
/** Left out of the score parts: the style counts below measure it directly. */
const COUNTED_PARTS = new Set(["delivery"]);
/** Words an answer must share with a story before it counts as telling it, and the share of the shorter text they must be. */
const STORY_MIN_WORDS = 6;
const STORY_MIN_SHARE = 0.35;

export interface NextRoundInterview {
  id: string;
  roleId: string;
  name: string;
  date: string;
  job: string;
  company: string | null;
  kind: { key: string; label: string } | null;
  reading: RoundReading;
  /** It has scores, a labeled transcript or answers to compare. */
  hasData: boolean;
}

export type MeasureGroup = "scores" | "style" | "lessons";
export type MeasureUnit = "score" | "of5" | "seconds" | "words" | "rate" | "count" | "percent";

export interface MeasurePoint {
  roundId: string;
  value: number;
  passed: boolean;
}

export interface Measure {
  key: string;
  group: MeasureGroup;
  label: string;
  /** How it is worked out, in one sentence. */
  hint: string;
  unit: MeasureUnit;
  points: MeasurePoint[];
  result: Comparison;
}

export interface StoryRow {
  id: string;
  title: string;
  /** The compared interviews it was told in. */
  told: { roundId: string; passed: boolean }[];
  /** 1 for told, 0 for not: `passedAverage` is the share of passed interviews it was told in. */
  result: Comparison;
}

export interface KindRow {
  key: string;
  label: string;
  passed: number;
  notPassed: number;
}

export interface NextRoundInsights {
  /** Every interview held, newest first. */
  interviews: NextRoundInterview[];
  totals: { passed: number; notPassed: number; waiting: number; skipped: number };
  /** Kinds of round with at least one interview passed or not, most interviews first. */
  kinds: KindRow[];
  /** Compared on this kind of round only; null for all. */
  kind: KindRow | null;
  /** The clearest difference first. */
  measures: Measure[];
  stories: StoryRow[];
  /** Interviews in the comparison with answers a story can be found in. */
  storyInterviews: { passed: number; notPassed: number };
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Your own score of an answer wins over the AI's, and its overall is worked out from it again. */
function scoresByRound(db: AppDatabase, rubrics: readonly Rubric[]): { overall: Map<string, number[]>; parts: Map<string, { name: string; byRound: Map<string, number[]> }> } {
  const docRound = roundOfDoc(db);
  const rows = db
    .select({
      filters: practiceSessions.filters,
      dimensions: attempts.dimensionScores,
      overall: attempts.overallScore,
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
    .all();
  const overall = new Map<string, number[]>();
  const parts = new Map<string, { name: string; byRound: Map<string, number[]> }>();
  for (const r of rows) {
    // A review under another method belongs to another score of the same answer.
    if (r.reviewMethodology !== null && r.reviewMethodology !== (r.methodology ?? "classic")) continue;
    const doc = r.filters["sourceDocId"];
    const roundId = typeof doc === "string" ? docRound.get(doc) : undefined;
    const rubric = rubrics.find((x) => x.id === r.rubricId && x.version === r.rubricVersion);
    if (!roundId) continue;
    const scores = new Map((r.dimensions ?? []).map((d) => [d.key, r.review?.[d.key] ?? d.score]));
    const whole = r.review && rubric?.dimensions.every((d) => scores.has(d.key)) ? overallScore(rubric, Object.fromEntries(scores)) : r.overall;
    if (whole !== null) overall.set(roundId, [...(overall.get(roundId) ?? []), whole]);
    for (const [key, score] of scores) {
      const name = rubric?.dimensions.find((d) => d.key === key)?.name;
      if (!name || COUNTED_PARTS.has(key)) continue;
      const p = parts.get(key) ?? { name, byRound: new Map<string, number[]>() };
      p.byRound.set(roundId, [...(p.byRound.get(roundId) ?? []), score]);
      parts.set(key, p);
    }
  }
  return { overall, parts };
}

function roundOfDoc(db: DbExecutor): Map<string, string> {
  return new Map(
    db
      .select({ id: sourceDocuments.id, roundId: sourceDocuments.roundId })
      .from(sourceDocuments)
      .all()
      .flatMap((d) => (d.roundId ? [[d.id, d.roundId] as const] : [])),
  );
}

const STYLE: readonly { key: string; label: string; hint: string; unit: MeasureUnit }[] = [
  { key: "length", label: "Answer length", hint: "The average time one of your answers ran.", unit: "seconds" },
  { key: "lead_in", label: "Run-up before the answer", hint: "Words such as “so, that's a good question” before the answer starts, on average.", unit: "words" },
  { key: "fillers", label: "Filler words a minute", hint: "Only calls whose transcript kept um and uh, since many tools leave them out.", unit: "rate" },
  { key: "hedges", label: "Hedges per answer", hint: "Words such as “I think” and “kind of”, on average.", unit: "count" },
  { key: "numbers", label: "Longer answers with a figure", hint: `The share of answers of ${LONGER_ANSWER_WORDS} words or more that had a number in them.`, unit: "percent" },
  { key: "self", label: "“I” beside “we”", hint: "How often you said I, me or my out of every I and we.", unit: "percent" },
];

interface RoundStyle {
  values: Map<string, number>;
  texts: string[];
}

/** How you answered in each labeled call, and what you said in it. */
function styleByRound(db: AppDatabase): Map<string, RoundStyle> {
  const lists = getWordLists(db);
  const rows = db
    .select({ roundId: sourceDocuments.roundId, speakers: sourceDocuments.speakers })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.kind, "transcript"), isNotNull(sourceDocuments.roundId), isNotNull(sourceDocuments.speakers)))
    .orderBy(asc(sourceDocuments.createdAt))
    .all();
  const byRound = new Map<string, typeof rows>();
  for (const r of rows) if (r.roundId) byRound.set(r.roundId, [...(byRound.get(r.roundId) ?? []), r]);
  const out = new Map<string, RoundStyle>();
  for (const [roundId, docs] of byRound) {
    const speakers = countingDoc(docs)?.speakers;
    if (!speakers) continue;
    const read = callAnswers(speakers);
    if (!read.answers.length) continue;
    const values = new Map<string, number>();
    const call = countCall(read, speakers.parts, lists);
    if (read.answers.length >= MIN_STYLE_ANSWERS) {
      values.set("length", mean(read.answers.map((a) => a.durationMs)) / 1000);
      values.set("lead_in", mean(call.facts.map((f) => f.leadInWords)));
      values.set("hedges", mean(call.facts.map((f) => f.hedges.total)));
      const longer = call.facts.filter((f) => f.words >= LONGER_ANSWER_WORDS);
      if (longer.length >= MIN_STYLE_ANSWERS) values.set("numbers", (longer.filter((f) => f.numbers > 0).length / longer.length) * 100);
      const self = call.facts.reduce((n, f) => n + f.self, 0);
      const both = self + call.facts.reduce((n, f) => n + f.team, 0);
      if (both) values.set("self", (self / both) * 100);
    }
    const rate = call.keepsUms ? fillerRate(call) : null;
    if (rate !== null) values.set("fillers", rate);
    out.set(roundId, { values, texts: read.answers.map((a) => a.text) });
  }
  return out;
}

/**
 * The stories told in each interview: an answer saved as a best answer that
 * tells one, or an answer that shares enough of a story's own words. An answer
 * tells one story at most, the one it shares most with.
 */
function storiesByRound(db: AppDatabase, labeled: ReadonlyMap<string, RoundStyle>): { told: Map<string, Set<string>>; all: { id: string; title: string }[] } {
  const rows = db.select().from(stories).orderBy(asc(stories.title)).all();
  const told = new Map<string, Set<string>>();
  // Every interview with answers is in the map, so "not told" is told apart from "nothing to read".
  for (const [roundId, s] of labeled) if (s.texts.length) told.set(roundId, new Set());
  const docRound = roundOfDoc(db);
  const saved = new Map(
    db
      .select({ attemptId: answerLibrary.promotedFromAttemptId, storyId: answerLibrary.storyId })
      .from(answerLibrary)
      .all()
      .flatMap((a) => (a.attemptId && a.storyId ? [[a.attemptId, a.storyId] as const] : [])),
  );
  const tokens = rows.map((s) => ({ id: s.id, words: contentTokens([s.title, s.headline, s.situation, s.task, s.action, s.result].filter(Boolean).join(" ")) }));
  // Words most of your stories use (your team, your product) don't tell one from another.
  const uses = new Map<string, number>();
  for (const t of tokens) for (const w of t.words) uses.set(w, (uses.get(w) ?? 0) + 1);
  const common = new Set(tokens.length >= 3 ? [...uses].flatMap(([w, n]) => (n > tokens.length / 2 ? [w] : [])) : []);
  const own = tokens.map((t) => ({ id: t.id, words: [...t.words].filter((w) => !common.has(w)) }));

  const storyIn = (text: string): string | null => {
    const words = contentTokens(text);
    let best: { id: string; share: number } | null = null;
    for (const s of own) {
      const shared = s.words.filter((w) => words.has(w)).length;
      const share = shared / Math.max(1, Math.min(s.words.length, words.size));
      if (shared >= STORY_MIN_WORDS && share >= STORY_MIN_SHARE && share > (best?.share ?? 0)) best = { id: s.id, share };
    }
    return best?.id ?? null;
  };
  const tell = (roundId: string, storyId: string | null | undefined) => {
    const set = told.get(roundId) ?? new Set<string>();
    if (storyId) set.add(storyId);
    told.set(roundId, set);
  };
  const imported = db
    .select({ id: attempts.id, transcript: attempts.transcript, filters: practiceSessions.filters })
    .from(attempts)
    .innerJoin(practiceSessions, eq(attempts.sessionId, practiceSessions.id))
    .where(eq(attempts.transcriptSource, "imported"))
    .all();
  for (const a of imported) {
    const doc = a.filters["sourceDocId"];
    const roundId = typeof doc === "string" ? docRound.get(doc) : undefined;
    if (roundId && a.transcript) tell(roundId, saved.get(a.id) ?? storyIn(a.transcript));
  }
  for (const [roundId, s] of labeled) for (const text of s.texts) tell(roundId, storyIn(text));
  return { told, all: rows.map((s) => ({ id: s.id, title: s.title })) };
}

/** Every interview that is over, and how it went. */
function heldInterviews(db: AppDatabase, now: Date): Omit<NextRoundInterview, "hasData">[] {
  const rows = db
    .select({
      id: interviewRounds.id,
      roleId: interviewRounds.roleId,
      name: interviewRounds.name,
      date: interviewRounds.date,
      time: interviewRounds.time,
      result: interviewRounds.result,
      job: roles.title,
      stage: roles.stage,
      outcome: roles.outcome,
      company: companies.name,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .orderBy(desc(interviewRounds.date), desc(interviewRounds.time))
    .all();
  const paused = pausedInterviewIds(db);
  const ends = roundEnds(db, rows);
  const kindOf = roundKinds(db);
  const byJob = new Map<string, typeof rows>();
  for (const r of rows) byJob.set(r.roleId, [...(byJob.get(r.roleId) ?? []), r]);
  const readings = new Map<string, RoundReading>();
  for (const job of byJob.values()) {
    const first = job[0];
    if (!first) continue;
    const read = readRounds(
      first,
      job.map((r) => ({ id: r.id, name: r.name, date: r.date, held: !paused.has(r.id) && hasEnded(ends.get(r.id) ?? null, now), paused: paused.has(r.id), result: r.result })),
    );
    for (const [id, reading] of read) readings.set(id, reading);
  }
  return rows.flatMap((r) => {
    const reading = readings.get(r.id);
    return reading ? [{ id: r.id, roleId: r.roleId, name: r.name, date: r.date, job: r.job, company: r.company, kind: kindOf(r.id), reading }] : [];
  });
}

const byClearest = (a: { result: Comparison }, b: { result: Comparison }) =>
  VERDICTS.indexOf(a.result.verdict) - VERDICTS.indexOf(b.result.verdict) ||
  (a.result.luck ?? 1) - (b.result.luck ?? 1) ||
  b.result.passed + b.result.notPassed - (a.result.passed + a.result.notPassed);

export function nextRoundInsights(db: AppDatabase, rubrics: readonly Rubric[], opts: { kind?: string; now?: Date } = {}): NextRoundInsights {
  const held = heldInterviews(db, opts.now ?? new Date());
  const decided = held.filter((i) => i.reading.result === "passed" || i.reading.result === "not_passed");

  const kinds = new Map<string, KindRow>();
  for (const i of decided) {
    const k = i.kind ?? { key: "unset", label: "Kind not set" };
    const row = kinds.get(k.key) ?? { ...k, passed: 0, notPassed: 0 };
    kinds.set(k.key, { ...row, passed: row.passed + (i.reading.result === "passed" ? 1 : 0), notPassed: row.notPassed + (i.reading.result === "not_passed" ? 1 : 0) });
  }
  const kind = (opts.kind && kinds.get(opts.kind)) || null;
  const passedOf = new Map(decided.filter((i) => !kind || (i.kind?.key ?? "unset") === kind.key).map((i) => [i.id, i.reading.result === "passed"]));

  const scores = scoresByRound(db, rubrics);
  const style = styleByRound(db);
  const lessonCalls = callLessonScores(db);
  const told = storiesByRound(db, style);

  const measure = (m: Omit<Measure, "points" | "result">, values: Iterable<readonly [string, number]>): Measure[] => {
    const points = [...values].flatMap(([roundId, value]): MeasurePoint[] => {
      const passed = passedOf.get(roundId);
      return passed === undefined ? [] : [{ roundId, value, passed }];
    });
    if (!points.length) return [];
    const side = (passed: boolean) => points.filter((p) => p.passed === passed).map((p) => p.value);
    return [{ ...m, points, result: compare(side(true), side(false)) }];
  };
  const averages = (byRound: ReadonlyMap<string, number[]>) => [...byRound].flatMap(([id, xs]) => (xs.length >= MIN_SCORED_ANSWERS ? [[id, mean(xs)] as const] : []));

  const measures = [
    ...measure({ key: "overall", group: "scores", label: "Overall score", hint: "The average score of the answers you gave in the interview.", unit: "score" }, averages(scores.overall)),
    ...[...scores.parts].flatMap(([key, p]) =>
      measure({ key: `score:${key}`, group: "scores", label: p.name, hint: `The average ${p.name} score of the answers it was scored on.`, unit: "of5" }, averages(p.byRound)),
    ),
    ...STYLE.flatMap((s) => measure({ ...s, key: `style:${s.key}`, group: "style" }, [...style].flatMap(([id, x]) => (x.values.has(s.key) ? [[id, x.values.get(s.key) ?? 0] as const] : [])))),
    ...measure(
      { key: "lessons", group: "lessons", label: "Lessons followed", hint: "How far the interview kept to your lessons learned, from the checks on the interview page.", unit: "percent" },
      lessonCalls.flatMap((c) => (c.followed.percent === null ? [] : [[c.roundId, c.followed.percent] as const])),
    ),
  ].sort(byClearest);

  const readable = [...told.told].flatMap(([roundId, set]) => {
    const passed = passedOf.get(roundId);
    return passed === undefined ? [] : [{ roundId, set, passed }];
  });
  const storyRows = told.all
    .flatMap((s): StoryRow[] => {
      const inRounds = readable.filter((r) => r.set.has(s.id));
      if (!inRounds.length) return [];
      const side = (passed: boolean) => readable.filter((r) => r.passed === passed).map((r) => (r.set.has(s.id) ? 1 : 0));
      return [{ ...s, told: inRounds.map((r) => ({ roundId: r.roundId, passed: r.passed })), result: compare(side(true), side(false)) }];
    })
    .sort((a, b) => byClearest(a, b) || b.told.length - a.told.length);

  const withData = new Set([...scores.overall.keys(), ...told.told.keys(), ...lessonCalls.map((c) => c.roundId)]);
  const count = (r: InterviewResult) => held.filter((i) => i.reading.result === r).length;
  return {
    interviews: held.map((i) => ({ ...i, hasData: withData.has(i.id) })),
    totals: { passed: count("passed"), notPassed: count("not_passed"), waiting: count("waiting"), skipped: count("skip") },
    kinds: [...kinds.values()].sort((a, b) => b.passed + b.notPassed - (a.passed + a.notPassed) || a.label.localeCompare(b.label)),
    kind,
    measures,
    stories: storyRows,
    storyInterviews: { passed: readable.filter((r) => r.passed).length, notPassed: readable.filter((r) => !r.passed).length },
  };
}

export const parseRoundResult = (value: unknown): RoundResult | null => ROUND_RESULTS.find((r) => r === value) ?? null;

/** Sets how an interview went; null goes back to reading it from the job. */
export function setRoundResult(db: DbExecutor, roundId: string, result: RoundResult | null): void {
  const res = db.update(interviewRounds).set({ result }).where(eq(interviewRounds.id, roundId)).run();
  if (res.changes === 0) throw new Error("That interview no longer exists.");
}
