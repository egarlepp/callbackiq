import { detailsForPeople, type PersonDetailView } from "./person-details";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { answerLibrary, DEFAULT_METHODOLOGY, interviewRounds, type LibraryStatus, type Methodology, type RunOfShowSegment, type SheetItem } from "../db/schema";
import { localIsoDate } from "../jobs/calendar";
import { applyLikely, type LikelyCard, likelyRef, type LikelySource, type LikelyState } from "../jobs/likely";
import type { PrepStepView } from "../jobs/prep";
import { askLines, defaultRunOfShow, runOfShowSchema } from "../jobs/run-of-show";
import { type LiveLayout, liveLayoutSchema } from "../jobs/live-layout";
import { getSheet, roundInterviewerViews, roundSheetFor, type RoundInterviewerView, type RoundSheet, type SheetView } from "./cheat-sheets";
import { roundPrep } from "./job-prep";
import { readLikely } from "./likely-store";
import { getJob, type JobProject, type RoundView } from "./jobs";
import { roundRecaps, type RoundRecap } from "./round-prep";
import { getRoleTargeting, type CompetencyCoverage } from "./targeting";
import { pausedInterviewIds } from "./paused-rounds";

/*
 * Everything for one interview on one page: before the call (prep steps with
 * dates, the run of show, likely questions with best answers), during it (the
 * Live view) and after it (debrief and thank-you). It reads what the job page,
 * the cheat sheet, the Question bank and the Library already hold; the only
 * new data are the run of show, the questions to ask and the live notes.
 */

export const MAX_LIVE_NOTES_CHARS = 20_000;
export const MAX_QUESTION_CARDS = 12;
/** Places kept for the job description's questions, so earlier interviews never crowd out what is new about this job. */
export const JD_QUESTION_CARDS = 3;

export type CardSource = LikelySource;

export const CARD_SOURCE_LABELS: Record<CardSource, string> = {
  asked_before: "Asked before",
  job_description: "From the job description",
  cheat_sheet: "On the cheat sheet",
  knockout: "Knockout risk",
  ai: "AI suggestion",
  yours: "Added by you",
  earlier: "From earlier interviews",
};

export interface QuestionCard {
  key: string;
  question: string;
  source: CardSource;
  /** Where it was asked before, or the competencies it tests. */
  detail: string | null;
  questionId: string | null;
  /** The best answer in the Library, in the user's methodology when there is one. */
  best: { id: string; status: LibraryStatus; methodology: Methodology; text: string; stale: boolean } | null;
  /** The cheat sheet's own line for it (an answer outline, or how to bridge a risk). */
  sheetText: string | null;
  /** The people on this interview it is matched to; empty means any of them may ask it. */
  personIds: string[];
  /** Names the question for an edit, whatever its wording is now. */
  ref: string;
  /** Why that person would ask it, and the part of the run of show it fits, once matched. */
  why: string | null;
  when: string | null;
  /** Set by the user: the AI leaves it alone. */
  mine: boolean;
}

export interface InterviewPage {
  job: JobProject;
  round: RoundView;
  /** Position of this interview among the job's, by date, counting from 1. */
  number: number;
  isPast: boolean;
  /** Its round is on hold: neither coming up nor held. */
  paused: boolean;
  today: string;
  people: RoundInterviewerView[];
  /** What each person on the panel has said about themselves in calls, by their id. */
  shared: Record<string, PersonDetailView[]>;
  prep: PrepStepView[];
  sheet: SheetView | null;
  /** With no sheet of its own: the one attached to its round. */
  roundSheet: RoundSheet | null;
  runOfShow: RunOfShowSegment[];
  runOfShowIsDefault: boolean;
  askQuestions: string[];
  askFromSheet: boolean;
  liveNotes: string;
  liveNotesAt: Date | null;
  /** The Live view the user built; null shows the suggested one. */
  liveLayout: LiveLayout | null;
  cards: QuestionCard[];
  /** Likely questions taken off this interview, to put back. */
  cardsOff: LikelyCard[];
  likely: LikelyState;
  recap: RoundRecap;
  hasTranscript: boolean;
  coverage: CompetencyCoverage[];
}

