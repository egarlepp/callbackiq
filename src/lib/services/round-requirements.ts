import { and, eq, isNotNull } from "drizzle-orm";
import { adaptRoundRequirements, NOTES_SOURCE } from "../ai/round-adapt";
import type { ClaudeClient } from "../ai/client";
import type { AppDatabase, DbExecutor } from "../db/client";
import { appSettings, companies, hiringSteps, jobFiles, questions, roles, roundPlaybooks, type RoundAdaptProposal, type RoundAgendaPart, type RoundCite, type RoundRequirements } from "../db/schema";
import { isRoundKindKey, joinRoundFormats, parseRoundFormats, roundFormatsLabel, roundKind, type RoundKind } from "../jobs/round-catalog";
import { addQuestion } from "./bank";
import { MAX_PLAYBOOK_LINES, MAX_PLAYBOOK_LINE_CHARS, PLAYBOOK_LISTS, cleanPlaybook, defaultPlaybook, kindPlaybook, kindsByTemplate, samePlaybook, type PlaybookList, type RoundPlaybook } from "../jobs/round-playbooks";

/*
 * What each round needs from you. A kind of round has built-in requirements
 * (src/lib/jobs/round-playbooks.ts); the user can edit them per kind, for
 * every job, and per round. A round can also be adapted from its documents:
 * the AI proposes lines, each with the words it rests on, and the user ticks
 * the ones to keep.
 */

export const MAX_ROUND_NOTES_CHARS = 4_000;

export class RoundRequirementsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoundRequirementsError";
  }
}

type Stored = Required<RoundRequirements>;

const EMPTY: Stored = {
  playbook: null,
  cites: [],
  notes: null,
  done: [],
  unclear: [],
  questions: [],
  proposal: null,
  adaptedAt: null,
  adaptedFrom: [],
  agenda: [],
  tests: null,
  parts: {},
  ready: [],
  replaced: [],
  pins: null,
  banked: {},
  order: {},
};

/** The sections of a round's structure, in the order the drawer shows them. */
export const ROUND_SECTIONS = ["how", "judged", "bring", "prep", "questions", "unclear", "documents"] as const;
export type RoundSection = (typeof ROUND_SECTIONS)[number];
export const ROUND_SECTION_LABELS: Record<RoundSection, string> = {
  how: "How it runs",
  judged: "Judged on",
  bring: "Deliverables",
  prep: "Prep",
  questions: "Questions to expect",
  unclear: "Ask them first",
  documents: "Documents",
};
export const MAX_ROUND_PINS = 3;
/** The boxes a round shows once it has been adapted, unless the user picked others. */
export const DEFAULT_ROUND_PINS: readonly RoundSection[] = ["bring", "questions", "unclear"];
export const MAX_ROUND_QUESTIONS = 12;
export const MAX_AGENDA = 8;
const ROUND_PINS_KEY = "round.pins";

const isSection = (v: unknown): v is RoundSection => typeof v === "string" && (ROUND_SECTIONS as readonly string[]).includes(v);
const cleanPins = (v: unknown): RoundSection[] => (Array.isArray(v) ? [...new Set(v.filter(isSection))].slice(0, MAX_ROUND_PINS) : []);
const stringMap = (v: unknown): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")) : {};
const cleanAgenda = (v: unknown): RoundAgendaPart[] =>
  Array.isArray(v)
    ? v
        .flatMap((a: unknown) => {
          if (!a || typeof a !== "object") return [];
          const x = a as Record<string, unknown>;
          const name = typeof x.name === "string" ? x.name.replace(/\s+/g, " ").trim().slice(0, 60) : "";
          const minutes = typeof x.minutes === "number" && Number.isFinite(x.minutes) && x.minutes >= 1 && x.minutes <= 7200 ? Math.round(x.minutes) : null;
          const rank = typeof x.rank === "number" && Number.isInteger(x.rank) && x.rank >= 1 && x.rank <= MAX_AGENDA ? x.rank : undefined;
          const note = typeof x.note === "string" ? x.note.replace(/\s+/g, " ").trim().slice(0, 120) : "";
          return name ? [rank ? { name, minutes, note, rank } : { name, minutes, note }] : [];
        })
        .slice(0, MAX_AGENDA)
    : [];

const orderMap = (v: unknown): Record<string, string[]> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([k]) => ORDER_LISTS.includes(k))
          .map(([k, x]) => [k, strings(x)] as const)
          .filter(([, x]) => x.length > 0),
      )
    : {};
/** The lists whose lines can be dragged into another order. */
const ORDER_LISTS: readonly string[] = ["asks", "judged", "bring", "prep", "questions", "unclear"];
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** A round's stored requirements, with every field present whatever version wrote it. */
export function normalizeRequirements(stored: RoundRequirements | null | undefined): Stored {
  if (!stored || typeof stored !== "object") return { ...EMPTY };
  return {
    playbook: cleanPlaybook(stored.playbook),
    cites: Array.isArray(stored.cites) ? stored.cites.filter((c) => c && typeof c.text === "string" && typeof c.quote === "string") : [],
    notes: typeof stored.notes === "string" && stored.notes.trim() ? stored.notes : null,
    done: strings(stored.done),
    unclear: strings(stored.unclear),
    questions: strings(stored.questions),
    proposal: stored.proposal && Array.isArray(stored.proposal.add) ? stored.proposal : null,
    adaptedAt: typeof stored.adaptedAt === "string" ? stored.adaptedAt : null,
    adaptedFrom: strings(stored.adaptedFrom),
    agenda: cleanAgenda(stored.agenda),
    tests: typeof stored.tests === "string" && stored.tests.trim() ? stored.tests.trim() : null,
    parts: stringMap(stored.parts),
    ready: strings(stored.ready),
    replaced: Array.isArray(stored.replaced) ? stored.replaced.filter((x) => x && isPlaybookList(x.list) && typeof x.text === "string" && typeof x.by === "string") : [],
    pins: Array.isArray(stored.pins) ? cleanPins(stored.pins) : null,
    banked: stringMap(stored.banked),
    order: orderMap(stored.order),
  };
}

