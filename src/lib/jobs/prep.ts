import { daysBetween } from "./calendar";

/*
 * The prep countdown for one interview: built-in steps, due a set number of
 * days before the interview, plus the user's own. Some built-in steps tick
 * themselves from what is already in the app (an analyzed job description, a
 * research brief, practice or a mock for the role, a debrief, a CV picked
 * for the job, a cheat sheet for the interview); the user can tick any step
 * by hand.
 *
 * Overdue is kept for what is actually urgent. Invites often arrive only a
 * day or two ahead, so a "7 days before" step whose date has passed is not
 * overdue on its own: it is "do now". A step before the interview turns
 * overdue only once the interview is less than 24 hours away. Steps after the
 * interview (debrief, thank-you notes) are overdue once their own date passes.
 */

export type AutoCheck = "analyzed" | "research" | "practiced" | "mock" | "debriefed" | "cv" | "sheet";

/**
 * Where a step is done, relative to the job: "targeting", "research",
 * "practice", "mock", "debrief", "cv" (the job's Artifacts card), "sheet" (the
 * interview's cheat sheet), "drill" (a drill of the round's own questions to
 * expect), "round-mock" (a mock of this round) or "round" (the round's
 * structure, at How to prepare).
 */
export type PrepLink = "targeting" | "research" | "practice" | "mock" | "stories" | "debrief" | "cv" | "sheet" | "drill" | "round-mock" | "round";

export interface PrepTemplateStep {
  key: string;
  title: string;
  /** Days before the interview it is due; negative is after it. */
  offsetDays: number;
  link?: PrepLink;
  auto?: AutoCheck;
}

/** The part of the list a step sits in: the whole job, this round, or every round. */
export type PrepGroup = "job" | "round" | "every";
export const PREP_GROUP_LABELS: Record<PrepGroup, string> = { round: "For this round", every: "Every round", job: "For the whole job" };
export const PREP_GROUPS: readonly PrepGroup[] = ["round", "every", "job"];

/** Who wrote a step of the round: its kind, one of its documents, or the user. */
export type PrepSource = "kind" | "document" | "yours";
export const PREP_SOURCE_LABELS: Record<PrepSource, string> = { kind: "Kind", document: "Document", yours: "Yours" };

/** Steps that belong to the job, not to one round: they are counted on the job's first booked round. */
export const JOB_WIDE_STEPS: readonly string[] = ["cv", "analyze", "research"];

export const PREP_TEMPLATE: readonly PrepTemplateStep[] = [
  { key: "cv", title: "Pick the CV you sent for this job", offsetDays: 7, link: "cv", auto: "cv" },
  { key: "analyze", title: "Analyze the job description", offsetDays: 7, link: "targeting", auto: "analyzed" },
  { key: "research", title: "Read a research brief on the company", offsetDays: 7, link: "research", auto: "research" },
  { key: "practice", title: "Practice the questions this role is likely to ask", offsetDays: 5, link: "practice", auto: "practiced" },
  { key: "stories", title: "Pick a story for each core competency", offsetDays: 4, link: "stories" },
  { key: "mock", title: "Run a mock interview for this role", offsetDays: 3, link: "mock", auto: "mock" },
  { key: "sheet", title: "Build the cheat sheet for this interview", offsetDays: 2, link: "sheet", auto: "sheet" },
  { key: "ask", title: "Write three questions to ask them", offsetDays: 2 },
  { key: "logistics", title: "Confirm the time, the link or address, and who you will meet", offsetDays: 1 },
  { key: "reread", title: "Reread the job description, the CV and the cover letter you sent", offsetDays: 1 },
  { key: "debrief", title: "Write your debrief while it is fresh", offsetDays: 0, link: "debrief", auto: "debriefed" },
  { key: "thanks", title: "Send thank-you notes", offsetDays: -1, link: "debrief" },
];

export interface StoredPrepItem {
  id: string;
  key: string | null;
  title: string | null;
  offsetDays: number | null;
  doneAt: Date | null;
  hidden?: boolean | null;
  position?: number | null;
}

/** What the plan needs to know about the round an interview was booked as. */
export interface RoundPrepInput {
  /** The shape of the round: decides which every-round steps a short or closing round skips. */
  template: "conversation" | "screen" | "panel" | "live" | "prepared" | "closing";
  /** The round's How to prepare lines, in order. */
  lines: readonly { text: string; origin: "kind" | "round" | "document"; done: boolean }[];
  /** How many questions to expect the round lists. */
  questions: number;
}

/** The steps a user saved for every round of one kind. */
export interface KindStepSettings {
  /** Days before the interview, by step key. */
  days: Record<string, number>;
  /** Step keys left off. */
  off: string[];
  /** Steps this shape of round leaves off that the user put back on. */
  on: string[];
  /** Reworded built-in steps, by key. */
  titles: Record<string, string>;
  /** Place among the steps of the same day, by key. */
  order: Record<string, number>;
  /** Steps the user added. */
  extra: { title: string; offsetDays: number }[];
}

