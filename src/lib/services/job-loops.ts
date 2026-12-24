import type { AppDatabase } from "../db/client";
import type { CompanyLook } from "../jobs/company-look";
import { formatDate, formatTime, relativeDay } from "../jobs/calendar";
import { isActiveJob } from "../jobs/open-closed";
import { thankYouHref } from "../links";
import { listQuestions } from "./bank";
import { listGradable, MIN_GRADED_ANSWERS } from "./grading";
import { DUE_MORE_LIMIT, type DueItem } from "./home-due";
import { bankUpNext, homeFocus, type FocusQuestion, type HomeFocus } from "./home-focus";
import { homeLoop, type HomeLoop, type LoopColumn, type LoopInputs, type LoopKey, type LoopStep } from "./home-loop";
import type { CalendarEvent, JobSummary } from "./jobs";
import type { LastAnswerCard } from "./last-answer";
import { questionProgress } from "./overview";
import { listFacts } from "./profile";
import { listSources } from "./sources";

/*
 * The loop for each job, and Home's loop across all of them. Each job's loop
 * is homeLoop in "job" scope (its own work only), so the job page, the rings in
 * Your jobs and Home's cross-job loop all read the same numbers.
 */

/** Everything homeLoop needs apart from the job: read once per page. */
export type LoopBase = Omit<LoopInputs, "focus">;

export function loopBase(db: AppDatabase, lastCard: LastAnswerCard | null, now: Date = new Date()): LoopBase {
  const facts = listFacts(db);
  return {
    progress: questionProgress(db, now),
    hasLinkedIn: listSources(db, ["linkedin"]).length > 0,
    facts: { verified: facts.filter((f) => f.verified).length, total: facts.length },
    curveballs: listQuestions(db).filter((q) => q.category === "curveball").length,
    scored: lastCard ? { attemptId: lastCard.attemptId } : null,
    graded: listGradable(db).filter((g) => g.grades !== null).length,
    minGraded: MIN_GRADED_ANSWERS,
    bankQuestions: [],
  };
}

export interface JobLoop {
  focus: HomeFocus;
  loop: HomeLoop;
}

/** One open job's loop. Null for a closed job or one that doesn't exist. */
export function jobLoop(
  db: AppDatabase,
  jobs: readonly JobSummary[],
  roleId: string,
  base: LoopBase,
  today: string,
  now: Date = new Date(),
): JobLoop | null {
  const focus = homeFocus(db, jobs, roleId, today, now);
  if (focus.job?.roleId !== roleId) return null;
  return { focus, loop: homeLoop(db, { ...base, focus }, today, now, "job") };
}

/** Every open job's loop (not saved ones, which have no process yet), soonest interview first. */
export function jobLoops(db: AppDatabase, jobs: readonly JobSummary[], base: LoopBase, today: string, now: Date = new Date()): JobLoop[] {
  return jobs
    .filter(isActiveJob)
    .flatMap((j) => {
      const l = jobLoop(db, jobs, j.id, base, today, now);
      return l ? [l] : [];
    })
    .sort((a, b) => {
      const ad = a.focus.job?.nextDate ?? null;
      const bd = b.focus.job?.nextDate ?? null;
      if (ad && bd) return ad.localeCompare(bd);
      return ad ? -1 : bd ? 1 : 0;
    });
}

/** The step a job's rings point to: the focus column's next step, else the first column with one. */
export function loopNextStep(loop: HomeLoop): { key: LoopKey; step: LoopStep } | null {
  const focus = loop.columns.find((c) => c.key === loop.focus);
  const col = focus?.next ? focus : loop.columns.find((c) => c.next);
  return col?.next ? { key: col.key, step: col.next } : null;
}

/** Where a step's button goes when it has to be a plain link (a practice step opens the job's loop). */
export function stepHref(step: LoopStep, roleId: string): string {
  return step.action.kind === "link" ? step.action.href : `/jobs/${encodeURIComponent(roleId)}#loop`;
}

/* ---------- Home: the loop across every job ---------- */

/** One row in a cross-job column: the job it belongs to, what to do and when. */
export interface CrossItem {
  key: string;
  company: string;
  look: CompanyLook | null;
  title: string;
  when: string;
  /** Overdue or slipping: shown in red. */
  late: boolean;
  href: string;
  /** The button on the top item. */
  cta: string;
}

export interface CrossColumn {
  key: LoopKey;
  done: number;
  total: number;
  /** "4 to do across 3 jobs". */
  count: string;
  items: CrossItem[];
  /** Rows past the ones shown. */
  more: number;
}

