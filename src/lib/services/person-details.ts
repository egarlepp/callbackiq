import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { findPersonDetails } from "../ai/person-details";
import type { AppDatabase, DbExecutor } from "../db/client";
import {
  companies,
  interviewers,
  interviewRounds,
  PERSON_DETAIL_KINDS,
  personDetails,
  type PersonDetailKind,
  type PersonFinding,
  roundInterviewers,
  sourceDocuments,
} from "../db/schema";
import { transcriptTimes } from "../ingest/transcript-times";
import { CANDIDATE_NAME } from "../ingest/transcript-speakers";
import { partsFingerprint } from "../ingest/speaker-edits";
import { PERSON_DETAIL_LABELS } from "../people/detail-kinds";

/*
 * What interviewers said about themselves: found in a transcript by Claude,
 * ticked by the user, and kept on that person in the company's people.
 */

export { PERSON_DETAIL_HINTS, PERSON_DETAIL_LABELS } from "../people/detail-kinds";

export type PersonDetailsErrorCode = "NOT_FOUND" | "NO_TEXT" | "NO_PERSON" | "CHANGED";

const MESSAGES: Record<PersonDetailsErrorCode, string> = {
  NOT_FOUND: "That transcript no longer exists.",
  NO_TEXT: "That import has no text to read.",
  NO_PERSON: "Pick who said it from the company's people.",
  CHANGED: "The transcript changed while Claude was reading it. Run it again.",
};

export class PersonDetailsError extends Error {
  readonly code: PersonDetailsErrorCode;
  constructor(code: PersonDetailsErrorCode) {
    super(MESSAGES[code]);
    this.name = "PersonDetailsError";
    this.code = code;
  }
}

export interface PersonChoice {
  id: string;
  name: string;
  title: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string) => norm(s).split(" ").filter((t) => t.length > 1);

/**
 * The person a name in a transcript is: the same full name, else the only
 * person whose first name (or last name) it is. Null when no one or more
 * than one fits, so the user picks.
 */
export function matchPerson(name: string, people: readonly PersonChoice[]): string | null {
  const key = norm(name);
  if (!key || key === norm(CANDIDATE_NAME)) return null;
  const exact = people.filter((p) => norm(p.name) === key);
  if (exact.length === 1) return exact[0]?.id ?? null;
  if (exact.length > 1) return null;
  const said = tokens(name);
  if (!said.length) return null;
  const fits = people.filter((p) => {
    const t = tokens(p.name);
    return said.every((w) => t.includes(w));
  });
  return fits.length === 1 ? (fits[0]?.id ?? null) : null;
}

/**
 * Who a detail from this source can be about: the company's people, with
 * the interview's panel first. Without a company, the panel alone.
 */
export function sourcePeople(db: DbExecutor, docId: string): PersonChoice[] {
  const doc = db.select({ companyId: sourceDocuments.companyId, roundId: sourceDocuments.roundId }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc) return [];
  const panel = doc.roundId
    ? db
        .select({ id: interviewers.id, name: interviewers.name, title: interviewers.title })
        .from(roundInterviewers)
        .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
        .where(eq(roundInterviewers.roundId, doc.roundId))
        .orderBy(asc(interviewers.name))
        .all()
    : [];
  const company = doc.companyId
    ? db
        .select({ id: interviewers.id, name: interviewers.name, title: interviewers.title })
        .from(interviewers)
        .where(eq(interviewers.companyId, doc.companyId))
        .orderBy(asc(interviewers.name))
        .all()
    : [];
  const seen = new Set<string>();
  return [...panel, ...company].filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
}

/** The source as numbered parts: the labeled speakers when there are any, else its paragraphs with no names. */
export function sourceParts(doc: Pick<typeof sourceDocuments.$inferSelect, "speakers" | "parsedText">): {
  parts: { name: string; text: string }[];
  startMs: number[];
  exact: boolean;
} {
  if (doc.speakers?.parts.length) {
    const names = new Map(doc.speakers.speakers.map((s) => [s.id, s.name]));
    const times = transcriptTimes(doc.speakers.parts);
    return { parts: doc.speakers.parts.map((p) => ({ name: names.get(p.speaker) ?? "", text: p.text })), startMs: times.startMs, exact: times.exact };
  }
  const text = (doc.parsedText ?? "").replace(/\r\n?/g, "\n").trim();
  const blocks = text.split(/\n\s*\n/).length > 1 ? text.split(/\n\s*\n/) : text.split("\n");
  const parts = blocks.map((b) => b.replace(/\s+/g, " ").trim()).filter(Boolean).map((t) => ({ name: "", text: t }));
  const times = transcriptTimes(parts);
  return { parts, startMs: times.startMs, exact: false };
}