const isPlaybookList = (v: unknown): v is PlaybookList => typeof v === "string" && (PLAYBOOK_LISTS as readonly string[]).includes(v);

const isEmpty = (r: Stored) =>
  samePlaybookOrNull(r.playbook, null) &&
  !r.cites.length &&
  !r.notes &&
  !r.done.length &&
  !r.unclear.length &&
  !r.questions.length &&
  !r.proposal &&
  !r.adaptedAt &&
  !r.agenda.length &&
  !r.tests &&
  !r.ready.length &&
  !r.replaced.length &&
  r.pins === null &&
  !Object.keys(r.banked).length &&
  !Object.keys(r.order).length;
const samePlaybookOrNull = (a: RoundPlaybook | null, b: RoundPlaybook | null) => (a && b ? samePlaybook(a, b) : a === b);

/** The user's edits to kinds, by catalog key. */
export function kindEdits(db: DbExecutor): Map<string, RoundPlaybook> {
  const out = new Map<string, RoundPlaybook>();
  for (const row of db.select().from(roundPlaybooks).all()) {
    const p = cleanPlaybook(row.playbook);
    if (p && isRoundKindKey(row.kind)) out.set(row.kind, { ...p, asks: [] });
  }
  return out;
}

/** Saves the user's version of a kind's requirements; one equal to the built-in ones removes the edit. */
export function saveKindPlaybook(db: DbExecutor, kindKey: string, input: unknown): void {
  const kind = roundKind(kindKey);
  if (!kind) throw new RoundRequirementsError("That kind of round is not in the catalog.");
  const cleaned = cleanPlaybook(input);
  if (!cleaned) throw new RoundRequirementsError("Write at least one line before saving.");
  const playbook = { ...cleaned, asks: [] };
  if (samePlaybook(playbook, defaultPlaybook(kind))) {
    resetKindPlaybook(db, kindKey);
    return;
  }
  db.insert(roundPlaybooks).values({ kind: kindKey, playbook }).onConflictDoUpdate({ target: roundPlaybooks.kind, set: { playbook, updatedAt: new Date() } }).run();
}

export function resetKindPlaybook(db: DbExecutor, kindKey: string): void {
  db.delete(roundPlaybooks).where(eq(roundPlaybooks.kind, kindKey)).run();
}

/** Where a line shown on a round comes from. */
export type LineOrigin = "kind" | "round" | "document";

export interface RequirementLine {
  text: string;
  origin: LineOrigin;
  /** For a line from a document or the notes: the words behind it and where they are. */
  quote: string | null;
  from: string | null;
  /** The agenda part it belongs to, as an index into the agenda; null for the whole round. */
  part: number | null;
  /** For a prep step or a deliverable: ticked. */
  done: boolean;
}

export interface RoundQuestion {
  text: string;
  part: number | null;
  /** The question's id in the question bank, once it was added there. */
  bankId: string | null;
}

export interface RoundState {
  /** What the round shows: its own version, else its kind's. */
  playbook: RoundPlaybook;
  /** The kind's requirements (the user's edit of the kind, else built in). */
  typical: RoundPlaybook;
  /** The round has its own version. */
  own: boolean;
  /** The user has edited this kind for every job. */
  kindEdited: boolean;
  lines: Record<PlaybookList, RequirementLine[]>;
  howChanged: boolean;
  rehearseChanged: boolean;
  notes: string | null;
  /** Prep lines, in order, with whether each is ticked. */
  prep: { text: string; done: boolean }[];
  unclear: string[];
  questions: RoundQuestion[];
  proposal: RoundAdaptProposal | null;
  adaptedAt: string | null;
  adaptedFrom: string[];
  agenda: RoundAgendaPart[];
  /** Minutes the agenda adds up to, or null when no part has a length. */
  agendaMinutes: number | null;
  /** What this round tests, when a document or the user said; null shows the kind's line. */
  tests: string | null;
  /** Lines a document replaced, by list. */
  replaced: { list: PlaybookList; text: string; by: string }[];
  /** The round shows something of its own: lines, an agenda, questions or what it tests. */
  adapted: boolean;
  /** The sections shown as boxes on the round, and who chose them. */
  pins: RoundSection[];
  pinsFrom: "round" | "kind" | "default";
  /** Whether the round shows its boxes at all (see RoundBoxSettings.everyRound). */
  showBoxes: boolean;
  /** The lists the user dragged into their own order. */
  reordered: string[];
}

const key = (s: string) => s.trim().toLowerCase();

