import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { appSettings, cheatSheets, hiringSteps, interviewRounds, practiceSessions, prepItems, researchBriefs, roles } from "../db/schema";
import { daysBetween, localIsoDate } from "../jobs/calendar";
import {
  cleanKindSteps,
  interviewIsClose,
  kindStepKey,
  lineStepKey,
  MAX_KIND_EXTRA_STEPS,
  MAX_STEP_OFFSET,
  MAX_STEP_TITLE_CHARS,
  MIN_STEP_OFFSET,
  prepPlan,
  type AutoCheck,
  type KindStepSettings,
  type PrepPlan,
  type PrepStepView,
  type RoundPrepInput,
  type StoredPrepItem,
} from "../jobs/prep";
import { isRoundKindKey, roundKind } from "../jobs/round-catalog";
import { templateOf } from "../jobs/round-playbooks";
import { JobError } from "./jobs";
import { editRoundLine, kindEdits, roundDocuments, roundState, setPrepDone as setRoundLineDone } from "./round-requirements";

/*
 * The prep steps of one interview. The list is built on read
 * (src/lib/jobs/prep.ts) from the round the interview was booked as: its
 * kind's prep lines, or its documents' once they were read, plus a short set
 * every round gets. What the user changes on one round (words, day, order,
 * taken off, added) is kept in prep_items; what they save for every round of a
 * kind is kept in app settings.
 */

/** Practice or a mock counts towards an interview if it happened in the 30 days up to it. */
const PREP_WINDOW_DAYS = 30;
const KIND_STEPS_KEY = "round.steps";

function roundRow(db: AppDatabase, roundId: string) {
  const round = db.select().from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) throw new JobError("ROUND_NOT_FOUND");
  return round;
}

/** The steps saved for every round of a kind, by kind key. */
export function kindStepSettings(db: AppDatabase): Map<string, KindStepSettings> {
  const raw = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KIND_STEPS_KEY)).get()?.value;
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const out = new Map<string, KindStepSettings>();
  if (!parsed || typeof parsed !== "object") return out;
  for (const [kind, value] of Object.entries(parsed as Record<string, unknown>)) {
    const clean = cleanKindSteps(value);
    if (clean && isRoundKindKey(kind)) out.set(kind, clean);
  }
  return out;
}

function writeKindSteps(db: AppDatabase, all: ReadonlyMap<string, KindStepSettings>): void {
  const value = JSON.stringify(Object.fromEntries(all));
  db.insert(appSettings).values({ key: KIND_STEPS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } }).run();
}

/** Forgets the steps saved for every round of a kind; its rounds go back to the typical steps. */
export function resetKindSteps(db: AppDatabase, kindKey: string): void {
  const all = kindStepSettings(db);
  if (all.delete(kindKey)) writeKindSteps(db, all);
}

/** The round an interview was booked as, for its prep steps. */
export interface PrepRoundInfo {
  /** Hiring step id. */
  stepId: string;
  kindKey: string | null;
  kindName: string | null;
  /** The round has documents the AI can read. */
  documents: number;
  /** When its documents were last read. */
  adaptedAt: string | null;
  /** Steps are saved for every round of this kind. */
  kindSaved: boolean;
}

export interface RoundPrepPlan extends PrepPlan {
  round: PrepRoundInfo | null;
  /** The interview's date and the day the plan was read for: the board's columns count between them. */
  roundDate: string;
  today: string;
}

interface Loaded {
  interview: ReturnType<typeof roundRow>;
  stored: StoredPrepItem[];
  auto: Set<AutoCheck>;
  roundInput: RoundPrepInput | null;
  kind: KindStepSettings | null;
  info: PrepRoundInfo | null;
  laterRound: boolean;
}