export const MAX_STEP_TITLE_CHARS = 200;
export const MIN_STEP_OFFSET = -30;
export const MAX_STEP_OFFSET = 60;
export const MAX_KIND_EXTRA_STEPS = 12;

const lower = (s: string) => s.trim().toLowerCase();
/** The key of a round's own prep line. */
export const lineStepKey = (text: string): string => `line:${lower(text)}`;
/** The key of a step saved for every round of a kind. */
export const kindStepKey = (title: string): string => `kx:${lower(title)}`;
const clampOffset = (n: unknown): number | null =>
  typeof n === "number" && Number.isInteger(n) && n >= MIN_STEP_OFFSET && n <= MAX_STEP_OFFSET ? n : null;

/** Saved kind steps from stored JSON, tidied; null when nothing usable is in it. */
export function cleanKindSteps(value: unknown): KindStepSettings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const record = (x: unknown): [string, unknown][] => (x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x as Record<string, unknown>) : []);
  const days = Object.fromEntries(record(v.days).flatMap(([k, n]) => (clampOffset(n) === null ? [] : [[k, n as number]])));
  const order = Object.fromEntries(record(v.order).flatMap(([k, n]) => (typeof n === "number" && Number.isInteger(n) ? [[k, n]] : [])));
  const titles = Object.fromEntries(
    record(v.titles).flatMap(([k, t]) => (typeof t === "string" && t.trim() ? [[k, t.trim().slice(0, MAX_STEP_TITLE_CHARS)]] : [])),
  );
  const keys = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.filter((k): k is string => typeof k === "string" && k !== ""))] : []);
  const off = keys(v.off);
  const on = keys(v.on).filter((k) => !off.includes(k));
  const seen = new Set<string>();
  const extra = (Array.isArray(v.extra) ? v.extra : [])
    .flatMap((e): { title: string; offsetDays: number }[] => {
      if (!e || typeof e !== "object") return [];
      const { title, offsetDays } = e as { title?: unknown; offsetDays?: unknown };
      const t = typeof title === "string" ? title.trim().slice(0, MAX_STEP_TITLE_CHARS) : "";
      if (!t || seen.has(lower(t)) || clampOffset(offsetDays) === null) return [];
      seen.add(lower(t));
      return [{ title: t, offsetDays: offsetDays as number }];
    })
    .slice(0, MAX_KIND_EXTRA_STEPS);
  if (!Object.keys(days).length && !Object.keys(order).length && !Object.keys(titles).length && !off.length && !on.length && !extra.length) return null;
  return { days, off, on, titles, order, extra };
}

export interface PrepStepView {
  /** Template key, or the stored id for a custom step. */
  id: string;
  custom: boolean;
  title: string;
  offsetDays: number;
  dueDate: string;
  link: PrepLink | null;
  group: PrepGroup;
  /** For a step of the round: who wrote it. Null for the app's own steps. */
  source: PrepSource | null;
  /** For one of the round's own prep lines: its words there. */
  line: string | null;
  /** The words and the day the step goes back to on "Reset to the typical steps". */
  typicalTitle: string;
  typicalOffset: number;
  /** The user reworded it, moved its day or its place on this round. */
  changed: boolean;
  done: boolean;
  /** Done because the app saw it happen, not ticked by hand. */
  autoDone: boolean;
  /** Not done and urgent: the interview is under 24 hours away, or a step after it is past its date. */
  overdue: boolean;
  /** Not done, its date has come, but the interview is still more than 24 hours away. */
  dueNow: boolean;
}

/** Hours before an interview when its unfinished prep turns overdue. */
export const OVERDUE_WINDOW_HOURS = 24;

/** The interview's start as a local Date; an interview with no time counts from the start of its day. */
export function interviewStart(date: string, time: string | null): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = (time ?? "00:00").split(":").map(Number) as [number, number];
  return new Date(y, m - 1, d, hh || 0, mm || 0);
}

/**
 * Whether the interview is less than 24 hours away (or has started). With a
 * clock reading, that is exact; without one, today or tomorrow counts.
 */
export function interviewIsClose(date: string, time: string | null, today: string, now?: Date): boolean {
  if (now) return interviewStart(date, time).getTime() - now.getTime() < OVERDUE_WINDOW_HOURS * 3_600_000;
  return daysBetween(today, date) <= 1;
}