/** Everything a round's requirements box shows, from its stored state and its kind. */
export function roundState(
  kind: RoundKind | null,
  stored: RoundRequirements | null | undefined,
  edits: ReadonlyMap<string, RoundPlaybook>,
  boxes: ReadonlyMap<string, RoundSection[]> | RoundBoxSettings = new Map(),
): RoundState {
  // A bare map of kind choices (as callers passed before the default existed) keeps boxes for rounds with something of their own only.
  const settings: RoundBoxSettings = boxes instanceof Map ? { kinds: boxes, fallback: null, everyRound: false } : (boxes as RoundBoxSettings);
  const kindPins = settings.kinds;
  const r = normalizeRequirements(stored);
  const partOf = (text: string): number | null => {
    const name = r.parts[key(text)];
    const i = name ? r.agenda.findIndex((a) => key(a.name) === key(name)) : -1;
    return i >= 0 ? i : null;
  };
  const ticked = { prep: new Set(r.done.map(key)), bring: new Set(r.ready.map(key)) };
  const isDone = (list: PlaybookList, text: string) => (list === "prep" || list === "bring") && ticked[list].has(key(text));
  const typical = kindPlaybook(kind, edits);
  const playbook = r.playbook ?? typical;
  const cites = new Map(r.cites.map((c) => [key(c.text), c] as const));
  const lines = Object.fromEntries(
    PLAYBOOK_LISTS.map((list) => {
      const base = new Set(typical[list].map(key));
      return [
        list,
        playbook[list].map((text): RequirementLine => {
          const cite = cites.get(key(text));
          const rest = { part: partOf(text), done: isDone(list, text) };
          if (cite) return { text, origin: "document", quote: cite.quote, from: cite.from, ...rest };
          return { text, origin: base.has(key(text)) ? "kind" : "round", quote: null, from: null, ...rest };
        }),
      ];
    }),
  ) as Record<PlaybookList, RequirementLine[]>;
  const done = ticked.prep;
  const kindChoice = kind ? kindPins.get(kind.key) : undefined;
  const withMinutes = r.agenda.filter((a) => a.minutes);
  const adapted = r.playbook !== null || r.agenda.length > 0 || r.questions.length > 0 || r.unclear.length > 0 || r.tests !== null;
  return {
    playbook,
    typical,
    own: r.playbook !== null,
    kindEdited: Boolean(kind && edits.has(kind.key)),
    lines,
    howChanged: playbook.how !== typical.how,
    rehearseChanged: playbook.rehearse !== typical.rehearse,
    notes: r.notes,
    prep: playbook.prep.map((text) => ({ text, done: done.has(key(text)) })),
    unclear: r.unclear,
    questions: r.questions.map((text) => ({ text, part: partOf(text), bankId: r.banked[key(text)] ?? null })),
    proposal: r.proposal,
    adaptedAt: r.adaptedAt,
    adaptedFrom: r.adaptedFrom,
    agenda: r.agenda,
    agendaMinutes: withMinutes.length ? withMinutes.reduce((n, a) => n + (a.minutes ?? 0), 0) : null,
    tests: r.tests,
    replaced: r.replaced,
    adapted,
    pins: cleanPins(r.pins ?? kindChoice ?? settings.fallback ?? DEFAULT_ROUND_PINS),
    pinsFrom: r.pins ? "round" : kindChoice ? "kind" : "default",
    showBoxes: settings.everyRound || adapted || Boolean(r.pins) || Boolean(kindChoice),
    reordered: Object.keys(r.order),
  };
}

/** Which sections rounds show as boxes: the user's default, each kind's own choice, and whether a round shows boxes before it has anything of its own. */
export interface RoundBoxSettings {
  kinds: Map<string, RoundSection[]>;
  /** The user's default for kinds with no choice; null uses DEFAULT_ROUND_PINS. */
  fallback: RoundSection[] | null;
  /** True shows boxes on every round; false only once a round has something of its own (a document was read, or it was edited). */
  everyRound: boolean;
}

/** Keys in the stored value that are not kinds of round. */
const DEFAULT_PINS_FIELD = "_default";
const EVERY_ROUND_FIELD = "_everyRound";

export function roundBoxSettings(db: DbExecutor): RoundBoxSettings {
  const raw = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, ROUND_PINS_KEY)).get()?.value;
  const out: RoundBoxSettings = { kinds: new Map(), fallback: null, everyRound: true };
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) if (isRoundKindKey(k) && Array.isArray(v)) out.kinds.set(k, cleanPins(v));
      const all = parsed as Record<string, unknown>;
      if (Array.isArray(all[DEFAULT_PINS_FIELD])) out.fallback = cleanPins(all[DEFAULT_PINS_FIELD]);
      if (typeof all[EVERY_ROUND_FIELD] === "boolean") out.everyRound = all[EVERY_ROUND_FIELD];
    }
  } catch {
    // A value that does not parse means no choice was saved.
  }
  return out;
}

function writeBoxSettings(db: DbExecutor, settings: RoundBoxSettings): void {
  const value = JSON.stringify({
    ...Object.fromEntries(settings.kinds),
    ...(settings.fallback ? { [DEFAULT_PINS_FIELD]: settings.fallback } : {}),
    [EVERY_ROUND_FIELD]: settings.everyRound,
  });
  db.insert(appSettings).values({ key: ROUND_PINS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } }).run();
}

/** The sections each kind of round shows as boxes, where the user chose them. */
export function kindPins(db: DbExecutor): Map<string, RoundSection[]> {
  return roundBoxSettings(db).kinds;
}

/** Shows these sections as boxes on every round of a kind that has no choice of its own. */
export function saveKindPins(db: DbExecutor, kindKey: string, pins: readonly string[]): void {
  if (!isRoundKindKey(kindKey)) throw new RoundRequirementsError("That kind of round is not in the catalog.");
  const settings = roundBoxSettings(db);
  settings.kinds.set(kindKey, cleanPins(pins));
  writeBoxSettings(db, settings);
}

/** Drops a kind's own choice, so its rounds show the default boxes again. */
export function clearKindPins(db: DbExecutor, kindKey: string): void {
  const settings = roundBoxSettings(db);
  if (!settings.kinds.delete(kindKey)) return;
  writeBoxSettings(db, settings);
}

/** Gives every kind built on the same template as `kindKey` that kind's boxes. Returns how many kinds were changed. */
export function copyKindPins(db: DbExecutor, kindKey: string, pins: readonly string[]): number {
  const group = kindsByTemplate().find((g) => g.kinds.some((k) => k.key === kindKey));
  if (!group) throw new RoundRequirementsError("That kind of round is not in the catalog.");
  const settings = roundBoxSettings(db);
  for (const k of group.kinds) settings.kinds.set(k.key, cleanPins(pins));
  writeBoxSettings(db, settings);
  return group.kinds.length;
}

