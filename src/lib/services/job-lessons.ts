import { and, eq, inArray } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import { debriefLessonPoints, type DebriefPointDecision, interviewRounds, type LessonFinding, lessons, sourceDocuments } from "../db/schema";
import { cellFor, debriefPoints, type FocusCandidate, type FocusPick, type LessonCell, meanPercent, pickFocus, pointKey } from "../jobs/job-lessons";
import { currentRoundId } from "../jobs/round-phase";
import type { RoundKind } from "../jobs/round-catalog";
import { type StepView } from "./hiring-process";
import { isScored, type Lesson, lessonSchema, listLessons, MAX_LESSONS } from "./lessons";
import { rateOf, roundLessonCheck, scoreRoundLessons } from "./lesson-score";

/*
 * The job page's Lessons tab: the shared lessons learned read against this
 * job's own rounds. Each done round's lesson check (run from the interview
 * page, or all at once here) gives a cell per lesson; the next round gets
 * the lessons to focus on; the debriefs' "do better" points wait in an inbox
 * until each is made a lesson, matched to one, or kept for this job only.
 */

export interface LessonRound {
  stepId: string;
  number: number;
  name: string;
  /** The booked interview, when there is one. */
  interviewId: string | null;
  done: boolean;
  /** Checked against the lessons, and the check is still current. */
  checked: boolean;
  /** Checked, but the transcript or the lessons changed since. */
  stale: boolean;
  /** Done with a labeled transcript, so Check all rounds would check it now. */
  needsCheck: boolean;
  /** Lessons followed in this round, 0 to 100; null when not checked or nothing came up. */
  percent: number | null;
}

export interface LessonRow {
  id: string;
  title: string;
  text: string;
  scored: boolean;
  reminder: boolean;
  /** Where it came from: an imported document's title, or "<round> debrief". Null when added by hand. */
  source: string | null;
  /** Added from one of this job's debriefs. */
  learnedHere: boolean;
  /** One cell per round, in the order of `rounds`. */
  cells: { stepId: string; cell: LessonCell; kept: number; applicable: number; finding: LessonFinding | null; summary: string }[];
  /** Average across this job's checked rounds it came up in, 0 to 100. */
  percent: number | null;
}

export interface FocusItem extends FocusPick {
  title: string;
  text: string;
  keptWhen: string;
}

export interface InboxPoint {
  roundId: string;
  roundName: string;
  key: string;
  text: string;
}

export interface JobLessons {
  rounds: LessonRound[];
  lessons: LessonRow[];
  /** How many lessons have scoring on. */
  scoredCount: number;
  /** The round the focus is for: the round the job is on now, when it is still ahead. */
  next: { stepId: string; name: string; kind: RoundKind | null; interviewId: string | null } | null;
  focus: FocusItem[];
  inbox: InboxPoint[];
  /** Points kept for this job only. */
  jobOnly: InboxPoint[];
  metrics: {
    /** Average of the checked rounds' scores. */
    followed: number | null;
    checkedRounds: number;
    /** First and latest checked round, when there are two. */
    trend: { from: number; to: number; fromName: string; toName: string } | null;
    /** The lesson missed in the most rounds, then kept least. */
    missedMost: { title: string; rounds: number } | null;
  };
}

function sourceLabels(db: AppDatabase, all: readonly Lesson[]): Map<string, string> {
  const docIds = [...new Set(all.flatMap((l) => (l.sourceDocId ? [l.sourceDocId] : [])))];
  const roundIds = [...new Set(all.flatMap((l) => (l.sourceRoundId ? [l.sourceRoundId] : [])))];
  const docs = docIds.length ? db.select({ id: sourceDocuments.id, title: sourceDocuments.title }).from(sourceDocuments).where(inArray(sourceDocuments.id, docIds)).all() : [];
  const rounds = roundIds.length ? db.select({ id: interviewRounds.id, name: interviewRounds.name }).from(interviewRounds).where(inArray(interviewRounds.id, roundIds)).all() : [];
  return new Map([...docs.map((d) => [d.id, d.title] as const), ...rounds.map((r) => [r.id, `${r.name} debrief`] as const)]);
}

