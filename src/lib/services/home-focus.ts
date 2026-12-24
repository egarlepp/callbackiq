import { eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import { answerLibrary, facts, questionStats, roundInterviewers, type QuestionCategory } from "../db/schema";
import { isActiveJob } from "../jobs/open-closed";
import { roundFormatsLabel } from "../jobs/round-catalog";
import { listQuestions, type BankQuestion } from "./bank";
import { hasEnded, roundEnds } from "./finished-interviews";
import { listProcess, type StepView } from "./hiring-process";
import type { JobSummary } from "./jobs";
import { questionProgress, upNext, type PracticeStatus } from "./overview";
import { pickWeight } from "./practice";
import { roleRelevance } from "./targeting";

/*
 * The focus for one job (Practice in its loop, and Home's Practice column): the job's next
 * round and the questions most likely to come up in it, with why each one is
 * likely and how many verified facts its best answer cites. Read-only apart
 * from listProcess, which keeps the job's steps in line with its interviews.
 */

/** How many questions Up next shows, and how many the drill practices. */
export const FOCUS_LIMIT = 3;

export interface FocusJob {
  roleId: string;
  title: string;
  company: string | null;
  companyId: string | null;
  /** The date of its next booked interview, when there is one. */
  nextDate: string | null;
}

export type NextRound =
  /** Booked: the interview is on the calendar. */
  | { state: "booked"; number: number; name: string; roundId: string; date: string; time: string | null; people: string[] }
  /** Known from the hiring process but not booked yet, or on hold. */
  | { state: "unbooked"; paused: boolean; number: number; name: string; stepId: string; format: string | null; who: string[]; minutes: number | null }
  /** Nothing known about the next round. */
  | { state: "unset"; number: number };

export interface FocusQuestion {
  id: string;
  text: string;
  category: QuestionCategory;
  /** Why it is likely to come up, in a few words. */
  why: string;
  /** Verified facts cited by its best saved answer. */
  factCount: number;
  lastScore: number | null;
  status: PracticeStatus;
}

export interface HomeFocus {
  jobs: FocusJob[];
  job: FocusJob | null;
  round: NextRound | null;
  questions: FocusQuestion[];
  /** True when no next round is known, so the questions are the job's weakest answers instead. */
  weakest: boolean;
}

/** Jobs you applied for that are still open, the soonest interview first; jobs with nothing booked keep their order after them. */
export function focusJobs(jobs: readonly JobSummary[]): FocusJob[] {
  return jobs
    .filter(isActiveJob)
    .map((j, i) => ({ job: j, i }))
    .sort((a, b) => {
      const ad = a.job.nextRound?.date ?? null;
      const bd = b.job.nextRound?.date ?? null;
      if (ad && bd) return ad.localeCompare(bd) || (a.job.nextRound?.time ?? "").localeCompare(b.job.nextRound?.time ?? "") || a.i - b.i;
      if (ad) return -1;
      if (bd) return 1;
      return a.i - b.i;
    })
    .map(({ job }) => ({ roleId: job.id, title: job.title, company: job.company, companyId: job.companyId, nextDate: job.nextRound?.date ?? null }));
}

/** The job's next round from its hiring process: the first booked step, else the first step still to book or paused. */
export function nextRoundOf(steps: readonly StepView[], ended: ReadonlySet<string> = new Set()): NextRound {
  const active = steps.filter((s) => s.state !== "skipped");
  // A round booked for today that is already over is not next any more.
  const booked = active.find((s) => s.state === "scheduled" && !(s.interview && ended.has(s.interview.id)));
  if (booked?.interview) {
    return {
      state: "booked",
      number: active.indexOf(booked) + 1,
      name: booked.name,
      roundId: booked.interview.id,
      date: booked.interview.date,
      time: booked.interview.time,
      people: booked.interview.people.length ? booked.interview.people.map((p) => p.name) : booked.whoList.map((w) => w.name),
    };
  }
  const toBook = active.find((s) => s.state === "to-schedule" || s.state === "paused");
  if (toBook) {
    return {
      state: "unbooked",
      paused: toBook.state === "paused",
      number: active.indexOf(toBook) + 1,
      name: toBook.name,
      stepId: toBook.id,
      format: roundFormatsLabel(toBook.formats),
      who: toBook.whoList.map((w) => w.name),
      minutes: toBook.minutes,
    };
  }
  return { state: "unset", number: active.length + 1 };
}

/** The interviewer ids on the next round: the booked panel, or the people named on the step. */
function panelIds(db: AppDatabase, steps: readonly StepView[], round: NextRound): Set<string> {
  if (round.state === "booked") {
    return new Set(
      db
        .select({ id: roundInterviewers.interviewerId })
        .from(roundInterviewers)
        .where(eq(roundInterviewers.roundId, round.roundId))
        .all()
        .map((r) => r.id),
    );
  }
  if (round.state === "unbooked") {
    const step = steps.find((s) => s.id === round.stepId);
    return new Set((step?.whoList ?? []).flatMap((w) => (w.person ? [w.person.id] : [])));
  }
  return new Set();
}

/** Verified facts cited by each question's best saved answer (a verified answer before a draft). */
export function verifiedFactCounts(db: AppDatabase, questionIds: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!questionIds.length) return out;
  const verified = new Set(
    db
      .select({ id: facts.id })
      .from(facts)
      .where(eq(facts.verified, true))
      .all()
      .map((f) => f.id),
  );
  const rows = db
    .select({ questionId: answerLibrary.questionId, answer: answerLibrary.answer, status: answerLibrary.status })
    .from(answerLibrary)
    .where(inArray(answerLibrary.questionId, [...questionIds]))
    .all();
  const best = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const prev = best.get(row.questionId);
    if (!prev || (prev.status !== "verified" && row.status === "verified")) best.set(row.questionId, row);
  }
  for (const [questionId, row] of best) {
    const ids = new Set(row.answer.flatMap((s) => s.factIds).filter((id) => verified.has(id)));
    out.set(questionId, ids.size);
  }
  return out;
}