function stepState(offsetDays: number, due: string, today: string, done: boolean, close: boolean): { overdue: boolean; dueNow: boolean } {
  if (done || due > today) return { overdue: false, dueNow: false };
  // After the interview: the step's own date is the deadline.
  if (offsetDays <= 0) return { overdue: due < today, dueNow: due === today };
  // Before it: only urgent once the interview is under 24 hours away.
  return { overdue: close, dueNow: !close };
}

/** The date `offsetDays` before `date` (YYYY-MM-DD). */
export function dueDate(date: string, offsetDays: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d - offsetDays));
  return t.toISOString().slice(0, 10);
}

/**
 * The every-round steps each shape of round starts with; a short screen skips
 * the mock and the cheat sheet, a closing round has nothing to drill. The ones
 * a shape skips start taken off, so they can be brought back.
 */
const EVERY_ROUND: Record<RoundPrepInput["template"], readonly string[]> = {
  conversation: ["practice", "mock", "sheet", "logistics", "debrief", "thanks"],
  panel: ["practice", "mock", "sheet", "logistics", "debrief", "thanks"],
  live: ["practice", "mock", "sheet", "logistics", "debrief", "thanks"],
  prepared: ["practice", "mock", "sheet", "logistics", "debrief", "thanks"],
  screen: ["practice", "logistics", "debrief", "thanks"],
  closing: ["logistics", "debrief"],
};

/**
 * The day a round's own prep line is due when nobody set one: reading and
 * asking come first, drafting in the middle, saying it out loud two days
 * before, confirming the day before. A line that says none of that takes its
 * place in the list, spread from six days before to two.
 */
export function lineOffset(text: string, index: number, count: number): number {
  const t = text.toLowerCase();
  if (/\b(confirm|test your|check your|charge|print|pack)\b/.test(t)) return 1;
  if (/\b(out loud|rehearse|run it|run through|dry run|present it|against the clock|to time|time yourself)\b/.test(t)) return 2;
  if (/^(ask about|find out|email)\b/.test(t)) return 6;
  if (/\b(read|reread|research|study|look up)\b/.test(t)) return 5;
  if (/\b(draft|write|build|pick|match|list|decide|outline|choose)\b/.test(t)) return 3;
  return Math.max(2, 6 - Math.round((index * 4) / Math.max(1, count - 1)));
}

interface StepDef {
  key: string;
  title: string;
  offsetDays: number;
  link: PrepLink | null;
  auto?: AutoCheck;
  group: PrepGroup;
  source: PrepSource | null;
  line: string | null;
  /** Ticked somewhere else (a round's line is ticked on the round). */
  done?: boolean;
  /** This shape of round leaves the step off unless the user brings it back. */
  offByDefault?: boolean;
}

function stepDefs(round: RoundPrepInput | null | undefined, kind: KindStepSettings | null | undefined, customTitles: ReadonlySet<string>): StepDef[] {
  const template = (key: string): StepDef => {
    const t = PREP_TEMPLATE.find((x) => x.key === key) as PrepTemplateStep;
    return { key, title: t.title, offsetDays: t.offsetDays, link: t.link ?? null, auto: t.auto, group: JOB_WIDE_STEPS.includes(key) ? "job" : "every", source: null, line: null };
  };
  // An interview booked with no round behind it keeps the general list.
  if (!round) return PREP_TEMPLATE.map((t) => template(t.key));
  const every = EVERY_ROUND[round.template];
  const n = round.questions;
  const own: StepDef[] = [];
  round.lines.forEach((l, i) =>
    own.push({
      key: lineStepKey(l.text),
      title: l.text,
      offsetDays: lineOffset(l.text, i, round.lines.length),
      link: "round",
      group: "round",
      source: l.origin === "document" ? "document" : l.origin === "round" ? "yours" : "kind",
      line: l.text,
      done: l.done,
    }),
  );
  for (const e of kind?.extra ?? []) {
    if (customTitles.has(lower(e.title)) || own.some((s) => lower(s.title) === lower(e.title))) continue;
    own.push({ key: kindStepKey(e.title), title: e.title, offsetDays: e.offsetDays, link: null, group: "round", source: "yours", line: null });
  }
  const skipped = (key: string) => (every.includes(key) ? {} : { offByDefault: true });
  own.push({
    ...template("practice"),
    title: n ? `Drill the ${n} ${n === 1 ? "question" : "questions"} to expect` : "Practice the questions this round is likely to ask",
    offsetDays: 4,
    link: n ? "drill" : "practice",
    group: "round",
    ...skipped("practice"),
  });
  own.push({ ...template("mock"), title: "Run a full mock of this round", link: "round-mock", group: "round", ...skipped("mock") });
  return [...JOB_WIDE_STEPS.map(template), ...own, ...["sheet", "logistics", "debrief", "thanks"].map((k) => ({ ...template(k), ...skipped(k) }))];
}