/**
 * Has Claude read a transcript (or notes) for what the interviewers said
 * about themselves, and keeps what it found for the user to tick. Returns how
 * many details it found.
 */
export async function runPersonDetails(db: AppDatabase, client: ClaudeClient, docId: string, now: Date = new Date()): Promise<number> {
  const load = () => db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  const doc = load();
  if (!doc) throw new PersonDetailsError("NOT_FOUND");
  if (!doc.parsedText?.trim() && !doc.speakers?.parts.length) throw new PersonDetailsError("NO_TEXT");
  const before = doc.speakers ? partsFingerprint(doc.speakers.parts) : doc.parsedText;
  const { parts, startMs, exact } = sourceParts(doc);
  const people = sourcePeople(db, docId);
  const round = doc.roundId ? db.select({ name: interviewRounds.name }).from(interviewRounds).where(eq(interviewRounds.id, doc.roundId)).get() : undefined;
  const company = doc.companyId ? db.select({ name: companies.name }).from(companies).where(eq(companies.id, doc.companyId)).get() : undefined;
  const found = await findPersonDetails(client, {
    parts,
    startMs,
    exact,
    panel: [...new Set([...people.map((p) => p.name), ...doc.interviewerHints])].slice(0, 20),
    round: round?.name ?? null,
    company: company?.name ?? null,
  });
  const after = load();
  if (!after) throw new PersonDetailsError("NOT_FOUND");
  if ((after.speakers ? partsFingerprint(after.speakers.parts) : after.parsedText) !== before) throw new PersonDetailsError("CHANGED");
  const items: PersonFinding[] = found.map((f) => ({
    kind: f.kind,
    detail: f.detail,
    quote: f.quote,
    speaker: f.speaker,
    interviewerId: matchPerson(f.speaker, people),
    // Notes have no timeline, so a time would only be a guess at where on the page it was.
    atMs: doc.kind === "notes" ? null : (startMs[f.part] ?? null),
    estimated: !exact,
  }));
  db.update(sourceDocuments)
    .set({ personFindings: { items, createdAt: now.toISOString() } })
    .where(eq(sourceDocuments.id, docId))
    .run();
  return items.length;
}

export interface FindingsView {
  items: (PersonFinding & { index: number; already: boolean })[];
  people: PersonChoice[];
  createdAt: string;
}

/** What Claude found in a source and is waiting for the user, with who each could be about. */
export function findingsView(db: AppDatabase, docId: string): FindingsView | null {
  const doc = db.select({ findings: sourceDocuments.personFindings }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc?.findings) return null;
  const people = sourcePeople(db, docId);
  const known = new Set(people.map((p) => p.id));
  const kept = people.length
    ? db.select({ interviewerId: personDetails.interviewerId, detail: personDetails.detail }).from(personDetails).where(inArray(personDetails.interviewerId, [...known])).all()
    : [];
  const keys = new Set(kept.map((k) => `${k.interviewerId}|${norm(k.detail)}`));
  return {
    createdAt: doc.findings.createdAt,
    people,
    items: doc.findings.items.map((it, index) => {
      const interviewerId = it.interviewerId && known.has(it.interviewerId) ? it.interviewerId : null;
      return { ...it, index, interviewerId, already: Boolean(interviewerId && keys.has(`${interviewerId}|${norm(it.detail)}`)) };
    }),
  };
}

const pickSchema = z.object({
  index: z.number().int().min(0),
  keep: z.boolean(),
  interviewerId: z.string().max(64).nullable(),
  kind: z.enum(PERSON_DETAIL_KINDS),
  detail: z.string().trim().max(400),
});
export const findingPicksSchema = z.array(pickSchema).max(200);
export type FindingPick = z.infer<typeof pickSchema>;