const lower = (s: string) => s.trim().toLowerCase();

/** Whether a question belongs with this job: asked for it, asked at its company, or asked nowhere in particular. */
function fitsJob(q: BankQuestion, job: FocusJob): "job" | "general" | null {
  if (q.jobs.some((j) => j.roleId === job.roleId)) return "job";
  if (job.companyId && q.companyLinks.some((c) => c.id === job.companyId)) return "job";
  if (q.companyLinks.length === 0 && q.jobs.length === 0) return "general";
  return null;
}

interface Scored {
  q: BankQuestion;
  tier: "job" | "general";
  weight: number;
  why: string;
}

/**
 * The questions to practice for a job's next round, best first. Questions
 * asked for the job or at its company come first; general questions (asked at
 * no company) only top the list up, so a drill never mixes companies.
 */
export function focusQuestions(db: AppDatabase, job: FocusJob, steps: readonly StepView[], round: NextRound, now: Date, limit = FOCUS_LIMIT): { questions: FocusQuestion[]; weakest: boolean } {
  const progress = questionProgress(db, now);
  const stats = new Map(db.select().from(questionStats).all().map((s) => [s.questionId, s]));
  const relevance = roleRelevance(db, job.roleId);
  const panel = panelIds(db, steps, round);
  const kind = round.state === "unset" ? null : steps.find((s) => (round.state === "booked" ? s.interview?.id === round.roundId : s.id === round.stepId))?.kind ?? null;
  const kindNames = kind ? [kind.label, ...(kind.aliases ?? [])].map(lower) : [];
  const weakest = round.state === "unset";

  const scored: Scored[] = [];
  for (const q of listQuestions(db)) {
    const tier = fitsJob(q, job);
    if (!tier) continue;
    const s = stats.get(q.id);
    const r = relevance.get(q.id);
    let weight = pickWeight({ questionId: q.id, seenCount: s?.seenCount ?? 0, rollingScore: s?.rollingScore ?? null, dueAt: s?.dueAt ?? null, ...(r === undefined ? {} : { relevance: r }) }, now);
    const reasons: { boost: number; why: string }[] = [];
    const asker = q.askers.find((a) => a.id && panel.has(a.id));
    if (asker) reasons.push({ boost: 3, why: `${asker.name} asked this before` });
    const earlier = q.rounds.filter((x) => x.roleId === job.roleId).sort((a, b) => a.number - b.number)[0];
    if (earlier) reasons.push({ boost: 2, why: `Asked in round ${earlier.number}, ${earlier.name}` });
    // pickWeight already weights by job-description relevance, so this reason adds no boost of its own.
    if (r !== undefined && r >= 2) reasons.push({ boost: 1, why: "Matches the job description" });
    if (kind && q.askedIn.some((a) => kindNames.includes(lower(a)))) reasons.push({ boost: 1.5, why: `Common in a ${kind.label.toLowerCase()}` });
    for (const x of reasons) weight *= x.boost;

    const p = progress.get(q.id);
    let why = reasons[0]?.why;
    if (!why) {
      if (tier === "job" && job.company && q.companyLinks.some((c) => c.id === job.companyId)) why = `Asked at ${job.company}`;
      else if (tier === "job") why = "Asked for this job";
      else why = "A common question for any job";
    }
    if (weakest) {
      // No next round to aim at: the weakest scored answers first, then questions never practiced.
      const last = p?.lastScore ?? null;
      weight = last === null ? 0 : 200 - last;
      if (last !== null) why = `Your last score was ${last}`;
    }
    scored.push({ q, tier, weight, why });
  }

  const order = (a: Scored, b: Scored) => b.weight - a.weight || a.q.text.localeCompare(b.q.text);
  const ranked = [...scored.filter((x) => x.tier === "job").sort(order), ...scored.filter((x) => x.tier === "general").sort(order)].slice(0, limit);
  const factCounts = verifiedFactCounts(
    db,
    ranked.map((x) => x.q.id),
  );
  return {
    weakest,
    questions: ranked.map(({ q, why }) => {
      const p = progress.get(q.id);
      return { id: q.id, text: q.text, category: q.category, why, factCount: factCounts.get(q.id) ?? 0, lastScore: p?.lastScore ?? null, status: p?.status ?? "new" };
    }),
  };
}