export class InterviewPageError extends Error {
  constructor(readonly code: "ROUND_NOT_FOUND") {
    super("That interview was not found for this job.");
    this.name = "InterviewPageError";
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const sentenceText = (answer: readonly { text: string }[]) => answer.map((s) => s.text).join(" ").trim();

/** Best answers for some questions: the user's methodology first, else the other one. */
export function bestAnswers(db: AppDatabase, questionIds: readonly string[], methodology: Methodology = DEFAULT_METHODOLOGY): Map<string, NonNullable<QuestionCard["best"]>> {
  const out = new Map<string, NonNullable<QuestionCard["best"]>>();
  if (!questionIds.length) return out;
  const rows = db.select().from(answerLibrary).where(inArray(answerLibrary.questionId, [...new Set(questionIds)])).all();
  for (const r of rows.sort((a, b) => Number(b.methodology === methodology) - Number(a.methodology === methodology))) {
    if (out.has(r.questionId)) continue;
    const text = sentenceText(r.answer);
    if (!text) continue;
    out.set(r.questionId, { id: r.id, status: r.status, methodology: r.methodology, text, stale: r.stale });
  }
  return out;
}

const sheetSection = (sheet: SheetView | null, key: string): SheetItem[] => sheet?.content.sections[key] ?? [];

/**
 * Likely questions for this interview, most useful first: questions this job
 * has already asked in earlier interviews, the cheat sheet's expected
 * questions and knockout risks, then the job description's most relevant
 * questions. Duplicates by wording are dropped.
 */
export function questionCards(
  db: AppDatabase,
  input: {
    roleId: string;
    roundId: string;
    earlierRoundIds: readonly string[];
    sheet: SheetView | null;
    /** Who is on this interview: a question one of them asked before is matched to them. */
    people?: readonly { id: string; name: string }[];
    methodology?: Methodology;
  },
): QuestionCard[] {
  const seen = new Set<string>();
  type Found = Pick<QuestionCard, "key" | "question" | "source" | "detail" | "questionId" | "sheetText"> & { personIds?: string[] };
  const cards: Found[] = [];
  const push = (c: Found) => {
    const k = norm(c.question);
    if (!k || seen.has(k)) return;
    seen.add(k);
    cards.push(c);
  };

  const recaps = roundRecaps(db, input.earlierRoundIds);
  for (const [, recap] of recaps) {
    for (const q of recap.questions) {
      push({
        key: `asked-${q.questionId}`,
        question: q.text,
        source: "asked_before",
        detail: q.askedBy ? `Asked by ${q.askedBy}` : null,
        questionId: q.questionId,
        sheetText: null,
        personIds: q.askedBy ? (input.people ?? []).filter((p) => norm(p.name) === norm(q.askedBy ?? "")).map((p) => p.id) : [],
      });
    }
  }
  sheetSection(input.sheet, "expected").forEach((it, i) => {
    const question = it.label || it.text;
    push({ key: `sheet-${i}`, question, source: "cheat_sheet", detail: null, questionId: null, sheetText: it.label && it.text ? it.text : null });
  });
  sheetSection(input.sheet, "risks").forEach((it, i) => {
    const risk = it.label || it.text;
    push({
      key: `risk-${i}`,
      question: it.label ? `They may push on: ${it.label}` : risk,
      source: "knockout",
      detail: null,
      questionId: null,
      sheetText: it.label && it.text ? it.text : null,
    });
  });
  const targeting = getRoleTargeting(db, input.roleId);
  for (const q of [...(targeting?.questions ?? [])].sort((a, b) => b.relevance - a.relevance)) {
    if (q.relevance < 2) continue;
    push({
      key: `jd-${q.id}`,
      question: q.text,
      source: "job_description",
      detail: q.competencies.length ? q.competencies.slice(0, 2).join(", ") : null,
      questionId: q.id,
      sheetText: null,
    });
  }

  const fromJd = cards.filter((c) => c.source === "job_description");
  const rest = cards.filter((c) => c.source !== "job_description").slice(0, MAX_QUESTION_CARDS - Math.min(JD_QUESTION_CARDS, fromJd.length));
  const kept = [...rest, ...fromJd.slice(0, MAX_QUESTION_CARDS - rest.length)];
  return withBest(db, kept.map((c) => ({ ...c, personIds: c.personIds ?? [], ref: likelyRef(c.question), why: null, when: null, mine: false })), input.methodology);
}

function withBest(db: AppDatabase, cards: readonly LikelyCard[], methodology?: Methodology): QuestionCard[] {
  const best = bestAnswers(db, cards.flatMap((c) => (c.questionId ? [c.questionId] : [])), methodology);
  return cards.map((c) => ({ ...c, best: c.questionId ? best.get(c.questionId) ?? null : null }));
}

/** The interview page's data, checked to belong to the job in the URL. */
export function interviewPage(db: AppDatabase, roleId: string, roundId: string, today: string = localIsoDate(new Date())): InterviewPage {
  const job = getJob(db, roleId);
  const index = job?.rounds.findIndex((r) => r.id === roundId) ?? -1;
  if (!job || index === -1) throw new InterviewPageError("ROUND_NOT_FOUND");
  const round = job.rounds[index] as RoundView;
  const paused = pausedInterviewIds(db).has(roundId);
  const stored = db
    .select({ runOfShow: interviewRounds.runOfShow, askQuestions: interviewRounds.askQuestions, liveNotes: interviewRounds.liveNotes, liveNotesAt: interviewRounds.liveNotesAt, liveLayout: interviewRounds.liveLayout })
    .from(interviewRounds)
    .where(and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId)))
    .get();
  const sheet = getSheet(db, roundId);
  const sheetAsk = sheetSection(sheet, "ask").map((it) => it.text || it.label).filter(Boolean);
  const recap = roundRecaps(db, [roundId]).get(roundId) ?? { sources: [], questions: [] };
  const earlier = job.rounds.slice(0, index).map((r) => r.id);
  const people = roundInterviewerViews(db, roundId);
  const likely = readLikely(db, roundId);
  const { cards, off } = applyLikely(questionCards(db, { roleId, roundId, earlierRoundIds: earlier, sheet, people }), likely, people);