export interface PrepPlanInput {
  roundDate: string;
  today: string;
  stored: readonly StoredPrepItem[];
  auto: ReadonlySet<AutoCheck>;
  /** The interview is under 24 hours away; defaults to "today or tomorrow". */
  close?: boolean;
  /** The round the interview was booked as; without one the general list is used. */
  round?: RoundPrepInput | null;
  /** The steps saved for every round of this kind. */
  kind?: KindStepSettings | null;
  /** An earlier interview of this job is booked: the job-wide steps are counted there, and only show here while still open. */
  laterRound?: boolean;
}

export interface PrepPlan {
  /** The steps on the list, soonest due last. */
  steps: PrepStepView[];
  /** The steps taken off, which can be brought back. */
  off: PrepStepView[];
}

/**
 * One list of prep steps for an interview: the steps its round calls for (its
 * kind's lines, or its documents' once they were read), a short set every
 * round gets, and the job-wide steps. The kind's saved steps and then this
 * round's own edits change the words, the day, the order and what is left off.
 */
export function prepPlan(input: PrepPlanInput): PrepPlan {
  const { roundDate, today, stored, auto, round, kind } = input;
  const close = input.close ?? daysBetween(today, roundDate) <= 1;
  const rows = new Map(stored.filter((s) => s.key).map((s) => [s.key as string, s]));
  const custom = stored.filter((s) => !s.key && s.title);
  const defs = stepDefs(round, round ? kind : null, new Set(custom.map((c) => lower(c.title as string))));
  const steps: (PrepStepView & { order: number })[] = [];
  const off: PrepStepView[] = [];
  const view = (v: Omit<PrepStepView, "dueDate" | "overdue" | "dueNow">): PrepStepView => {
    const due = dueDate(roundDate, v.offsetDays);
    return { ...v, dueDate: due, ...stepState(v.offsetDays, due, today, v.done, close) };
  };
  defs.forEach((d, i) => {
    const row = rows.get(d.key);
    const k = round ? kind : null;
    const isLine = d.line !== null;
    const typicalTitle = isLine ? d.title : (k?.titles[d.key] ?? d.title);
    const typicalOffset = k?.days[d.key] ?? d.offsetDays;
    const title = isLine ? d.title : (row?.title ?? typicalTitle);
    const offsetDays = row?.offsetDays ?? typicalOffset;
    const autoDone = d.auto ? auto.has(d.auto) : false;
    const done = autoDone || (isLine ? Boolean(d.done) : Boolean(row?.doneAt));
    const hidden = row?.hidden ?? (k?.off.includes(d.key) ? true : k?.on.includes(d.key) ? false : Boolean(d.offByDefault));
    const step = view({
      id: d.key,
      custom: false,
      title,
      offsetDays,
      link: d.link,
      group: d.group,
      source: d.source,
      line: d.line,
      typicalTitle,
      typicalOffset,
      changed: title !== typicalTitle || offsetDays !== typicalOffset || (row?.position ?? null) !== null,
      done,
      autoDone,
    });
    if (hidden) off.push(step);
    else if (d.group === "job" && input.laterRound && done) return;
    else steps.push({ ...step, order: row?.position ?? k?.order[d.key] ?? i });
  });
  custom.forEach((s, i) => {
    const offsetDays = s.offsetDays ?? 0;
    steps.push({
      ...view({
        id: s.id,
        custom: true,
        title: s.title as string,
        offsetDays,
        link: null,
        group: round ? "round" : "every",
        source: "yours",
        line: null,
        typicalTitle: s.title as string,
        typicalOffset: offsetDays,
        changed: false,
        done: Boolean(s.doneAt),
        autoDone: false,
      }),
      order: s.position ?? 1000 + i,
    });
  });
  steps.sort((a, b) => b.offsetDays - a.offsetDays || a.order - b.order);
  return { steps: steps.map(({ order: _order, ...s }) => s), off };
}

/** The general list for an interview with no round behind it. */
export function prepSteps(
  roundDate: string,
  today: string,
  stored: readonly StoredPrepItem[],
  auto: ReadonlySet<AutoCheck>,
  /** The interview is under 24 hours away; defaults to "today or tomorrow". */
  close: boolean = daysBetween(today, roundDate) <= 1,
): PrepStepView[] {
  return prepPlan({ roundDate, today, stored, auto, close }).steps;
}

/** "7 days before", "Day of", "1 day after". */
export function offsetLabel(offsetDays: number): string {
  if (offsetDays === 0) return "Day of";
  const n = Math.abs(offsetDays);
  return `${n} ${n === 1 ? "day" : "days"} ${offsetDays > 0 ? "before" : "after"}`;
}

/** "5 days to go", "Today", "Done 3 days ago". */
export function countdown(today: string, date: string): string {
  const n = daysBetween(today, date);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return n > 0 ? `${n} days to go` : `${-n} days ago`;
}