/** The default boxes for kinds with no choice of their own (an empty list goes back to the built-in three), and whether every round shows boxes. */
export function saveDefaultPins(db: DbExecutor, pins: readonly string[], everyRound: boolean): void {
  const settings = roundBoxSettings(db);
  const clean = cleanPins(pins);
  settings.fallback = clean.length ? clean : null;
  settings.everyRound = everyRound;
  writeBoxSettings(db, settings);
}

/** How many rounds, on any job, chose their own boxes, by kind of round. */
export function roundsWithOwnPins(db: DbExecutor): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of db.select({ kind: hiringSteps.kind, requirements: hiringSteps.requirements }).from(hiringSteps).all()) {
    if (row.kind && Array.isArray(row.requirements?.pins)) out.set(row.kind, (out.get(row.kind) ?? 0) + 1);
  }
  return out;
}

export interface SectionSummary {
  section: RoundSection;
  /** The count or status, shown first. */
  status: string;
  /** One or two more facts, the most useful lines of the section. */
  facts: string[];
  /** Nothing in it: no card is shown. */
  empty: boolean;
}

const short = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Two or three facts per section for the small cards on a round, by fixed rules. */
export function sectionSummaries(state: RoundState, documents: readonly RoundDocument[]): SectionSummary[] {
  const fromDoc = (lines: readonly RequirementLine[]) => lines.filter((l) => l.origin === "document").length;
  const longest = [...state.agenda].sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0))[0];
  const judged = state.lines.judged;
  const bring = state.lines.bring;
  const prep = state.lines.prep;
  const nextPrep = prep.find((l) => !l.done);
  const nextBring = bring.find((l) => !l.done);
  const banked = state.questions.filter((q) => q.bankId).length;
  const facts = (...f: (string | null | false | undefined)[]) => f.filter((x): x is string => Boolean(x)).slice(0, 2);
  return [
    {
      section: "how",
      status: state.agenda.length ? `${state.agendaMinutes ? `${state.agendaMinutes} min in ` : ""}${plural(state.agenda.length, "part")}` : "No agenda yet",
      facts: facts(longest?.minutes ? `Longest: ${longest.name}, ${longest.minutes} min` : null, state.lines.asks[0] ? short(state.lines.asks[0].text) : short(state.playbook.how)),
      empty: !state.agenda.length && !state.playbook.how && !state.lines.asks.length,
    },
    {
      section: "judged",
      status: plural(judged.length, "line"),
      facts: facts(judged[0] ? `Top: ${short(judged[0].text, 60)}` : null, fromDoc(judged) ? `${fromDoc(judged)} from a document` : state.own ? "Edited for this round" : "Typical for this kind"),
      empty: !judged.length,
    },
    {
      section: "bring",
      status: `${bring.filter((l) => l.done).length} of ${bring.length} ready`,
      facts: facts(nextBring ? `Next: ${short(nextBring.text, 60)}` : "All ready", fromDoc(bring) ? `${fromDoc(bring)} from a document` : null),
      empty: !bring.length,
    },
    {
      section: "prep",
      status: `${prep.filter((l) => l.done).length} of ${prep.length} done`,
      facts: facts(nextPrep ? `Next: ${short(nextPrep.text, 60)}` : "All done", state.playbook.rehearse ? `Rehearse: ${short(state.playbook.rehearse, 56)}` : null),
      empty: !prep.length,
    },
    {
      section: "questions",
      status: plural(state.questions.length, "question"),
      facts: facts(state.questions[0] ? short(state.questions[0].text) : null, state.questions.length ? `${banked} in your question bank` : null),
      empty: !state.questions.length,
    },
    {
      section: "unclear",
      status: `${state.unclear.length} open`,
      facts: facts(state.unclear[0] ? short(state.unclear[0]) : null, state.unclear[1] ? short(state.unclear[1]) : null),
      empty: !state.unclear.length,
    },
    {
      section: "documents",
      status: documents.length ? plural(documents.length, "file") : "No files",
      facts: facts(documents[0] ? short(documents[0].title, 50) : null, state.adaptedAt ? `Read ${state.adaptedFrom.length ? short(state.adaptedFrom.join(", "), 44) : "by the AI"}` : state.notes ? "Your notes are saved" : "Not read by the AI yet"),
      empty: !documents.length && !state.notes && !state.adaptedAt,
    },
  ];
}

function stepRow(db: DbExecutor, stepId: string) {
  const row = db.select().from(hiringSteps).where(eq(hiringSteps.id, stepId)).get();
  if (!row) throw new RoundRequirementsError("That round no longer exists. Reload the page.");
  return row;
}

function write(db: DbExecutor, stepId: string, next: Stored): void {
  db.update(hiringSteps).set({ requirements: isEmpty(next) ? null : next }).where(eq(hiringSteps.id, stepId)).run();
}

/** Keeps only the sources and ticks that still belong to a line of the playbook. */
function prune(r: Stored, typical: RoundPlaybook): Stored {
  const p = r.playbook ?? typical;
  const all = new Set(PLAYBOOK_LISTS.flatMap((l) => p[l].map(key)));
  const prep = new Set(p.prep.map(key));
  const bring = new Set(p.bring.map(key));
  const tagged = new Set([...all, ...r.questions.map(key)]);
  const parts = new Set(r.agenda.map((a) => key(a.name)));
  const asked = new Set(r.questions.map(key));
  return {
    ...r,
    cites: r.cites.filter((c) => all.has(key(c.text))),
    done: r.done.filter((d) => prep.has(key(d))),
    ready: r.ready.filter((d) => bring.has(key(d))),
    parts: Object.fromEntries(Object.entries(r.parts).filter(([text, part]) => tagged.has(text) && parts.has(key(part)))),
    // A replaced line that is back on the round is no longer "replaced".
    replaced: r.replaced.filter((x) => !p[x.list].some((l) => key(l) === key(x.text))),
    banked: Object.fromEntries(Object.entries(r.banked).filter(([text]) => asked.has(text))),
  };
}

