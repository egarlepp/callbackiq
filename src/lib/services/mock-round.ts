import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import {
  companies,
  DEFAULT_METHODOLOGY,
  hiringSteps,
  interviewRounds,
  roles,
  METHODOLOGIES,
  MOCK_PRESSURES,
  practiceSessions,
  questions,
  type MockPlan,
  type MockRoundPart,
  type QuestionCategory,
  type RoundAgendaPart,
} from "../db/schema";
import { roundKind } from "../jobs/round-catalog";
import { templateOf } from "../jobs/round-playbooks";
import { followUpBudget, type ConversationTurn } from "./mock";
import { bankRoundQuestions, kindEdits, roundState, RoundRequirementsError } from "./round-requirements";

/*
 * A full mock of one round of a job: the round's agenda in order, each part
 * with its questions to expect and a clock, a part with no questions (a case
 * presentation, the introductions) as one spoken turn, and the candidate's
 * questions last. It runs on the mock interview engine (follow-ups, scoring,
 * debrief); the plan only adds the parts, and the debrief judges the round's
 * "What they judge" lines instead of the job's competencies.
 */

export const MAX_ROUND_MOCK_QUESTIONS = 12;
export const CLOSING_PROMPT = "That's all from me. What questions do you have for me?";
const CLOSING_PART = /your questions|questions for (us|them|me)|q ?& ?a|wrap|close/i;

export const startRoundMockSchema = z.object({
  stepId: z.string().uuid(),
  methodology: z.enum(METHODOLOGIES).default(DEFAULT_METHODOLOGY),
  followUps: z.boolean().default(true),
  pressure: z.enum(MOCK_PRESSURES).default("standard"),
});

/** A question of the round, already in the bank. part is its agenda part's index, or null. */
export interface RoundPlanQuestion {
  id: string;
  part: number | null;
}

/** What the round has to plan from. */
export interface RoundPlanInput {
  agenda: readonly RoundAgendaPart[];
  questions: readonly RoundPlanQuestion[];
  /** Minutes the round runs, when known: shares out to parts with no length of their own. */
  minutes: number | null;
}

/** One turn the plan wants: a question from the bank, or a spoken prompt the mock writes for a part. */
export type PlannedTurn = { kind: "question"; id: string } | { kind: "prompt"; text: string; category: QuestionCategory };

export interface PlannedPart {
  name: string;
  minutes: number | null;
  note: string;
  turns: PlannedTurn[];
}

/** The part the round turns on: ranked 1, else the longest, else the first that is not the close. */
export function mainPartIndex(agenda: readonly RoundAgendaPart[]): number {
  if (!agenda.length) return -1;
  const ranked = agenda.findIndex((a) => a.rank === 1);
  if (ranked >= 0) return ranked;
  let best = -1;
  agenda.forEach((a, i) => {
    if (a.minutes && (best < 0 || a.minutes > (agenda[best]?.minutes ?? 0))) best = i;
  });
  if (best >= 0) return best;
  const open = agenda.findIndex((a) => !CLOSING_PART.test(a.name));
  return open >= 0 ? open : 0;
}

/** The words the interviewer says to open a part that has no questions of its own. */
export function partPrompt(part: RoundAgendaPart, first: boolean): string {
  const lead = first ? "Let's start with" : "Let's move on to";
  const what = part.name.replace(/[.:]+$/, "");
  const note = part.note ? ` ${part.note.charAt(0).toUpperCase()}${part.note.slice(1).replace(/\.?$/, ".")}` : "";
  const clock = part.minutes ? ` You have about ${part.minutes} ${part.minutes === 1 ? "minute" : "minutes"}.` : "";
  return `${lead} ${what.charAt(0).toLowerCase()}${what.slice(1)}.${note}${clock} Go ahead whenever you're ready.`;
}

/**
 * Lays the round out as parts. Questions sit in their own part; questions in no
 * part go to the main part. A part with no questions is one spoken turn. The
 * round always ends on the candidate's questions. With no agenda the round is
 * its questions, then that close. Pure: the caller saves prompts to the bank.
 */