/** The Lessons tab for one job. `process` is the job's hiring steps (listProcess). */
export function jobLessons(db: AppDatabase, process: readonly StepView[]): JobLessons {
  const all = listLessons(db);
  const labels = sourceLabels(db, all);
  const steps = process.filter((s) => s.state !== "skipped");
  const checks = new Map(steps.flatMap((s) => (s.interview && s.state === "done" ? [[s.id, roundLessonCheck(db, s.interview.id)] as const] : [])));
  const jobRoundIds = new Set(steps.flatMap((s) => (s.interview ? [s.interview.id] : [])));

  const rounds: LessonRound[] = steps.map((s) => {
    const c = checks.get(s.id);
    const stale = Boolean(c?.check && (c.outdated || c.lessonsChanged));
    return {
      stepId: s.id,
      number: s.number,
      name: s.name,
      interviewId: s.interview?.id ?? null,
      done: s.state === "done",
      // A round showing only counted lessons is still to check when the model has lessons to judge.
      checked: Boolean(c?.check) && !stale && Boolean(c?.aiChecked || !c?.aiLessons),
      stale,
      needsCheck: Boolean(c && c.docId && c.aiLessons > 0 && (!c.aiChecked || stale)),
      percent: c?.followed?.percent ?? null,
    };
  });

  const rows: LessonRow[] = all.map((l) => {
    const reminder = l.checkKind === "reminder";
    const cells = steps.map((s) => {
      const result = checks.get(s.id)?.check?.results.find((r) => r.lessonId === l.id);
      return {
        stepId: s.id,
        cell: cellFor(result, { upcoming: s.state !== "done", reminder }),
        kept: result?.kept ?? 0,
        applicable: result?.applicable ?? 0,
        finding: result?.missed[0] ?? result?.best ?? null,
        summary: result?.summary ?? "",
      };
    });
    const rates = cells.flatMap((c) => (c.applicable > 0 ? [c.kept / c.applicable] : []));
    const source = (l.sourceRoundId && labels.get(l.sourceRoundId)) || (l.sourceDocId && labels.get(l.sourceDocId)) || null;
    return {
      id: l.id,
      title: l.title,
      text: l.text,
      scored: isScored(l),
      reminder,
      source,
      learnedHere: Boolean(l.sourceRoundId && jobRoundIds.has(l.sourceRoundId)),
      cells,
      percent: meanPercent(rates),
    };
  });

  const order = new Map(steps.map((s, i) => [s.id, i]));
  const candidates: FocusCandidate[] = all
    .filter((l) => l.checkKind !== "reminder")
    .map((l) => ({
      lessonId: l.id,
      fromDebrief: Boolean(l.sourceRoundId && jobRoundIds.has(l.sourceRoundId)),
      rounds: steps.flatMap((s) => {
        const r = checks.get(s.id)?.check?.results.find((x) => x.lessonId === l.id);
        const rate = r ? rateOf(r) : null;
        return r && rate !== null ? [{ roundName: s.name, order: order.get(s.id) ?? 0, rate, finding: r.missed.at(-1) ?? null }] : [];
      }),
    }));
  const currentId = currentRoundId(process);
  const current = process.find((s) => s.id === currentId && s.state !== "done" && s.state !== "skipped") ?? null;
  const byId = new Map(all.map((l) => [l.id, l]));
  const focus: FocusItem[] = current
    ? pickFocus(candidates).flatMap((p) => {
        const l = byId.get(p.lessonId);
        return l ? [{ ...p, title: l.title, text: l.text, keptWhen: l.keptWhen }] : [];
      })
    : [];

  // Debrief points, minus the ones already decided and the ones that already are a lesson word for word.
  const doneRounds = steps.filter((s) => s.interview && s.state === "done");
  const ids = doneRounds.map((s) => s.interview?.id ?? "");
  const debriefs = ids.length ? db.select({ id: interviewRounds.id, debrief: interviewRounds.debrief }).from(interviewRounds).where(inArray(interviewRounds.id, ids)).all() : [];
  const decisions = ids.length ? db.select().from(debriefLessonPoints).where(inArray(debriefLessonPoints.roundId, ids)).all() : [];
  const decided = new Map(decisions.map((d) => [`${d.roundId}\u0000${d.pointKey}`, d.decision]));
  const lessonKeys = new Set(all.map((l) => pointKey(l.title)));
  const inbox: InboxPoint[] = [];
  const jobOnly: InboxPoint[] = [];
  for (const s of doneRounds) {
    const roundId = s.interview?.id ?? "";
    const d = debriefs.find((x) => x.id === roundId)?.debrief;
    for (const text of debriefPoints(d?.improve)) {
      const key = pointKey(text);
      const decision = decided.get(`${roundId}\u0000${key}`);
      const point = { roundId, roundName: s.name, key, text };
      if (decision === "job_only") jobOnly.push(point);
      else if (!decision && !lessonKeys.has(key)) inbox.push(point);
    }
  }

  const checked = rounds.filter((r) => r.checked || r.stale).filter((r) => r.percent !== null);
  const first = checked[0];
  const last = checked.at(-1);
  const missed = rows
    .map((r) => ({ title: r.title, rounds: r.cells.filter((c) => c.cell === "missed" || c.cell === "partial").length, percent: r.percent ?? 100 }))
    .filter((r) => r.rounds > 0)
    .sort((a, b) => b.rounds - a.rounds || a.percent - b.percent)[0];

  return {
    rounds,
    lessons: rows,
    scoredCount: all.filter(isScored).length,
    next: current ? { stepId: current.id, name: current.name, kind: current.kind, interviewId: current.interview?.id ?? null } : null,
    focus,
    inbox,
    jobOnly,
    metrics: {
      followed: checked.length ? Math.round(checked.reduce((n, r) => n + (r.percent ?? 0), 0) / checked.length) : null,
      checkedRounds: checked.length,
      trend: first && last && first !== last ? { from: first.percent ?? 0, to: last.percent ?? 0, fromName: first.name, toName: last.name } : null,
      missedMost: missed ? { title: missed.title, rounds: missed.rounds } : null,
    },
  };
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** The interview must belong to the job, and the point must still be in its debrief. */
function debriefPoint(db: AppDatabase, roleId: string, roundId: string, key: string): string {
  const round = db.select({ roleId: interviewRounds.roleId, debrief: interviewRounds.debrief }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round || round.roleId !== roleId) throw new Error("That interview is not part of this job.");
  const text = debriefPoints(round.debrief?.improve).find((p) => pointKey(p) === key);
  if (!text) throw new Error("That point is no longer in the debrief.");
  return text;
}

function decide(db: AppDatabase, roundId: string, key: string, decision: DebriefPointDecision, lessonId: string | null): void {
  db.insert(debriefLessonPoints)
    .values({ roundId, pointKey: key, decision, lessonId })
    .onConflictDoUpdate({ target: [debriefLessonPoints.roundId, debriefLessonPoints.pointKey], set: { decision, lessonId } })
    .run();
}

/** Makes a debrief point a lesson, remembering the interview it came from. Returns the lesson's id. */
export function addLessonFromDebrief(db: AppDatabase, roleId: string, roundId: string, key: string): string {
  const text = debriefPoint(db, roleId, roundId, key);
  const valid = lessonSchema.parse({ title: text });
  return db.transaction((tx) => {
    if (tx.select({ id: lessons.id }).from(lessons).all().length >= MAX_LESSONS) throw new Error(`You can keep up to ${MAX_LESSONS} lessons.`);
    const id = tx.insert(lessons).values({ ...valid, sourceRoundId: roundId }).returning({ id: lessons.id }).get().id;
    tx.insert(debriefLessonPoints)
      .values({ roundId, pointKey: key, decision: "added", lessonId: id })
      .onConflictDoUpdate({ target: [debriefLessonPoints.roundId, debriefLessonPoints.pointKey], set: { decision: "added", lessonId: id } })
      .run();
    return id;
  });
}

/** Marks a debrief point as already covered by an existing lesson. */
export function matchDebriefPoint(db: AppDatabase, roleId: string, roundId: string, key: string, lessonId: string): void {
  debriefPoint(db, roleId, roundId, key);
  if (!db.select({ id: lessons.id }).from(lessons).where(eq(lessons.id, lessonId)).get()) throw new Error("That lesson no longer exists.");
  decide(db, roundId, key, "same", lessonId);
}

/** Keeps a debrief point for this job only: it leaves the inbox and never becomes a lesson. */
export function keepDebriefPointForJob(db: AppDatabase, roleId: string, roundId: string, key: string): void {
  debriefPoint(db, roleId, roundId, key);
  decide(db, roundId, key, "job_only", null);
}

/** Puts a point kept for this job only back in the inbox. */
export function reopenDebriefPoint(db: AppDatabase, roleId: string, roundId: string, key: string): void {
  debriefPoint(db, roleId, roundId, key);
  db.delete(debriefLessonPoints)
    .where(and(eq(debriefLessonPoints.roundId, roundId), eq(debriefLessonPoints.pointKey, key)))
    .run();
}

/**
 * Checks every done round of the job that has a labeled transcript and no
 * current check: never checked, or the transcript or the lessons changed
 * since. A round whose check is still current is skipped. One round failing
 * does not stop the others. Returns how many were checked and how many failed.
 */
export async function checkJobRounds(db: AppDatabase, client: ClaudeClient, process: readonly StepView[]): Promise<{ checked: number; failed: number; skipped: number }> {
  const view = jobLessons(db, process);
  const todo = view.rounds.filter((r) => r.needsCheck && r.interviewId);
  let checked = 0;
  let failed = 0;
  for (const r of todo) {
    try {
      await scoreRoundLessons(db, client, r.interviewId as string);
      checked++;
    } catch {
      failed++;
    }
  }
  return { checked, failed, skipped: view.rounds.filter((r) => r.done && !r.needsCheck).length };
}