/** Saves this round's own requirements; a version equal to its kind's goes back to following the kind. */
export function saveRoundPlaybook(db: DbExecutor, stepId: string, input: unknown): void {
  const row = stepRow(db, stepId);
  const cleaned = cleanPlaybook(input);
  if (!cleaned) throw new RoundRequirementsError("Write at least one line before saving.");
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const r = normalizeRequirements(row.requirements);
  write(db, stepId, prune({ ...r, playbook: samePlaybook(cleaned, typical) ? null : cleaned }, typical));
}

/** Back to the kind's requirements. Notes, ticks on lines that remain and the round's documents stay. */
export function resetRoundPlaybook(db: DbExecutor, stepId: string): void {
  const row = stepRow(db, stepId);
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const r = normalizeRequirements(row.requirements);
  write(db, stepId, prune({ ...r, playbook: null, cites: [], unclear: [], questions: [], proposal: null, adaptedAt: null, adaptedFrom: [], agenda: [], tests: null, replaced: [], order: {} }, typical));
}

export function saveRoundNotes(db: DbExecutor, stepId: string, notes: string): void {
  const row = stepRow(db, stepId);
  const text = notes.replace(/\r\n/g, "\n").trim().slice(0, MAX_ROUND_NOTES_CHARS);
  write(db, stepId, { ...normalizeRequirements(row.requirements), notes: text || null });
}

/** Ticks or unticks one prep step or one deliverable of the round. */
export function setLineDone(db: DbExecutor, stepId: string, list: "prep" | "bring", line: string, done: boolean): void {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const match = (r.playbook ?? typical)[list].find((p) => key(p) === key(line));
  if (!match) throw new RoundRequirementsError(list === "prep" ? "That prep step is no longer on this round. Reload the page." : "That deliverable is no longer on this round. Reload the page.");
  const field = list === "prep" ? "done" : "ready";
  const rest = r[field].filter((d) => key(d) !== key(match));
  write(db, stepId, { ...r, [field]: done ? [...rest, match] : rest });
}

export function setPrepDone(db: DbExecutor, stepId: string, line: string, done: boolean): void {
  setLineDone(db, stepId, "prep", line, done);
}

/** The lists of a round that are edited one line at a time. */
export const EDIT_LISTS = [...PLAYBOOK_LISTS, "questions", "unclear"] as const;
export type EditList = (typeof EDIT_LISTS)[number];
export const isEditList = (v: unknown): v is EditList => typeof v === "string" && (EDIT_LISTS as readonly string[]).includes(v);

const tidy = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_PLAYBOOK_LINE_CHARS);
const LIST_LIMIT: Record<EditList, number> = { asks: MAX_PLAYBOOK_LINES, judged: MAX_PLAYBOOK_LINES, bring: MAX_PLAYBOOK_LINES, prep: MAX_PLAYBOOK_LINES, questions: MAX_ROUND_QUESTIONS, unclear: MAX_PLAYBOOK_LINES };

/**
 * Changes one list of a round: fn gets its lines and returns the new ones.
 * A list of requirements makes the round's own version; one equal to its
 * kind's goes back to following the kind.
 */
function editList(db: DbExecutor, stepId: string, list: EditList, fn: (lines: string[], r: Stored) => { lines: string[]; r?: Stored }): void {
  const row = stepRow(db, stepId);
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const before = normalizeRequirements(row.requirements);
  if (list === "questions" || list === "unclear") {
    const out = fn([...before[list]], before);
    write(db, stepId, prune({ ...(out.r ?? before), [list]: out.lines }, typical));
    return;
  }
  const current = before.playbook ?? typical;
  const out = fn([...current[list]], before);
  const playbook = cleanPlaybook({ ...current, [list]: out.lines });
  write(db, stepId, prune({ ...(out.r ?? before), playbook: playbook && !samePlaybook(playbook, typical) ? playbook : null }, typical));
}

const omit = <T,>(map: Record<string, T>, k: string): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([x]) => x !== k));
const without = (map: Record<string, string>, k: string): Record<string, string> => Object.fromEntries(Object.entries(map).filter(([x]) => x !== k));

const withPart = (r: Stored, text: string, part: string | null | undefined): Stored => {
  if (part === undefined) return r;
  const name = part ? r.agenda.find((a) => key(a.name) === key(part))?.name : undefined;
  const parts = without(r.parts, key(text));
  if (name) parts[key(text)] = name;
  return { ...r, parts };
};

/** Adds one line to a list of the round. part is an agenda part's name, or empty for the whole round. */
export function addRoundLine(db: DbExecutor, stepId: string, list: EditList, text: string, part?: string | null): void {
  const line = tidy(text);
  if (!line) throw new RoundRequirementsError("Write the line before adding it.");
  editList(db, stepId, list, (lines, r) => {
    if (lines.some((l) => key(l) === key(line))) throw new RoundRequirementsError("That line is already on this round.");
    if (lines.length >= LIST_LIMIT[list]) throw new RoundRequirementsError(`A round holds at most ${LIST_LIMIT[list]} lines here. Remove one first.`);
    return { lines: [...lines, line], r: withPart(r, line, part) };
  });
}

export function removeRoundLine(db: DbExecutor, stepId: string, list: EditList, text: string): void {
  editList(db, stepId, list, (lines) => ({ lines: lines.filter((l) => key(l) !== key(text)) }));
}