export function planRound(input: RoundPlanInput): PlannedPart[] {
  const qs = input.questions.slice(0, MAX_ROUND_MOCK_QUESTIONS);
  const closing: PlannedTurn = { kind: "prompt", text: CLOSING_PROMPT, category: "closing" };
  if (!input.agenda.length) {
    if (!qs.length) return [];
    return [
      { name: "Questions", minutes: input.minutes, note: "", turns: qs.map((q) => ({ kind: "question", id: q.id })) },
      { name: "Your questions", minutes: null, note: "", turns: [closing] },
    ];
  }
  const main = mainPartIndex(input.agenda);
  const inPart = (i: number) => qs.filter((q) => (q.part !== null && q.part < input.agenda.length ? q.part : main) === i);
  const parts = input.agenda.map((a, i): PlannedPart => {
    const own = inPart(i);
    const isClose = CLOSING_PART.test(a.name) && own.length === 0;
    const turns: PlannedTurn[] = own.length
      ? own.map((q) => ({ kind: "question", id: q.id }))
      : [isClose ? closing : { kind: "prompt", text: partPrompt(a, i === 0), category: i === 0 ? "motivation" : "situational" }];
    return { name: a.name, minutes: a.minutes, note: a.note, turns };
  });
  if (!parts.some((p) => p.turns.some((t) => t.kind === "prompt" && t.category === "closing"))) {
    parts.push({ name: "Your questions", minutes: null, note: "", turns: [closing] });
  }
  // Parts with no length share what is left of the round's minutes.
  const known = parts.reduce((n, p) => n + (p.minutes ?? 0), 0);
  const open = parts.filter((p) => !p.minutes && !p.turns.some((t) => t.kind === "prompt" && t.category === "closing"));
  if (input.minutes && open.length && input.minutes > known) {
    const share = Math.max(1, Math.floor((input.minutes - known) / open.length));
    for (const p of open) p.minutes = share;
  }
  return parts;
}

/** Seconds one answer may take: its part's minutes shared across the part's turns; null when the part has no length. */
export function turnBudgetSeconds(part: Pick<MockRoundPart, "minutes" | "questionIds">): number | null {
  if (!part.minutes || !part.questionIds.length) return null;
  return Math.max(30, Math.round((part.minutes * 60) / part.questionIds.length));
}

/** Starts a full mock of one round. Its questions to expect are added to the bank first, marked as expected. */
export function startRoundMock(db: AppDatabase, input: z.input<typeof startRoundMockSchema>): string {
  const data = startRoundMockSchema.parse(input);
  bankRoundQuestions(db, data.stepId);
  const step = db.select().from(hiringSteps).where(eq(hiringSteps.id, data.stepId)).get();
  if (!step) throw new RoundRequirementsError("That round no longer exists. Reload the page.");
  const kind = roundKind(step.kind);
  const state = roundState(kind, step.requirements, kindEdits(db));
  const planQuestions = state.questions.flatMap((q) => (q.bankId ? [{ id: q.bankId, part: q.part }] : []));
  const parts = planRound({ agenda: state.agenda, questions: planQuestions, minutes: step.minutes ?? state.agendaMinutes });
  const real = parts.flatMap((p) => p.turns).filter((t) => t.kind === "question").length;
  if (parts.flatMap((p) => p.turns).length < 2)
    throw new RoundRequirementsError("This round has no questions to expect and no agenda yet. Add a few questions to expect, or its parts, then run the mock.");

  return db.transaction((tx) => {
    const promptIds: string[] = [];
    const saved: MockRoundPart[] = parts.map((p) => ({
      name: p.name,
      minutes: p.minutes,
      note: p.note,
      questionIds: p.turns.map((t) => {
        if (t.kind === "question") return t.id;
        // Written for this mock only: hidden from the bank like a follow-up.
        const id = tx
          .insert(questions)
          .values({ text: t.text, category: t.category, isSynthetic: true, mockFollowUp: true })
          .returning({ id: questions.id })
          .get().id;
        promptIds.push(id);
        return id;
      }),
    }));
    const plan: MockPlan = {
      questionIds: saved.flatMap((p) => p.questionIds),
      maxFollowUps: data.followUps ? followUpBudget(Math.max(real, 2), data.pressure) : 0,
      pressure: data.pressure,
      round: {
        stepId: step.id,
        name: step.name,
        kind: kind?.label ?? null,
        template: templateOf(kind),
        who: step.who,
        minutes: step.minutes ?? state.agendaMinutes,
        judged: state.playbook.judged.slice(0, 12),
        tests: state.tests ?? kind?.tests ?? null,
        parts: saved,
        promptIds,
      },
    };
    return tx
      .insert(practiceSessions)
      .values({ mode: "mock", methodology: data.methodology, roleId: step.roleId, filters: {}, plan })
      .returning({ id: practiceSessions.id })
      .get().id;
  });
}