  return {
    job,
    round,
    number: index + 1,
    isPast: round.date < today && !paused,
    paused,
    today,
    people,
    shared: Object.fromEntries(detailsForPeople(db, people.map((p) => p.id))),
    prep: roundPrep(db, roundId, today),
    sheet,
    roundSheet: sheet ? null : roundSheetFor(db, roundId),
    runOfShow: stored?.runOfShow?.length ? stored.runOfShow : defaultRunOfShow(round.name),
    runOfShowIsDefault: !stored?.runOfShow?.length,
    askQuestions: stored?.askQuestions ?? sheetAsk,
    askFromSheet: stored?.askQuestions == null && sheetAsk.length > 0,
    liveNotes: stored?.liveNotes ?? "",
    liveNotesAt: stored?.liveNotesAt ?? null,
    liveLayout: storedLayout(stored?.liveLayout),
    cards: withBest(db, cards),
    cardsOff: off,
    likely,
    recap,
    hasTranscript: recap.sources.some((s) => s.kind === "transcript" || s.kind === "notes"),
    coverage: getRoleTargeting(db, roleId)?.coverage ?? [],
  };
}

/** A saved layout that no longer fits the schema falls back to the suggested view rather than breaking the page. */
function storedLayout(value: unknown): LiveLayout | null {
  if (!value) return null;
  const parsed = liveLayoutSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Saves the Live view the user built; null goes back to the suggested view. */
export function saveLiveLayout(db: AppDatabase, roleId: string, roundId: string, layout: unknown): void {
  ownedRound(db, roleId, roundId);
  const value = layout === null ? null : liveLayoutSchema.parse(layout);
  db.update(interviewRounds).set({ liveLayout: value }).where(eq(interviewRounds.id, roundId)).run();
}

function ownedRound(db: AppDatabase, roleId: string, roundId: string): void {
  const row = db
    .select({ id: interviewRounds.id })
    .from(interviewRounds)
    .where(and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId)))
    .get();
  if (!row) throw new InterviewPageError("ROUND_NOT_FOUND");
}

/** Saves the run of show; an empty list goes back to the suggested plan. */
export function saveRunOfShow(db: AppDatabase, roleId: string, roundId: string, segments: readonly z.input<typeof runOfShowSchema>[number][] | null): void {
  ownedRound(db, roleId, roundId);
  const value = segments && segments.length ? runOfShowSchema.parse(segments) : null;
  db.update(interviewRounds).set({ runOfShow: value }).where(eq(interviewRounds.id, roundId)).run();
}

/** An interview's questions to ask: its own list, else the ones on its cheat sheet. */
export function askListFor(db: AppDatabase, roleId: string, roundId: string): string[] {
  const stored = db
    .select({ askQuestions: interviewRounds.askQuestions })
    .from(interviewRounds)
    .where(and(eq(interviewRounds.id, roundId), eq(interviewRounds.roleId, roleId)))
    .get();
  if (!stored) throw new InterviewPageError("ROUND_NOT_FOUND");
  return stored.askQuestions ?? sheetSection(getSheet(db, roundId), "ask").map((it) => it.text || it.label).filter(Boolean);
}

/** Takes one question off an interview's list, or moves it up or down one place. Returns the new list. */
export function editAskList(db: AppDatabase, roleId: string, roundId: string, index: number, op: "remove" | "up" | "down"): string[] {
  const lines = [...askListFor(db, roleId, roundId)];
  if (!Number.isInteger(index) || index < 0 || index >= lines.length) return lines;
  if (op === "remove") lines.splice(index, 1);
  else {
    const to = op === "up" ? index - 1 : index + 1;
    if (to < 0 || to >= lines.length) return lines;
    [lines[index], lines[to]] = [lines[to] as string, lines[index] as string];
  }
  db.update(interviewRounds).set({ askQuestions: lines }).where(eq(interviewRounds.id, roundId)).run();
  return lines;
}

/** Saves the questions to ask, one per line; blank goes back to the cheat sheet's. */
export function saveAskQuestions(db: AppDatabase, roleId: string, roundId: string, raw: string): number {
  ownedRound(db, roleId, roundId);
  const lines = askLines(raw);
  db.update(interviewRounds).set({ askQuestions: lines.length ? lines : null }).where(eq(interviewRounds.id, roundId)).run();
  return lines.length;
}

export const liveNotesSchema = z.string().max(MAX_LIVE_NOTES_CHARS);

/** Saves the notes typed during the call. */
export function saveLiveNotes(db: AppDatabase, roleId: string, roundId: string, text: string, now: Date = new Date()): void {
  ownedRound(db, roleId, roundId);
  const value = liveNotesSchema.parse(text);
  db.update(interviewRounds)
    .set({ liveNotes: value.trim() ? value : null, liveNotesAt: value.trim() ? now : null })
    .where(eq(interviewRounds.id, roundId))
    .run();
}