/** Rewords one line, keeping its place, its tick, its part and (when the words did not change) its source. */
export function editRoundLine(db: DbExecutor, stepId: string, list: EditList, old: string, text: string, part?: string | null): void {
  const line = tidy(text);
  if (!line) throw new RoundRequirementsError("A line cannot be empty. Use Remove to take it off.");
  editList(db, stepId, list, (lines, r) => {
    const i = lines.findIndex((l) => key(l) === key(old));
    if (i < 0) throw new RoundRequirementsError("That line is no longer on this round. Reload the page.");
    if (lines.some((l, j) => j !== i && key(l) === key(line))) throw new RoundRequirementsError("That line is already on this round.");
    const was = lines[i] ?? old;
    const next = [...lines];
    next[i] = line;
    const move = (items: string[]) => items.map((d) => (key(d) === key(was) ? line : d));
    let parts = r.parts;
    let banked = r.banked;
    if (key(was) !== key(line)) {
      const tag = parts[key(was)];
      parts = without(parts, key(was));
      if (tag) parts[key(line)] = tag;
      // A reworded question is a new question: the one in the bank keeps the old words.
      banked = without(banked, key(was));
    }
    return { lines: next, r: withPart({ ...r, done: move(r.done), ready: move(r.ready), parts, banked }, line, part) };
  });
}

/** Puts back a line that a document replaced. The line that replaced it stays. */
export function bringBackLine(db: DbExecutor, stepId: string, list: PlaybookList, text: string): void {
  editList(db, stepId, list, (lines, r) => {
    const hit = r.replaced.find((x) => x.list === list && key(x.text) === key(text));
    if (!hit) throw new RoundRequirementsError("That line is no longer listed as replaced. Reload the page.");
    return { lines: lines.some((l) => key(l) === key(hit.text)) ? lines : [...lines, hit.text] };
  });
}


/** `lines` in the order `suggested` had them; lines it does not know keep their place after the known ones. */
function bySuggested(lines: readonly string[], suggested: readonly string[]): string[] {
  const at = new Map(suggested.map((t, i) => [key(t), i] as const));
  return lines
    .map((text, i) => ({ text, rank: at.get(key(text)) ?? suggested.length + i }))
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.text);
}

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => key(x) === key(b[i] ?? ""));

/** Records the order a list had before its first move, and forgets it once the list is back in that order. */
function withOrder(r: Stored, list: EditList, before: readonly string[], after: readonly string[]): Stored {
  const suggested = r.order[list] ?? [...before];
  const order = omit(r.order, list);
  if (!sameOrder(after, bySuggested(after, suggested))) order[list] = suggested;
  return { ...r, order };
}

const clampIndex = (n: number, max: number) => Math.max(0, Math.min(max, Number.isFinite(n) ? Math.trunc(n) : max));

/**
 * Moves one line to another place in its list (`toIndex` counts the lines
 * without the moved one), or to another list of requirements with `toList`.
 * The line keeps its words, source, agenda part and, between prep and
 * deliverables, its tick.
 */
export function moveRoundLine(db: DbExecutor, stepId: string, list: EditList, text: string, toIndex: number, toList: EditList = list): void {
  const gone = "That line is no longer on this round. Reload the page.";
  if (toList === list) {
    editList(db, stepId, list, (lines, r) => {
      const i = lines.findIndex((l) => key(l) === key(text));
      if (i < 0) throw new RoundRequirementsError(gone);
      const rest = lines.filter((_, j) => j !== i);
      const next = [...rest];
      next.splice(clampIndex(toIndex, rest.length), 0, lines[i] as string);
      return { lines: next, r: withOrder(r, list, lines, next) };
    });
    return;
  }
  if (!isPlaybookList(list) || !isPlaybookList(toList)) throw new RoundRequirementsError("A line can only move between the round's lists of requirements.");
  const row = stepRow(db, stepId);
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const r = normalizeRequirements(row.requirements);
  const current = r.playbook ?? typical;
  const line = current[list].find((l) => key(l) === key(text));
  if (!line) throw new RoundRequirementsError(gone);
  if (current[toList].some((l) => key(l) === key(line))) throw new RoundRequirementsError("That line is already in that section.");
  if (current[toList].length >= LIST_LIMIT[toList]) throw new RoundRequirementsError(`A round holds at most ${LIST_LIMIT[toList]} lines there. Remove one first.`);
  const target = [...current[toList]];
  target.splice(clampIndex(toIndex, target.length), 0, line);
  const playbook = cleanPlaybook({ ...current, [list]: current[list].filter((l) => key(l) !== key(line)), [toList]: target });
  // A tick moves with the line where the other list has ticks too.
  const ticked = (list === "prep" ? r.done : list === "bring" ? r.ready : []).some((d) => key(d) === key(line));
  const done = toList === "prep" && ticked ? [...r.done, line] : r.done;
  const ready = toList === "bring" && ticked ? [...r.ready, line] : r.ready;
  write(db, stepId, prune({ ...r, playbook: playbook && !samePlaybook(playbook, typical) ? playbook : null, done, ready }, typical));
}

/** Puts a list back in the order it had before the user dragged its lines. */
export function resetRoundOrder(db: DbExecutor, stepId: string, list: EditList): void {
  editList(db, stepId, list, (lines, r) => {
    const suggested = r.order[list];
    return { lines: suggested ? bySuggested(lines, suggested) : lines, r: { ...r, order: omit(r.order, list) } };
  });
}

/** Moves one part of the agenda to another place (`toIndex` counts the parts without the moved one). */
export function moveAgendaPart(db: DbExecutor, stepId: string, name: string, toIndex: number): void {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  const i = r.agenda.findIndex((a) => key(a.name) === key(name));
  if (i < 0) throw new RoundRequirementsError("That part is no longer on the agenda. Reload the page.");
  const rest = r.agenda.filter((_, j) => j !== i);
  rest.splice(clampIndex(toIndex, rest.length), 0, r.agenda[i] as RoundAgendaPart);
  write(db, stepId, { ...r, agenda: rest });
}

/** Saves the round's agenda: its parts in order, each with minutes or none. */
export function saveAgenda(db: DbExecutor, stepId: string, agenda: unknown): void {
  const row = stepRow(db, stepId);
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const seen = new Set<string>();
  const parts = cleanAgenda(agenda).filter((a) => (seen.has(key(a.name)) ? false : (seen.add(key(a.name)), true)));
  write(db, stepId, prune({ ...normalizeRequirements(row.requirements), agenda: parts }, typical));
}