function load(db: AppDatabase, roundId: string): Loaded {
  const interview = roundRow(db, roundId);
  const role = db.select({ analyzedAt: roles.analyzedAt, companyId: roles.companyId, cvDocId: roles.cvDocId }).from(roles).where(eq(roles.id, interview.roleId)).get();
  const auto = new Set<AutoCheck>();
  if (role?.analyzedAt) auto.add("analyzed");
  if (role?.cvDocId) auto.add("cv");
  if (role?.companyId && db.select({ id: researchBriefs.id }).from(researchBriefs).where(eq(researchBriefs.companyId, role.companyId)).get()) {
    auto.add("research");
  }
  const inWindow = (d: Date) => {
    const n = daysBetween(localIsoDate(d), interview.date);
    return n >= 0 && n <= PREP_WINDOW_DAYS;
  };
  for (const s of db
    .select({ mode: practiceSessions.mode, startedAt: practiceSessions.startedAt, endedAt: practiceSessions.endedAt })
    .from(practiceSessions)
    .where(eq(practiceSessions.roleId, interview.roleId))
    .all()) {
    if (!inWindow(s.startedAt)) continue;
    if (s.mode === "practice") auto.add("practiced");
    if (s.mode === "mock" && s.endedAt) auto.add("mock");
  }
  if (interview.debriefedAt) auto.add("debriefed");
  // A cheat sheet for this interview, or one attached to the round it was booked as.
  const step = db
    .select({ id: hiringSteps.id, kind: hiringSteps.kind, requirements: hiringSteps.requirements })
    .from(hiringSteps)
    .where(eq(hiringSteps.interviewRoundId, roundId))
    .get();
  const sheet = db
    .select({ id: cheatSheets.id })
    .from(cheatSheets)
    .where(step ? or(eq(cheatSheets.roundId, roundId), eq(cheatSheets.hiringStepId, step.id)) : eq(cheatSheets.roundId, roundId))
    .get();
  if (sheet) auto.add("sheet");
  const stored = db.select().from(prepItems).where(eq(prepItems.roundId, roundId)).all();
  // The job-wide steps are counted on the job's first booked interview.
  const laterRound = db
    .select({ id: interviewRounds.id, date: interviewRounds.date, time: interviewRounds.time })
    .from(interviewRounds)
    .where(eq(interviewRounds.roleId, interview.roleId))
    .all()
    .some((r) => r.id !== roundId && (r.date < interview.date || (r.date === interview.date && (r.time ?? "") < (interview.time ?? ""))));
  if (!step) return { interview, stored, auto, roundInput: null, kind: null, info: null, laterRound };
  const kind = roundKind(step.kind);
  const state = roundState(kind, step.requirements, kindEdits(db));
  const saved = kind ? (kindStepSettings(db).get(kind.key) ?? null) : null;
  return {
    interview,
    stored,
    auto,
    laterRound,
    kind: saved,
    roundInput: {
      template: templateOf(kind),
      lines: state.lines.prep.map((l) => ({ text: l.text, origin: l.origin, done: l.done })),
      questions: state.questions.length,
    },
    info: {
      stepId: step.id,
      kindKey: kind?.key ?? null,
      kindName: kind?.label ?? null,
      documents: roundDocuments(db, step.id).length,
      adaptedAt: state.adaptedAt,
      kindSaved: saved !== null,
    },
  };
}

function planOf(l: Loaded, today: string, now?: Date): PrepPlan {
  const clock = now ?? (today === localIsoDate(new Date()) ? new Date() : undefined);
  return prepPlan({
    roundDate: l.interview.date,
    today,
    stored: l.stored,
    auto: l.auto,
    close: interviewIsClose(l.interview.date, l.interview.time, today, clock),
    round: l.roundInput,
    kind: l.kind,
    laterRound: l.laterRound,
  });
}

/**
 * The prep steps for one interview, with the steps taken off and the round
 * behind it. `now` makes the 24-hour overdue rule exact to the hour; without
 * it (or when `today` is not now's date, as in a test), "today or tomorrow"
 * counts as under 24 hours.
 */
export function roundPrepPlan(db: AppDatabase, roundId: string, today: string = localIsoDate(new Date()), now?: Date): RoundPrepPlan {
  const l = load(db, roundId);
  return { ...planOf(l, today, now), round: l.info, roundDate: l.interview.date, today };
}

/** The prep steps on the list for one interview. */
export function roundPrep(db: AppDatabase, roundId: string, today: string = localIsoDate(new Date()), now?: Date): PrepStepView[] {
  return roundPrepPlan(db, roundId, today, now).steps;
}