/**
 * Keeps the ticked findings on the people picked for them, then clears the
 * list. A ticked line with no person is refused, so nothing ends up on the
 * wrong one. A line already kept on that person is not added twice. Returns
 * how many were saved.
 */
export function saveFindings(db: AppDatabase, docId: string, picks: readonly FindingPick[]): number {
  return db.transaction((tx) => {
    const doc = tx.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
    if (!doc) throw new PersonDetailsError("NOT_FOUND");
    const items = doc.personFindings?.items ?? [];
    const allowed = new Set(sourcePeople(tx, docId).map((p) => p.id));
    const keep = picks.filter((p) => p.keep && items[p.index] && p.detail);
    if (keep.some((p) => !p.interviewerId || !allowed.has(p.interviewerId))) throw new PersonDetailsError("NO_PERSON");
    let saved = 0;
    for (const p of keep) {
      const item = items[p.index];
      if (!item || !p.interviewerId) continue;
      if (hasDetail(tx, p.interviewerId, p.detail)) continue;
      tx.insert(personDetails)
        .values({
          interviewerId: p.interviewerId,
          kind: p.kind,
          detail: p.detail,
          quote: item.quote,
          sourceDocId: docId,
          roundId: doc.roundId,
          atMs: item.atMs,
          useInNotes: p.kind === "follow_up",
        })
        .run();
      saved++;
    }
    tx.update(sourceDocuments).set({ personFindings: null }).where(eq(sourceDocuments.id, docId)).run();
    return saved;
  });
}

/** Drops what Claude found without keeping any of it. */
export function discardFindings(db: AppDatabase, docId: string): void {
  db.update(sourceDocuments).set({ personFindings: null }).where(eq(sourceDocuments.id, docId)).run();
}

function hasDetail(db: DbExecutor, interviewerId: string, detail: string): boolean {
  const key = norm(detail);
  return db
    .select({ detail: personDetails.detail })
    .from(personDetails)
    .where(eq(personDetails.interviewerId, interviewerId))
    .all()
    .some((d) => norm(d.detail) === key);
}

export const addDetailSchema = z.object({
  interviewerId: z.string().min(1).max(64),
  kind: z.enum(PERSON_DETAIL_KINDS),
  detail: z.string().trim().min(1, "Write the detail first.").max(400),
  quote: z.string().trim().max(1000).optional(),
  useInNotes: z.boolean().optional(),
});
export type AddDetailInput = z.infer<typeof addDetailSchema>;

/**
 * Adds one detail by hand: from the person's card, or from a part of the
 * transcript in Who said what (with the source and when it was said). The
 * person must be one this source (or company) has. Returns false when the
 * same line is already kept on them.
 */
export function addPersonDetail(
  db: AppDatabase,
  input: AddDetailInput,
  from: { companyId?: string; docId?: string; atMs?: number | null } = {},
): boolean {
  const person = db.select({ id: interviewers.id, companyId: interviewers.companyId }).from(interviewers).where(eq(interviewers.id, input.interviewerId)).get();
  if (!person) throw new PersonDetailsError("NO_PERSON");
  if (from.companyId !== undefined && person.companyId !== from.companyId) throw new PersonDetailsError("NO_PERSON");
  let roundId: string | null = null;
  if (from.docId) {
    if (!sourcePeople(db, from.docId).some((p) => p.id === person.id)) throw new PersonDetailsError("NO_PERSON");
    roundId = db.select({ roundId: sourceDocuments.roundId }).from(sourceDocuments).where(eq(sourceDocuments.id, from.docId)).get()?.roundId ?? null;
  }
  if (hasDetail(db, person.id, input.detail)) return false;
  db.insert(personDetails)
    .values({
      interviewerId: person.id,
      kind: input.kind,
      detail: input.detail,
      quote: input.quote?.trim() || null,
      sourceDocId: from.docId ?? null,
      roundId,
      atMs: from.atMs ?? null,
      useInNotes: input.useInNotes ?? input.kind === "follow_up",
    })
    .run();
  return true;
}