/** Agenda parts from a form: one per line, "Name, 25" or "Name | 25 | what happens". */
export function parseAgendaText(text: string): RoundAgendaPart[] {
  return text
    .split(/\r?\n/)
    .flatMap((raw) => {
      const bits = raw.includes("|") ? raw.split("|") : (/^(.*?)[,:]?\s+(\d+)\s*(?:min(?:utes)?\.?)?\s*$/i.exec(raw.trim())?.slice(1, 3) ?? [raw]);
      const name = (bits[0] ?? "").trim();
      const minutes = Number.parseInt((bits[1] ?? "").trim(), 10);
      const rank = Number.parseInt((bits[3] ?? "").trim(), 10);
      const part = { name, minutes: Number.isFinite(minutes) ? minutes : null, note: (bits[2] ?? "").trim() };
      return name ? [Number.isFinite(rank) ? { ...part, rank } : part] : [];
    });
}

/** Sets how much one agenda part matters: 1 is the main part; null goes back to judging it by its length. */
export function setAgendaRank(db: DbExecutor, stepId: string, name: string, rank: number | null): void {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  if (!r.agenda.some((a) => key(a.name) === key(name))) throw new RoundRequirementsError("That agenda part is no longer on this round.");
  const agenda = cleanAgenda(
    r.agenda.map((a) => {
      if (key(a.name) !== key(name)) return a;
      const rest: RoundAgendaPart = { name: a.name, minutes: a.minutes, note: a.note };
      return rank === null ? rest : { ...rest, rank };
    }),
  );
  write(db, stepId, { ...r, agenda });
}

export function saveRoundTests(db: DbExecutor, stepId: string, tests: string): void {
  const row = stepRow(db, stepId);
  write(db, stepId, { ...normalizeRequirements(row.requirements), tests: tests.replace(/\s+/g, " ").trim().slice(0, 400) || null });
}

/** Chooses the sections this round shows as boxes; null follows its kind's choice again. */
export function saveRoundPins(db: DbExecutor, stepId: string, pins: readonly string[] | null): void {
  const row = stepRow(db, stepId);
  write(db, stepId, { ...normalizeRequirements(row.requirements), pins: pins === null ? null : cleanPins(pins) });
}

/**
 * Adds the round's questions to expect to the question bank, tagged with the
 * job, so they can be practiced. One that is already there is left alone.
 * Returns how many were added.
 */
export function bankRoundQuestions(db: AppDatabase, stepId: string, only?: string): number {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  const banked = { ...r.banked };
  const kind = roundKind(row.kind);
  let added = 0;
  for (const text of r.questions) {
    if (only !== undefined && key(only) !== key(text)) continue;
    if (banked[key(text)] || text.trim().length < 5) continue;
    const id = addQuestion(db, { text, category: "situational", roleId: row.roleId, theme: `Expected in: ${row.name}`.slice(0, 200) }).questionId;
    // Predicted from the round's documents, not asked in a real interview; tagged with the kind so the round finds it.
    db.update(questions)
      .set({ isSynthetic: true, askedIn: kind ? [kind.label] : [] })
      .where(eq(questions.id, id))
      .run();
    banked[key(text)] = id;
    added += 1;
  }
  if (added) write(db, stepId, { ...r, banked });
  return added;
}

/**
 * The question bank ids to drill for this round's questions, adding to the bank
 * any that are not there yet. only limits it to one question.
 */