/** Where a question sits in the round: its part and the clock for one answer. */
export function partOfQuestion(plan: MockPlan, questionId: string): { index: number; part: MockRoundPart; budgetSeconds: number | null } | null {
  const parts = plan.round?.parts ?? [];
  const index = parts.findIndex((p) => p.questionIds.includes(questionId));
  const part = parts[index];
  return part ? { index, part, budgetSeconds: turnBudgetSeconds(part) } : null;
}

export interface PartTime {
  name: string;
  /** Minutes the round gives it, or null. */
  minutes: number | null;
  /** Seconds spoken in it, follow-ups included; null when no answer in it was timed. */
  spokenSeconds: number | null;
  /** The part's own turns answered; follow-ups count toward the time only. */
  answered: number;
  turns: number;
}

/** Time spoken per part against its minutes, from the answers' own timings. */
export function partTimes(plan: MockPlan, turns: readonly ConversationTurn[]): PartTime[] {
  const parts = plan.round?.parts ?? [];
  const partOf = new Map<string, number>();
  parts.forEach((p, i) => p.questionIds.forEach((id) => partOf.set(id, i)));
  // A follow-up belongs to the part of the answer it probes.
  let current = -1;
  const byPart = parts.map(() => ({ seconds: 0, timed: 0, answered: 0 }));
  for (const t of turns) {
    if (!t.isFollowUp) current = partOf.get(t.questionId) ?? current;
    const slot = byPart[current];
    if (!slot || t.status === "skipped" || t.status === "pending") continue;
    if (!t.isFollowUp) slot.answered += 1;
    if (t.durationSeconds) {
      slot.seconds += t.durationSeconds;
      slot.timed += 1;
    }
  }
  return parts.map((p, i) => ({
    name: p.name,
    minutes: p.minutes,
    spokenSeconds: byPart[i]?.timed ? Math.round(byPart[i]?.seconds ?? 0) : null,
    answered: byPart[i]?.answered ?? 0,
    turns: p.questionIds.length,
  }));
}

export interface MockableRound {
  stepId: string;
  roleId: string;
  name: string;
  job: string;
  /** The interview's date when the round is booked, as YYYY-MM-DD. */
  date: string | null;
  questions: number;
  parts: number;
}

/** Rounds still ahead with questions to expect or an agenda, soonest booked first, for the Mock interview page. */
export function roundsToMock(db: AppDatabase): MockableRound[] {
  const rows = db
    .select({ step: hiringSteps, title: roles.title, company: companies.name, date: interviewRounds.date })
    .from(hiringSteps)
    .innerJoin(roles, eq(hiringSteps.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .leftJoin(interviewRounds, eq(hiringSteps.interviewRoundId, interviewRounds.id))
    .where(eq(hiringSteps.status, "planned"))
    .orderBy(asc(hiringSteps.roleId), asc(hiringSteps.position))
    .all();
  return rows
    .flatMap(({ step, title, company, date }) => {
      const r = step.requirements;
      const questionsN = r?.questions?.length ?? 0;
      const partsN = r?.agenda?.length ?? 0;
      if (!questionsN && !partsN) return [];
      return [{ stepId: step.id, roleId: step.roleId, name: step.name, job: company ? `${title} at ${company}` : title, date: date ?? null, questions: questionsN, parts: partsN }];
    })
    .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
}