function findStep(db: AppDatabase, roundId: string, stepId: string): { l: Loaded; plan: PrepPlan; step: PrepStepView; off: boolean } {
  const l = load(db, roundId);
  const plan = planOf(l, localIsoDate(new Date()));
  const on = plan.steps.find((s) => s.id === stepId);
  const step = on ?? plan.off.find((s) => s.id === stepId);
  if (!step) throw new JobError("ROUND_NOT_FOUND");
  return { l, plan, step, off: !on };
}

/** Writes what the user changed about a keyed step on this round, keeping its tick. */
function upsert(db: AppDatabase, roundId: string, key: string, set: Partial<{ title: string | null; offsetDays: number | null; doneAt: Date | null; hidden: boolean | null; position: number | null }>): void {
  db.insert(prepItems)
    .values({ roundId, key, ...set })
    .onConflictDoUpdate({ target: [prepItems.roundId, prepItems.key], set })
    .run();
}

/** Ticks or unticks a step: a built-in or saved one (by key), one of the round's own lines, or a custom one (by id). Returns the job's id. */
export function setPrepDone(db: AppDatabase, roundId: string, stepId: string, done: boolean, now: Date = new Date()): string {
  const { l, step } = findStep(db, roundId, stepId);
  const doneAt = done ? now : null;
  if (step.line !== null) {
    if (!l.info) throw new JobError("ROUND_NOT_FOUND");
    // A round's own line is ticked on the round, so the round's structure and this list agree.
    setRoundLineDone(db, l.info.stepId, step.line, done);
  } else if (step.custom) {
    db.update(prepItems)
      .set({ doneAt })
      .where(and(eq(prepItems.id, stepId), eq(prepItems.roundId, roundId)))
      .run();
  } else {
    upsert(db, roundId, stepId, { doneAt });
  }
  return l.interview.roleId;
}

export const customStepSchema = z.object({
  title: z.string().trim().min(1, "Describe the step").max(MAX_STEP_TITLE_CHARS),
  offsetDays: z.number().int().min(MIN_STEP_OFFSET).max(MAX_STEP_OFFSET),
});

export function addPrepStep(db: AppDatabase, roundId: string, input: z.input<typeof customStepSchema>): string {
  const { title, offsetDays } = customStepSchema.parse(input);
  roundRow(db, roundId);
  return db.insert(prepItems).values({ roundId, title, offsetDays }).returning({ id: prepItems.id }).get().id;
}

export function deletePrepStep(db: AppDatabase, roundId: string, stepId: string): void {
  db.delete(prepItems)
    .where(and(eq(prepItems.id, stepId), eq(prepItems.roundId, roundId), isNull(prepItems.key), isNotNull(prepItems.title)))
    .run();
}

/** Rewords a step or moves its day, on this round only. */
export function editPrepStep(db: AppDatabase, roundId: string, stepId: string, input: z.input<typeof customStepSchema>): void {
  const { title, offsetDays } = customStepSchema.parse(input);
  const { l, step } = findStep(db, roundId, stepId);
  if (step.custom) {
    db.update(prepItems)
      .set({ title, offsetDays })
      .where(and(eq(prepItems.id, stepId), eq(prepItems.roundId, roundId)))
      .run();
    return;
  }
  const day = offsetDays === step.typicalOffset ? null : offsetDays;
  if (step.line === null) {
    upsert(db, roundId, stepId, { title: title === step.typicalTitle ? null : title, offsetDays: day });
    return;
  }
  if (!l.info) throw new JobError("ROUND_NOT_FOUND");
  let key = stepId;
  if (title !== step.line) {
    // The words of a round's own line are the round's: reword it there, and carry this round's day and place over to the new words.
    editRoundLine(db, l.info.stepId, "prep", step.line, title);
    key = lineStepKey(title.replace(/\s+/g, " "));
    if (key !== stepId) {
      db.delete(prepItems).where(and(eq(prepItems.roundId, roundId), eq(prepItems.key, key))).run();
      db.update(prepItems).set({ key }).where(and(eq(prepItems.roundId, roundId), eq(prepItems.key, stepId))).run();
    }
  }
  // The day is kept as picked: a reworded line may get another typical day.
  upsert(db, roundId, key, { offsetDays: key === stepId ? day : offsetDays });
}