export function drillRoundQuestions(db: AppDatabase, stepId: string, only?: string): string[] {
  bankRoundQuestions(db, stepId, only);
  const r = normalizeRequirements(stepRow(db, stepId).requirements);
  return r.questions
    .filter((text) => only === undefined || key(only) === key(text))
    .map((text) => r.banked[key(text)])
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

export interface RoundDocument {
  id: string;
  title: string;
  /** Characters of text the app could read from it; 0 when it has none (a scan, an image). */
  chars: number;
}

/** The job documents attached to this round. */
export function roundDocuments(db: DbExecutor, stepId: string): RoundDocument[] {
  return db
    .select({ id: jobFiles.id, title: jobFiles.title, text: jobFiles.text })
    .from(jobFiles)
    .where(eq(jobFiles.hiringStepId, stepId))
    .all()
    .map((f) => ({ id: f.id, title: f.title, chars: f.text?.trim().length ?? 0 }));
}

/** Round documents for every round of a job, by step id. */
export function roundDocumentsForJob(db: DbExecutor, roleId: string): Map<string, RoundDocument[]> {
  const out = new Map<string, RoundDocument[]>();
  for (const f of db
    .select({ id: jobFiles.id, title: jobFiles.title, text: jobFiles.text, stepId: jobFiles.hiringStepId })
    .from(jobFiles)
    .where(and(eq(jobFiles.roleId, roleId), isNotNull(jobFiles.hiringStepId)))
    .all()) {
    if (!f.stepId) continue;
    out.set(f.stepId, [...(out.get(f.stepId) ?? []), { id: f.id, title: f.title, chars: f.text?.trim().length ?? 0 }]);
  }
  return out;
}

/**
 * Has the AI read the round's documents and notes and propose how to adapt
 * its requirements. The proposal is stored on the round until the user adds
 * or discards it. Returns how many lines it proposes to add.
 */
export async function adaptRound(db: AppDatabase, client: ClaudeClient, stepId: string): Promise<number> {
  const row = stepRow(db, stepId);
  const kind = roundKind(row.kind);
  const job = db.select({ title: roles.title, company: companies.name }).from(roles).leftJoin(companies, eq(roles.companyId, companies.id)).where(eq(roles.id, row.roleId)).get();
  const state = roundState(kind, row.requirements, kindEdits(db));
  const documents = db
    .select({ title: jobFiles.title, text: jobFiles.text })
    .from(jobFiles)
    .where(eq(jobFiles.hiringStepId, stepId))
    .all()
    .flatMap((f) => (f.text?.trim() ? [{ title: f.title, text: f.text }] : []));
  const notes = [row.notes, state.notes].filter((n): n is string => Boolean(n?.trim())).join("\n\n");
  const proposal = await adaptRoundRequirements(client, {
    jobTitle: job?.title ?? "A job",
    company: job?.company ?? null,
    roundName: row.name,
    kindLabel: kind?.label ?? null,
    who: row.who,
    format: roundFormatsLabel(row.format),
    minutes: row.minutes,
    playbook: state.playbook,
    notes,
    documents,
  });
  // Read again: the user may have edited the round while the model worked.
  const fresh = stepRow(db, stepId);
  write(db, stepId, { ...normalizeRequirements(fresh.requirements), proposal });
  return proposal.add.length + proposal.drop.length + (proposal.agenda?.length ? 1 : 0);
}

export interface AdaptPicks {
  /** Indexes into proposal.add and proposal.drop. */
  add: readonly number[];
  drop: readonly number[];
  how: boolean;
  rehearse: boolean;
  /** Take the agenda, what the round tests, and the length and format the documents give. */
  agenda?: boolean;
  tests?: boolean;
  logistics?: boolean;
}

/**
 * Applies the ticked parts of the AI's proposal to the round's own
 * requirements. A ticked line that replaces a typical one takes its place in
 * the list; the typical line is kept aside so it can be brought back.
 * Returns how many things changed.
 */
export function applyAdapt(db: DbExecutor, stepId: string, picks: AdaptPicks): number {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  const proposal = r.proposal;
  if (!proposal) throw new RoundRequirementsError("There is nothing from the AI to add. Run Adapt from documents again.");
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const current = r.playbook ?? typical;
  const next: RoundPlaybook = { ...current, asks: [...current.asks], judged: [...current.judged], bring: [...current.bring], prep: [...current.prep] };
  const cites: RoundCite[] = [...r.cites];
  const replaced = [...r.replaced];
  const parts = { ...r.parts };
  // A new read keeps the importance you gave a part that is still there under the same name.
  const ranks = new Map(r.agenda.flatMap((a) => (a.rank ? [[key(a.name), a.rank] as const] : [])));
  const agenda =
    picks.agenda && proposal.agenda?.length
      ? cleanAgenda(proposal.agenda).map((a) => (ranks.has(key(a.name)) ? { ...a, rank: ranks.get(key(a.name)) } : a))
      : r.agenda;
  const partName = (raw: string | undefined) => (raw ? agenda.find((a) => key(a.name) === key(raw))?.name : undefined);
  let changed = 0;
  if (agenda !== r.agenda) changed += 1;
  for (const i of new Set(picks.drop)) {
    const d = proposal.drop[i];
    if (!d) continue;
    const before = next[d.list].length;
    next[d.list] = next[d.list].filter((l) => key(l) !== key(d.text));
    if (next[d.list].length !== before) changed += 1;
  }
  for (const i of [...new Set(picks.add)].sort((a, b) => a - b)) {
    const a = proposal.add[i];
    if (!a || next[a.list].some((l) => key(l) === key(a.text))) continue;
    const at = a.replaces ? next[a.list].findIndex((l) => key(l) === key(a.replaces ?? "")) : -1;
    if (at >= 0) {
      const old = next[a.list][at] ?? a.replaces ?? "";
      next[a.list][at] = a.text;
      if (!replaced.some((x) => x.list === a.list && key(x.text) === key(old))) replaced.push({ list: a.list, text: old, by: a.text });
    } else {
      next[a.list].push(a.text);
    }
    if (a.found && a.quote) cites.push({ text: a.text, quote: a.quote, from: a.from || NOTES_SOURCE });
    const part = partName(a.part);
    if (part) parts[key(a.text)] = part;
    changed += 1;
  }
  if (picks.how && proposal.how) {
    next.how = proposal.how;
    changed += 1;
  }
  if (picks.rehearse && proposal.rehearse) {
    next.rehearse = proposal.rehearse;
    changed += 1;
  }
  const tests = picks.tests && proposal.tests ? proposal.tests : r.tests;
  if (tests !== r.tests) changed += 1;
  for (const q of proposal.questions) {
    const part = partName(proposal.questionParts?.[key(q)]);
    if (part) parts[key(q)] = part;
  }
  if (picks.logistics) {
    const formats = joinRoundFormats(parseRoundFormats(proposal.formats ?? []));
    const set = { ...(proposal.minutes ? { minutes: proposal.minutes } : {}), ...(formats ? { format: formats } : {}) };
    if (Object.keys(set).length) {
      db.update(hiringSteps).set(set).where(eq(hiringSteps.id, stepId)).run();
      changed += 1;
    }
  }
  const playbook = cleanPlaybook(next);
  write(
    db,
    stepId,
    prune(
      {
        ...r,
        playbook: playbook && !samePlaybook(playbook, typical) ? playbook : null,
        cites,
        // A list you put in your own order keeps it for the lines that stay; new lines follow.
        unclear: r.order.unclear ? bySuggested(proposal.unclear, r.unclear) : proposal.unclear,
        questions: r.order.questions ? bySuggested(proposal.questions, r.questions) : proposal.questions,
        order: Object.fromEntries(
          Object.entries(r.order).map(([k, v]) => (k === "unclear" ? [k, proposal.unclear] : k === "questions" ? [k, proposal.questions] : [k, v])),
        ),
        proposal: null,
        adaptedAt: new Date().toISOString(),
        adaptedFrom: proposal.read,
        agenda,
        tests,
        parts,
        replaced,
      },
      typical,
    ),
  );
  return changed;
}

export function discardAdapt(db: DbExecutor, stepId: string): void {
  const row = stepRow(db, stepId);
  write(db, stepId, { ...normalizeRequirements(row.requirements), proposal: null });
}