/** Turns "use in thank-you notes" on or off for one detail of a person at this company. */
export function setDetailInNotes(db: AppDatabase, companyId: string, detailId: string, on: boolean): void {
  const row = detailAt(db, companyId, detailId);
  db.update(personDetails).set({ useInNotes: on }).where(eq(personDetails.id, row.id)).run();
}

export function deletePersonDetail(db: AppDatabase, companyId: string, detailId: string): void {
  const row = detailAt(db, companyId, detailId);
  db.delete(personDetails).where(eq(personDetails.id, row.id)).run();
}

function detailAt(db: AppDatabase, companyId: string, detailId: string) {
  const row = db
    .select({ id: personDetails.id })
    .from(personDetails)
    .innerJoin(interviewers, eq(personDetails.interviewerId, interviewers.id))
    .where(and(eq(personDetails.id, detailId), eq(interviewers.companyId, companyId)))
    .get();
  if (!row) throw new PersonDetailsError("NOT_FOUND");
  return row;
}

export interface PersonDetailView {
  id: string;
  interviewerId: string;
  kind: PersonDetailKind;
  detail: string;
  quote: string | null;
  atMs: number | null;
  useInNotes: boolean;
  sourceDocId: string | null;
  /** The interview it came up in. */
  round: { id: string; roleId: string; name: string; date: string } | null;
  createdAt: Date;
}

/** Every kept detail for these people, by person, in kind order then newest first. */
export function detailsForPeople(db: DbExecutor, ids: readonly string[]): Map<string, PersonDetailView[]> {
  const out = new Map<string, PersonDetailView[]>();
  if (!ids.length) return out;
  const rows = db
    .select({ d: personDetails, round: { id: interviewRounds.id, roleId: interviewRounds.roleId, name: interviewRounds.name, date: interviewRounds.date } })
    .from(personDetails)
    .leftJoin(interviewRounds, eq(personDetails.roundId, interviewRounds.id))
    .where(inArray(personDetails.interviewerId, [...ids]))
    .orderBy(desc(personDetails.createdAt))
    .all();
  const order = (k: PersonDetailKind) => PERSON_DETAIL_KINDS.indexOf(k);
  for (const { d, round } of rows.sort((a, b) => order(a.d.kind) - order(b.d.kind))) {
    const list = out.get(d.interviewerId) ?? [];
    list.push({
      id: d.id,
      interviewerId: d.interviewerId,
      kind: d.kind,
      detail: d.detail,
      quote: d.quote,
      atMs: d.atMs,
      useInNotes: d.useInNotes,
      sourceDocId: d.sourceDocId,
      round: round?.id ? round : null,
      createdAt: d.createdAt,
    });
    out.set(d.interviewerId, list);
  }
  return out;
}

/** Details grouped by kind, in kind order, for showing on a card. */
export function groupDetails(details: readonly PersonDetailView[]): { kind: PersonDetailKind; label: string; details: PersonDetailView[] }[] {
  return PERSON_DETAIL_KINDS.map((kind) => ({ kind, label: PERSON_DETAIL_LABELS[kind], details: details.filter((d) => d.kind === kind) })).filter((g) => g.details.length);
}

/** What Claude may use in a thank-you note to each of these people: only details with "use in thank-you notes" on. */
export function noteDetails(db: DbExecutor, ids: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [id, list] of detailsForPeople(db, ids)) {
    const lines = list.filter((d) => d.useInNotes).map((d) => `${PERSON_DETAIL_LABELS[d.kind]}: ${d.detail}`);
    if (lines.length) out.set(id, lines.slice(0, 8));
  }
  return out;
}

/** The details already kept from this source, with whom they are on. */
export function detailsFromSource(db: AppDatabase, docId: string): { id: string; kind: PersonDetailKind; detail: string; person: { id: string; name: string; companyId: string | null } }[] {
  return db
    .select({ id: personDetails.id, kind: personDetails.kind, detail: personDetails.detail, person: { id: interviewers.id, name: interviewers.name, companyId: interviewers.companyId } })
    .from(personDetails)
    .innerJoin(interviewers, eq(personDetails.interviewerId, interviewers.id))
    .where(eq(personDetails.sourceDocId, docId))
    .orderBy(asc(interviewers.name), desc(personDetails.createdAt))
    .all();
}
