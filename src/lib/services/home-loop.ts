import type { AppDatabase } from "../db/client";
import { relativeDay } from "../jobs/calendar";
import { interviewHref, stepHref } from "../links";
import { hasEnded, roundEnds } from "./finished-interviews";
import { listProcess, type StepView } from "./hiring-process";
import type { HomeFocus } from "./home-focus";
import { calendarEvents } from "./jobs";
import type { questionProgress } from "./overview";
import { interviewReadiness, type ReadinessCheck } from "./readiness";

/*
 * The "Prepare. Practice. Prove." loop for one job. Each column counts what is
 * done, offers the one next step and a "Then" line, and folds finished items
 * into one line. The stage (before the round, the day of it, after it) decides
 * which column to focus on now.
 *
 * Scope "general" (no job open, Home) also counts the profile and scoring
 * steps every job shares. Scope "job" (the job page, Home's per-job rings and
 * cross-job loop) counts only this job's own work, so one job's rings never
 * fill or empty because of another's.
 */

export type LoopScope = "general" | "job";

export type LoopStage = "before" | "day-of" | "after";
export type LoopKey = "prepare" | "practice" | "prove";

/** A button: a link, or a practice session started with these form fields. */
export type LoopAction =
  | { kind: "link"; href: string }
  | { kind: "practice"; fields: [string, string][] };

export interface LoopStep {
  title: string;
  why: string;
  cta: string;
  action: LoopAction;
}

export interface LoopColumn {
  key: LoopKey;
  done: number;
  total: number;
  /** The one next step, or null when the column is finished. */
  next: LoopStep | null;
  /** The step after it, in a few words. */
  then: string | null;
  /** Labels of what is done, folded into one line. */
  finished: string[];
}

export interface HomeLoop {
  /** Null when no job is open: the loop shows general steps and no stage. */
  stage: LoopStage | null;
  /** "Following Fernbrook: Panel round, tomorrow." */
  following: string | null;
  focus: LoopKey;
  columns: [LoopColumn, LoopColumn, LoopColumn];
}

/** Facts from elsewhere on Home, passed in so the loop doesn't read them twice. */
export interface LoopInputs {
  focus: HomeFocus;
  progress: ReturnType<typeof questionProgress>;
  hasLinkedIn: boolean;
  facts: { verified: number; total: number };
  curveballs: number;
  scored: { attemptId: string } | null;
  graded: number;
  minGraded: number;
  /** Practice questions for Home when no job is open. */
  bankQuestions: readonly { id: string }[];
}

interface Item {
  label: string;
  done: boolean;
  step: LoopStep;
}

const link = (href: string): LoopAction => ({ kind: "link", href });
const drill = (ids: readonly string[]): LoopAction => ({
  kind: "practice",
  fields: ids.map((id): [string, string] => ["questions", id]),
});

