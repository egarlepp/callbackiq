import { and, eq, isNotNull } from "drizzle-orm";
import { adaptRoundRequirements, NOTES_SOURCE } from "../ai/round-adapt";
import type { ClaudeClient } from "../ai/client";
import type { AppDatabase, DbExecutor } from "../db/client";
import { companies, hiringSteps, jobFiles, roles, roundPlaybooks, type RoundAdaptProposal, type RoundCite, type RoundRequirements } from "../db/schema";
import { ROUND_FORMAT_LABELS, isRoundKindKey, roundKind, type RoundFormat, type RoundKind } from "../jobs/round-catalog";
import { PLAYBOOK_LISTS, cleanPlaybook, defaultPlaybook, kindPlaybook, samePlaybook, type PlaybookList, type RoundPlaybook } from "../jobs/round-playbooks";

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

const EMPTY: RoundRequirements = { playbook: null, cites: [], notes: null, done: [], unclear: [], questions: [], proposal: null, adaptedAt: null, adaptedFrom: [] };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** A round's stored requirements, with every field present whatever version wrote it. */
export function normalizeRequirements(stored: RoundRequirements | null | undefined): RoundRequirements {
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
  };
}

const isEmpty = (r: RoundRequirements) => samePlaybookOrNull(r.playbook, null) && !r.cites.length && !r.notes && !r.done.length && !r.unclear.length && !r.questions.length && !r.proposal && !r.adaptedAt;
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
  questions: string[];
  proposal: RoundAdaptProposal | null;
  adaptedAt: string | null;
  adaptedFrom: string[];
}

const key = (s: string) => s.trim().toLowerCase();

/** Everything a round's requirements box shows, from its stored state and its kind. */
export function roundState(kind: RoundKind | null, stored: RoundRequirements | null | undefined, edits: ReadonlyMap<string, RoundPlaybook>): RoundState {
  const r = normalizeRequirements(stored);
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
          if (cite) return { text, origin: "document", quote: cite.quote, from: cite.from };
          return { text, origin: base.has(key(text)) ? "kind" : "round", quote: null, from: null };
        }),
      ];
    }),
  ) as Record<PlaybookList, RequirementLine[]>;
  const done = new Set(r.done.map(key));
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
    questions: r.questions,
    proposal: r.proposal,
    adaptedAt: r.adaptedAt,
    adaptedFrom: r.adaptedFrom,
  };
}

function stepRow(db: DbExecutor, stepId: string) {
  const row = db.select().from(hiringSteps).where(eq(hiringSteps.id, stepId)).get();
  if (!row) throw new RoundRequirementsError("That round no longer exists. Reload the page.");
  return row;
}

function write(db: DbExecutor, stepId: string, next: RoundRequirements): void {
  db.update(hiringSteps).set({ requirements: isEmpty(next) ? null : next }).where(eq(hiringSteps.id, stepId)).run();
}

/** Keeps only the sources and ticks that still belong to a line of the playbook. */
function prune(r: RoundRequirements, typical: RoundPlaybook): RoundRequirements {
  const p = r.playbook ?? typical;
  const all = new Set(PLAYBOOK_LISTS.flatMap((l) => p[l].map(key)));
  const prep = new Set(p.prep.map(key));
  return { ...r, cites: r.cites.filter((c) => all.has(key(c.text))), done: r.done.filter((d) => prep.has(key(d))) };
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
  write(db, stepId, prune({ ...r, playbook: null, cites: [], unclear: [], questions: [], proposal: null, adaptedAt: null, adaptedFrom: [] }, typical));
}

export function saveRoundNotes(db: DbExecutor, stepId: string, notes: string): void {
  const row = stepRow(db, stepId);
  const text = notes.replace(/\r\n/g, "\n").trim().slice(0, MAX_ROUND_NOTES_CHARS);
  write(db, stepId, { ...normalizeRequirements(row.requirements), notes: text || null });
}

/** Ticks or unticks one prep line of the round. */
export function setPrepDone(db: DbExecutor, stepId: string, line: string, done: boolean): void {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const prep = (r.playbook ?? typical).prep;
  const match = prep.find((p) => key(p) === key(line));
  if (!match) throw new RoundRequirementsError("That prep step is no longer on this round. Reload the page.");
  const rest = r.done.filter((d) => key(d) !== key(match));
  write(db, stepId, { ...r, done: done ? [...rest, match] : rest });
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
    format: row.format && row.format in ROUND_FORMAT_LABELS ? ROUND_FORMAT_LABELS[row.format as RoundFormat] : null,
    minutes: row.minutes,
    playbook: state.playbook,
    notes,
    documents,
  });
  // Read again: the user may have edited the round while the model worked.
  const fresh = stepRow(db, stepId);
  write(db, stepId, { ...normalizeRequirements(fresh.requirements), proposal });
  return proposal.add.length;
}

export interface AdaptPicks {
  /** Indexes into proposal.add and proposal.drop. */
  add: readonly number[];
  drop: readonly number[];
  how: boolean;
  rehearse: boolean;
}

/** Adds the ticked parts of the AI's proposal to the round's own requirements. Returns how many lines changed. */
export function applyAdapt(db: DbExecutor, stepId: string, picks: AdaptPicks): number {
  const row = stepRow(db, stepId);
  const r = normalizeRequirements(row.requirements);
  const proposal = r.proposal;
  if (!proposal) throw new RoundRequirementsError("There is nothing from the AI to add. Run Adapt from documents again.");
  const typical = kindPlaybook(roundKind(row.kind), kindEdits(db));
  const current = r.playbook ?? typical;
  const next: RoundPlaybook = { ...current, asks: [...current.asks], judged: [...current.judged], bring: [...current.bring], prep: [...current.prep] };
  const cites: RoundCite[] = [...r.cites];
  let changed = 0;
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
    next[a.list].push(a.text);
    if (a.found && a.quote) cites.push({ text: a.text, quote: a.quote, from: a.from || NOTES_SOURCE });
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
  const playbook = cleanPlaybook(next);
  write(
    db,
    stepId,
    prune(
      {
        ...r,
        playbook: playbook && !samePlaybook(playbook, typical) ? playbook : null,
        cites,
        unclear: proposal.unclear,
        questions: proposal.questions,
        proposal: null,
        adaptedAt: new Date().toISOString(),
        adaptedFrom: proposal.read,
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