/** Everything Home's Up next needs for the picked job, or the job with the soonest interview. */
export function homeFocus(db: AppDatabase, jobs: readonly JobSummary[], picked: string | undefined, today: string, now: Date = new Date()): HomeFocus {
  const open = focusJobs(jobs);
  const job = open.find((j) => j.roleId === picked) ?? open[0] ?? null;
  if (!job) return { jobs: open, job: null, round: null, questions: [], weakest: false };
  const steps = listProcess(db, job.roleId, today);
  const booked = steps.flatMap((s) => (s.state === "scheduled" && s.interview?.date === today ? [s.interview] : []));
  const ends = roundEnds(db, booked);
  const round = nextRoundOf(steps, new Set(booked.filter((b) => hasEnded(ends.get(b.id) ?? null, now)).map((b) => b.id)));
  const { questions, weakest } = focusQuestions(db, job, steps, round, now);
  return { jobs: open, job, round, questions, weakest };
}

/** With no open job: the questions the practice picker favors across the whole bank. */
export function bankUpNext(db: AppDatabase, now: Date = new Date(), limit = FOCUS_LIMIT): FocusQuestion[] {
  const next = upNext(db, limit, now);
  const factCounts = verifiedFactCounts(
    db,
    next.map((q) => q.id),
  );
  return next.map((q) => ({
    id: q.id,
    text: q.text,
    category: q.category,
    why: q.progress.status === "new" ? "Never practiced yet" : q.progress.status === "due" ? "Due for review" : "Low score so far",
    factCount: factCounts.get(q.id) ?? 0,
    lastScore: q.progress.lastScore,
    status: q.progress.status,
  }));
}