/** Counts, the first open item as the next step, the second as "Then". */
function column(
  key: LoopKey,
  items: readonly Item[],
  fallback: LoopStep | null = null,
): LoopColumn {
  const open = items.filter((i) => !i.done);
  const [first, second] = open;
  return {
    key,
    done: items.length - open.length,
    total: items.length,
    next: first?.step ?? fallback,
    then: second
      ? second.step.title
      : first && fallback
        ? fallback.title
        : null,
    finished: items.filter((i) => i.done).map((i) => i.label),
  };
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** Prepare for a booked round: the readiness checks other than practice, least done first. */
function prepareBooked(
  db: AppDatabase,
  inputs: LoopInputs,
  roundId: string,
  date: string,
  today: string,
): Item[] | null {
  const event = calendarEvents(db, date, date).find((e) => e.id === roundId);
  if (!event) return null;
  const readiness = interviewReadiness(db, event, today, inputs.progress);
  const checks = readiness.checks.filter((c) => c.key !== "practiced");
  const why: Record<ReadinessCheck["key"], string> = {
    sheet: "One page with the panel, likely questions and your proof points.",
    people: "Profiles shape the likely questions for each interviewer.",
    practiced: "",
    ask: "Have your own questions ready for the end of each conversation.",
    cv: "So your answers match the CV they have in front of them.",
  };
  const done: Record<ReadinessCheck["key"], string> = {
    sheet: "Cheat sheet built",
    people: "Interviewer profiles added",
    practiced: "",
    ask: "Questions to ask picked",
    cv: "CV picked",
  };
  // Least done first, as the readiness check picks its next gap.
  const ordered = [...checks].sort(
    (a, b) => Number(a.value >= 1) - Number(b.value >= 1) || a.value - b.value,
  );
  return ordered.map((c) => ({
    label: done[c.key],
    done: c.value >= 1,
    step: {
      title: c.todo || c.label,
      why: why[c.key],
      cta: c.key === "sheet" ? "Build it" : "Open it",
      action: link(c.href),
    },
  }));
}

/** Prepare before a round is booked, or with no job open: the profile the answers cite. */
function prepareGeneral(
  inputs: LoopInputs,
  round: HomeFocus["round"],
  roleId: string | null,
  scope: LoopScope = "general",
): Item[] {
  const items: Item[] = [];
  if (roleId && round && round.state !== "booked") {
    items.push({
      label: "Next round booked",
      done: false,
      step:
        round.state === "unbooked" && round.paused
          ? {
              title: `${round.name} is paused`,
              why: "Resume it, or book its new date, when the process moves again.",
              cta: "Open the round",
              action: link(stepHref(roleId, round.stepId)),
            }
          : round.state === "unbooked"
          ? {
              title: `Add the date for ${round.name}`,
              why: "Prep and practice switch to it once it's on the calendar.",
              cta: "Add the date",
              action: link(stepHref(roleId, round.stepId)),
            }
          : {
              title: "Add the next interview",
              why: "Add it when you hear about it, and the loop follows it.",
              cta: "Add an interview",
              action: link(`/jobs/interview?job=${encodeURIComponent(roleId)}`),
            },
    });
  }
  if (scope === "job" && roleId) return items;
  items.push({
    label: "LinkedIn export imported",
    done: inputs.hasLinkedIn,
    step: {
      title: "Add your LinkedIn export",
      why: "It seeds the facts your suggested answers cite.",
      cta: "Add it",
      action: link("/profile#linkedin"),
    },
  });
  const allVerified =
    inputs.facts.total > 0 && inputs.facts.verified === inputs.facts.total;
  items.push({
    label: "Profile facts verified",
    done: allVerified,
    step: {
      title: inputs.facts.total
        ? `Verify ${plural(inputs.facts.total - inputs.facts.verified, "more fact")}`
        : "Check your profile facts",
      why: inputs.facts.total
        ? `${inputs.facts.verified} of ${inputs.facts.total} verified. Answers only cite facts you verify.`
        : "Suggested answers only cite facts you verify.",
      cta: "Check them",
      action: link("/profile"),
    },
  });
  return items;
}

function practiceColumn(
  inputs: LoopInputs,
  roundName: string | null,
): LoopColumn {
  const qs = inputs.focus.job
    ? inputs.focus.questions
    : inputs.bankQuestions.map((q) => ({
        id: q.id,
        status: inputs.progress.get(q.id)?.status ?? "new",
      }));
  const open = qs.filter((q) => q.status !== "practiced");
  const curveball: LoopStep = inputs.curveballs
    ? {
        title: "Curveball warm-up",
        why: `${plural(inputs.curveballs, "estimation or curveball question")} in your bank.`,
        cta: "Warm up",
        action: { kind: "practice", fields: [["category", "curveball"]] },
      }
    : {
        title: "Add curveball questions",
        why: "None in your bank yet. Estimation and curveball questions keep you sharp.",
        cta: "Open the bank",
        action: link("/questions"),
      };
  if (!qs.length) {
    return {
      key: "practice",
      done: 0,
      total: 0,
      next: {
        title: "Import a transcript first",
        why: "Practice questions come from your interviews and job descriptions.",
        cta: "Import",
        action: link("/import"),
      },
      then: null,
      finished: [],
    };
  }
  const drillStep: LoopStep = {
    title: `Drill ${open.length === qs.length ? `the ${plural(qs.length, "question")}` : `the ${plural(open.length, "question")} left`}`,
    why: roundName
      ? `Picked for ${roundName} from the panel and the format.`
      : "The questions your practice favors right now.",
    cta: "Start the drill",
    action: drill(open.map((q) => q.id)),
  };
  return {
    key: "practice",
    done: qs.length - open.length,
    total: qs.length,
    next: open.length ? drillStep : curveball,
    then: open.length ? curveball.title : null,
    finished:
      open.length < qs.length
        ? [`${plural(qs.length - open.length, "question")} practiced`]
        : [],
  };
}

/** The job's interviews that are over, from its hiring process, oldest first. */
function finishedRounds(
  db: AppDatabase,
  steps: readonly StepView[],
  today: string,
  now: Date,
) {
  const held = steps.flatMap((s) =>
    s.state !== "paused" && s.interview && s.interview.date <= today
      ? [{ ...s.interview, name: s.name }]
      : [],
  );
  const ends = roundEnds(
    db,
    held.filter((h) => h.date === today),
  );
  const over = held.filter(
    (h) => h.date < today || hasEnded(ends.get(h.id) ?? null, now),
  );
  return over.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? "").localeCompare(b.time ?? ""),
  );
}