/** Takes a step off this round's list, or brings it back. A custom step is deleted instead. */
export function setPrepStepHidden(db: AppDatabase, roundId: string, stepId: string, hidden: boolean): void {
  const { step } = findStep(db, roundId, stepId);
  if (step.custom) throw new JobError("ROUND_NOT_FOUND");
  upsert(db, roundId, stepId, { hidden });
}

/** Moves a step up or down among the steps of its part of the list that are due the same day. */
export function movePrepStep(db: AppDatabase, roundId: string, stepId: string, direction: "up" | "down"): void {
  const { plan, step, off } = findStep(db, roundId, stepId);
  if (off) return;
  const peers = plan.steps.filter((s) => s.group === step.group && s.offsetDays === step.offsetDays && s.done === step.done);
  const i = peers.findIndex((s) => s.id === stepId);
  const j = direction === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= peers.length) return;
  [peers[i], peers[j]] = [peers[j] as PrepStepView, peers[i] as PrepStepView];
  peers.forEach((s, position) => {
    if (s.custom) db.update(prepItems).set({ position }).where(and(eq(prepItems.id, s.id), eq(prepItems.roundId, roundId))).run();
    else upsert(db, roundId, s.id, { position });
  });
}

/**
 * Puts this round's list back to the typical steps for its kind: words, days,
 * order and the steps taken off. Ticks and the steps the user added stay.
 */
export function resetPrepSteps(db: AppDatabase, roundId: string): void {
  roundRow(db, roundId);
  db.update(prepItems).set({ hidden: null, position: null }).where(eq(prepItems.roundId, roundId)).run();
  db.update(prepItems)
    .set({ title: null, offsetDays: null })
    .where(and(eq(prepItems.roundId, roundId), isNotNull(prepItems.key)))
    .run();
  db.delete(prepItems)
    .where(and(eq(prepItems.roundId, roundId), isNotNull(prepItems.key), isNull(prepItems.doneAt)))
    .run();
}

/**
 * Saves this round's list as the steps for every round of its kind: the days,
 * the order, the reworded built-in steps, what is taken off and the steps the
 * user added. Returns the kind's name. The kind's own prep lines are edited
 * under Roles, Rounds.
 */
export function savePrepStepsForKind(db: AppDatabase, roundId: string): string {
  const l = load(db, roundId);
  if (!l.info?.kindKey || !l.roundInput) throw new JobError("ROUND_NOT_FOUND");
  const plan = planOf(l, localIsoDate(new Date()));
  // What the app would list with nothing saved and nothing changed.
  const typical = prepPlan({ roundDate: l.interview.date, today: l.interview.date, stored: [], auto: new Set(), round: l.roundInput });
  const builtIn = new Map([...typical.steps, ...typical.off].map((s) => [s.id, s] as const));
  const offTypical = new Set(typical.off.map((s) => s.id));
  const next: KindStepSettings = {
    days: {},
    off: plan.off.filter((s) => !offTypical.has(s.id)).map((s) => s.id),
    on: plan.steps.filter((s) => offTypical.has(s.id)).map((s) => s.id),
    titles: {},
    order: {},
    extra: [],
  };
  const reordered = l.stored.some((s) => s.position !== null && s.position !== undefined) || Object.keys(l.kind?.order ?? {}).length > 0;
  plan.steps.forEach((s, i) => {
    if (s.custom || s.id.startsWith("kx:")) {
      if (next.extra.length < MAX_KIND_EXTRA_STEPS) next.extra.push({ title: s.title, offsetDays: s.offsetDays });
      if (reordered) next.order[kindStepKey(s.title)] = i;
      return;
    }
    const base = builtIn.get(s.id);
    if (!base || s.offsetDays !== base.offsetDays) next.days[s.id] = s.offsetDays;
    if (s.line === null && base && s.title !== base.title) next.titles[s.id] = s.title;
    if (reordered) next.order[s.id] = i;
  });
  const all = kindStepSettings(db);
  const clean = cleanKindSteps(next);
  if (clean) all.set(l.info.kindKey, clean);
  else all.delete(l.info.kindKey);
  writeKindSteps(db, all);
  return l.info.kindName ?? "this kind";
}