export interface CrossPractice {
  done: number;
  total: number;
  count: string;
  /** The round the questions are for, when a job is open. */
  round: { title: string; when: string; company: string; look: CompanyLook | null; href: string } | null;
  questions: readonly FocusQuestion[];
  /** The drill button, or the column's step when there is nothing to drill. */
  next: LoopStep | null;
  then: string | null;
}

export interface CrossLoop {
  focus: LoopKey;
  prepare: CrossColumn;
  practice: CrossPractice;
  prove: CrossColumn;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "0 of 1 done", worded as the job page's loop words it, with the job count when there are several. */
const doneOf = (done: number, total: number, jobs: number) => (total ? `${done} of ${total} done${jobs > 1 ? ` across ${plural(jobs, "job")}` : ""}` : "Nothing waiting");

const lookOf = (jobs: readonly JobSummary[]) => {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  return (roleId: string) => byId.get(roleId)?.look ?? null;
};

function prepareWhen(l: JobLoop, today: string, jobsById: Map<string, JobSummary>): { when: string; late: boolean } {
  const round = l.focus.round;
  if (round?.state === "booked") return { when: `interview ${relativeDay(today, round.date).toLowerCase()}`, late: false };
  if (round?.state === "unbooked") return { when: `${round.name} ${round.paused ? "paused" : "not booked yet"}`, late: false };
  const job = l.focus.job ? jobsById.get(l.focus.job.roleId) : undefined;
  return { when: job?.lastRound ? `last interview ${formatDate(job.lastRound.date)}` : "no interview booked", late: false };
}

/** A Due across all jobs row, as an item in Home's Prove column. */
export function dueItem(item: DueItem, today: string, look: CompanyLook | null): CrossItem {
  const e: CalendarEvent = item.event;
  const base = `/jobs/${encodeURIComponent(e.roleId)}/interview/${encodeURIComponent(e.id)}`;
  const debrief = `${base}?tab=after#debrief`;
  const company = e.company ?? e.title;
  const ago = relativeDay(today, e.date).toLowerCase();
  if (item.kind === "debrief")
    return { key: `debrief-${e.id}`, company, look, title: `Debrief the ${e.name}`, when: `${ago}, write it while it's fresh`, late: true, href: debrief, cta: "Write the debrief" };
  if (item.kind === "thanks")
    return {
      key: `thanks-${e.id}`,
      company,
      look,
      title: `Thank-you notes for the ${e.name}`,
      when: item.afterDebrief ? "after the debrief" : ago,
      late: false,
      href: item.afterDebrief ? debrief : thankYouHref(e.id),
      cta: item.afterDebrief ? "Write the debrief first" : "Write the notes",
    };
  const n = item.overdue.length || item.dueNow.length;
  const time = formatTime(e.time);
  return {
    key: `prep-${e.id}`,
    company,
    look,
    title: `${plural(n, "prep step")} for the ${e.name}`,
    when: `${item.overdue.length ? "overdue" : "to do now"} · interview ${ago}${time ? ` at ${time}` : ""}`,
    late: item.overdue.length > 0,
    href: `${base}?tab=before#days`,
    cta: "Open the prep",
  };
}

export interface CrossLoopInputs {
  jobs: readonly JobSummary[];
  loops: readonly JobLoop[];
  due: readonly DueItem[];
  /** The general loop (no job), for Practice and Prove when there is nothing job-specific. */
  general: HomeLoop;
  bankNext: readonly FocusQuestion[];
  today: string;
}

/** Home's loop across every job: Prepare by soonest interview, Practice for the next round, Prove from what is due. */
export function crossLoop({ jobs, loops: all, due, general, bankNext, today }: CrossLoopInputs): CrossLoop {
  const look = lookOf(jobs);
  const jobsById = new Map(jobs.map((j) => [j.id, j]));
  // A job wholly on hold asks for nothing until it is resumed.
  const loops = all.filter((l) => {
    const hold = l.focus.job ? jobsById.get(l.focus.job.roleId)?.hold : null;
    return !hold || hold.round !== null;
  });

  const prepItems: CrossItem[] = loops.flatMap((l) => {
    const next = l.loop.columns[0].next;
    const job = l.focus.job;
    if (!next || !job) return [];
    const { when, late } = prepareWhen(l, today, jobsById);
    return [{ key: `prep-${job.roleId}`, company: job.company ?? job.title, look: look(job.roleId), title: next.title, when, late, href: stepHref(next, job.roleId), cta: next.cta }];
  });
  const prepDone = loops.reduce((n, l) => n + l.loop.columns[0].done, 0);
  const prepTotal = loops.reduce((n, l) => n + l.loop.columns[0].total, 0);
  const prepare: CrossColumn = loops.length
    ? { key: "prepare", done: prepDone, total: prepTotal, count: doneOf(prepDone, prepTotal, loops.length), items: prepItems.slice(0, 1 + DUE_MORE_LIMIT), more: Math.max(0, prepItems.length - 1 - DUE_MORE_LIMIT) }
    : generalColumn(general.columns[0]);

  const lead = loops[0];
  const practiceCol: LoopColumn = lead ? lead.loop.columns[1] : general.columns[1];
  const round = lead?.focus.round;
  const leadJob = lead?.focus.job ?? null;
  const practice: CrossPractice = {
    done: practiceCol.done,
    total: practiceCol.total,
    count: practiceCol.total ? `${practiceCol.done} of ${practiceCol.total} done` : "Nothing to practice yet",
    round:
      leadJob && round && round.state !== "unset"
        ? {
            title: `Round ${round.number}: ${round.name}`,
            when:
              round.state === "booked"
                ? `${formatDate(round.date)}${round.time ? ` at ${formatTime(round.time)}` : ""} · ${relativeDay(today, round.date).toLowerCase()}`
                : round.paused
                  ? "paused"
                  : "not booked yet",
            company: leadJob.company ?? leadJob.title,
            look: look(leadJob.roleId),
            href: `/jobs/${encodeURIComponent(leadJob.roleId)}#loop`,
          }
        : null,
    questions: lead ? lead.focus.questions : bankNext,
    next: practiceCol.next,
    then: practiceCol.then,
  };

  const dueItems = due.map((d) => dueItem(d, today, look(d.event.roleId)));
  const proveDone = loops.reduce((n, l) => n + l.loop.columns[2].done, 0);
  const proveTotal = loops.reduce((n, l) => n + l.loop.columns[2].total, 0);
  const prove: CrossColumn = dueItems.length
    ? {
        key: "prove",
        done: proveDone,
        total: Math.max(proveTotal, proveDone + dueItems.length),
        count: doneOf(proveDone, Math.max(proveTotal, proveDone + dueItems.length), loops.length),
        items: dueItems.slice(0, 1 + DUE_MORE_LIMIT),
        more: Math.max(0, dueItems.length - 1 - DUE_MORE_LIMIT),
      }
    : loops.length
      ? jobsProve(loops, look, today, jobsById)
      : generalColumn(general.columns[2]);

  const focus: LoopKey = due.some((d) => d.kind === "debrief")
    ? "prove"
    : round?.state === "booked" && round.date === today
      ? "practice"
      : prepItems.length
        ? "prepare"
        : dueItems.length
          ? "prove"
          : "practice";
  return { focus, prepare, practice, prove };
}

/**
 * Prove when nothing is due: the open jobs' own Prove columns added up, so Home
 * reads the same numbers as each job page instead of the general scoring steps.
 */
function jobsProve(loops: readonly JobLoop[], look: (roleId: string) => CompanyLook | null, today: string, jobsById: Map<string, JobSummary>): CrossColumn {
  const done = loops.reduce((n, l) => n + l.loop.columns[2].done, 0);
  const total = loops.reduce((n, l) => n + l.loop.columns[2].total, 0);
  const items: CrossItem[] = loops.flatMap((l) => {
    const next = l.loop.columns[2].next;
    const job = l.focus.job;
    if (!next || !job) return [];
    const { when } = prepareWhen(l, today, jobsById);
    return [{ key: `prove-${job.roleId}`, company: job.company ?? job.title, look: look(job.roleId), title: next.title, when, late: false, href: stepHref(next, job.roleId), cta: next.cta }];
  });
  return { key: "prove", done, total, count: doneOf(done, total, loops.length), items: items.slice(0, 1 + DUE_MORE_LIMIT), more: Math.max(0, items.length - 1 - DUE_MORE_LIMIT) };
}

/** A column with no job to point at: the general loop's own next step, as one item. */
function generalColumn(col: LoopColumn): CrossColumn {
  const items: CrossItem[] = col.next
    ? [{ key: `${col.key}-general`, company: "", look: null, title: col.next.title, when: col.next.why, late: false, href: col.next.action.kind === "link" ? col.next.action.href : "/practice", cta: col.next.cta }]
    : [];
  return { key: col.key, done: col.done, total: col.total, count: col.total ? `${col.done} of ${col.total} done` : "Nothing waiting", items, more: 0 };
}

/** With no open job, Practice drills the questions the picker favors across the bank. */
export function generalLoop(db: AppDatabase, base: LoopBase, today: string, now: Date = new Date()): { loop: HomeLoop; bankNext: FocusQuestion[] } {
  const bankNext = bankUpNext(db, now);
  const focus: HomeFocus = { jobs: [], job: null, round: null, questions: [], weakest: false };
  return { loop: homeLoop(db, { ...base, focus, bankQuestions: bankNext }, today, now), bankNext };
}