type Finished = ReturnType<typeof finishedRounds>[number];

const debriefItem = (roleId: string, round: Finished): Item => ({
  label: `${round.name} debriefed`,
  done: round.debriefed,
  step: {
    title: `Write the ${round.name} debrief`,
    why: "Write it while it's fresh. It drafts the thank-you notes and sharpens the next round.",
    cta: "Write the debrief",
    action: link(`${interviewHref(roleId, round.id)}?tab=after#debrief`),
  },
});

/** Prove for one job: every round that is over gets debriefed, newest first. */
function proveJob(rounds: readonly Finished[], roleId: string): LoopColumn {
  return column("prove", [...rounds].reverse().map((r) => debriefItem(roleId, r)));
}

function proveColumn(
  inputs: LoopInputs,
  finished: Finished | null,
  roleId: string | null,
): LoopColumn {
  const items: Item[] = [];
  if (finished && roleId) items.push(debriefItem(roleId, finished));
  items.push({
    label: "First answer scored",
    done: inputs.scored !== null,
    step: {
      title: "Score your first answer",
      why: "Answer one question out loud and get it scored against its rubric.",
      cta: "Answer one out loud",
      action: link("/practice"),
    },
  });
  const left = Math.max(0, inputs.minGraded - inputs.graded);
  items.push({
    label: "Agreement check unlocked",
    done: left === 0,
    step: {
      title: `Grade ${plural(left, "more answer")}`,
      why: "Your own grades unlock the check of how closely the scorer agrees with you.",
      cta: "Grade answers",
      action: link("/grading"),
    },
  });
  const review: LoopStep | null = inputs.scored
    ? {
        title: "Review your last feedback",
        why: "Nothing else is waiting here. Your last scored answer has the fix to make next.",
        cta: "See feedback",
        action: link(`/practice/attempts/${inputs.scored.attemptId}`),
      }
    : null;
  return column("prove", items, items.every((i) => i.done) ? review : null);
}

function followingLine(
  focus: HomeFocus,
  stage: LoopStage,
  finished: Finished | null,
  today: string,
): string | null {
  const job = focus.job;
  if (!job) return null;
  const who = job.company ?? job.title;
  if (stage === "after" && finished)
    return `Following ${who}: ${finished.name}, ${relativeDay(today, finished.date).toLowerCase()}.`;
  const round = focus.round;
  if (round?.state === "booked")
    return `Following ${who}: ${round.name}, ${relativeDay(today, round.date).toLowerCase()}.`;
  if (round?.state === "unbooked")
    return `Following ${who}: ${round.name}, not booked yet.`;
  return `Following ${who}: next round not set.`;
}

export function homeLoop(
  db: AppDatabase,
  inputs: LoopInputs,
  today: string,
  now: Date = new Date(),
  scope: LoopScope = "general",
): HomeLoop {
  const { focus } = inputs;
  const job = focus.job;
  if (!job) {
    const prepare = column("prepare", prepareGeneral(inputs, null, null), {
      title: "Import your next interview",
      why: "A transcript or your notes, as text, Markdown, Word or PDF.",
      cta: "Import",
      action: link("/import"),
    });
    const practice = practiceColumn(inputs, null);
    const prove = proveColumn(inputs, null, null);
    const focusKey: LoopKey =
      prepare.next && prepare.done < prepare.total
        ? "prepare"
        : practice.done < practice.total
          ? "practice"
          : "prove";
    return {
      stage: null,
      following: null,
      focus: focusKey,
      columns: [prepare, practice, prove],
    };
  }

  const steps = listProcess(db, job.roleId, today);
  const rounds = finishedRounds(db, steps, today, now);
  const finished = rounds.at(-1) ?? null;
  const round = focus.round;
  const booked = round?.state === "booked" ? round : null;
  const stage: LoopStage =
    finished && !finished.debriefed
      ? "after"
      : booked && booked.date === today
        ? "day-of"
        : "before";

  const prepItems =
    (booked && prepareBooked(db, inputs, booked.roundId, booked.date, today)) ||
    prepareGeneral(inputs, round, job.roleId, scope);
  const prepare = column("prepare", prepItems);
  const practice = practiceColumn(
    inputs,
    round && round.state !== "unset" ? round.name : null,
  );
  const prove =
    scope === "job"
      ? proveJob(rounds, job.roleId)
      : proveColumn(inputs, finished, job.roleId);

  const focusKey: LoopKey =
    stage === "after"
      ? "prove"
      : stage === "day-of"
        ? "practice"
        : prepare.done < prepare.total
          ? "prepare"
          : "practice";
  return {
    stage,
    following: followingLine(focus, stage, finished, today),
    focus: focusKey,
    columns: [prepare, practice, prove],
  };
}
