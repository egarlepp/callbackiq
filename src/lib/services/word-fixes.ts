import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { companies, roles, sourceDocuments, wordFixes } from "../db/schema";
import { renderSpeakers } from "../ingest/transcript-speakers";
import { type AppliedFix, fixText, isUsefulFix, mergeApplied, normalizePhrase, tidyReplacement, type WordFix } from "../ingest/word-fixes";

/*
 * The user's word-fix list (see ingest/word-fixes.ts): learned from their
 * fixes to transcripts, edited on Settings, Word fixes, and put into
 * recordings as they are imported. A fix for one company is used as soon as
 * it is learned; a fix for every transcript waits until the user has made it
 * in two transcripts, or approves it, so one odd edit can't change every
 * future import.
 */

export type WordFixErrorCode = "NOT_A_FIX" | "NOT_FOUND" | "NO_SPEAKERS";

const MESSAGES: Record<WordFixErrorCode, string> = {
  NOT_A_FIX: "A word fix needs the heard words (up to 3) and different correct words (up to 4).",
  NOT_FOUND: "That word fix no longer exists.",
  NO_SPEAKERS: "Label the speakers first: word fixes change the labelled transcript, so Undo speaker labels can put the words back.",
};

export class WordFixError extends Error {
  readonly code: WordFixErrorCode;
  constructor(code: WordFixErrorCode) {
    super(MESSAGES[code]);
    this.name = "WordFixError";
    this.code = code;
  }
}

/** The most words offered to a speech model as a hint (Whisper's prompt is short). */
export const MAX_VOCABULARY = 30;

type Row = typeof wordFixes.$inferSelect;

/** True when a fix is put into imports: on, and for one company, approved, or made in two transcripts. */
export function isActive(row: Pick<Row, "enabled" | "trusted" | "companyId" | "seenIn">): boolean {
  return row.enabled && (row.trusted || row.companyId !== null || row.seenIn >= 2);
}

export interface WordFixView extends Row {
  companyName: string | null;
  active: boolean;
}

/** Every fix, newest first, with its company's name and whether it is in use. */
export function listWordFixes(db: AppDatabase): WordFixView[] {
  return db
    .select({ fix: wordFixes, companyName: companies.name })
    .from(wordFixes)
    .leftJoin(companies, eq(wordFixes.companyId, companies.id))
    .orderBy(asc(wordFixes.heard))
    .all()
    .map(({ fix, companyName }) => ({ ...fix, companyName, active: isActive(fix) }));
}

/** The fixes in use for a transcript of this company (or none): the company's own, then everyone's. */
export function activeFixes(db: AppDatabase, companyId: string | null): WordFix[] {
  return db
    .select()
    .from(wordFixes)
    .where(companyId ? or(isNull(wordFixes.companyId), eq(wordFixes.companyId, companyId)) : isNull(wordFixes.companyId))
    .all()
    .filter(isActive)
    .sort((a, b) => (a.companyId ? 0 : 1) - (b.companyId ? 0 : 1))
    .map((r) => ({ heard: r.heard, replacement: r.replacement, ...(r.capitalized ? { capitalized: true } : {}) }));
}

/** Correct words worth telling the speech model to expect: the fixes in use, then `extra` (company and people's names). */
export function vocabulary(db: AppDatabase, companyId: string | null, extra: readonly (string | null | undefined)[] = []): string[] {
  const seen = new Set<string>();
  return [...activeFixes(db, companyId).map((f) => f.replacement), ...extra]
    .map((w) => (w ?? "").trim())
    .filter((w) => {
      const key = w.toLowerCase();
      if (!w || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_VOCABULARY);
}

function findSame(db: AppDatabase, fix: WordFix, companyId: string | null): Row | undefined {
  return db
    .select()
    .from(wordFixes)
    .where(
      and(
        eq(wordFixes.heard, fix.heard),
        eq(wordFixes.replacement, fix.replacement),
        companyId ? eq(wordFixes.companyId, companyId) : isNull(wordFixes.companyId),
      ),
    )
    .get();
}

/**
 * Remembers fixes the user just made in a transcript. Each fix is kept for
 * the transcript's company (or for every transcript, without one); a fix
 * already known counts one more transcript, once per transcript. A fix the
 * user turned off stays off. Returns how many were new.
 */
export function learnWordFixes(db: AppDatabase, docId: string, companyId: string | null, fixes: readonly WordFix[]): number {
  let added = 0;
  for (const fix of fixes) {
    const same = findSame(db, fix, companyId);
    if (same) {
      if (same.lastDocId !== docId)
        db.update(wordFixes)
          .set({ seenIn: same.seenIn + 1, lastDocId: docId })
          .where(eq(wordFixes.id, same.id))
          .run();
      continue;
    }
    db.insert(wordFixes)
      .values({ heard: fix.heard, replacement: fix.replacement, companyId, capitalized: fix.capitalized === true, lastDocId: docId })
      .run();
    added += 1;
  }
  return added;
}

export const wordFixSchema = z.object({
  heard: z.string().trim().min(1, "Type the words as they were heard").max(80),
  replacement: z.string().trim().min(1, "Type the correct words").max(80),
  /** A company's id, or null for every transcript. */
  companyId: z.string().trim().min(1).max(64).nullable().default(null),
});

/** Adds a fix by hand. It is used straight away, for its company or for every transcript. */
export function addWordFix(db: AppDatabase, input: z.input<typeof wordFixSchema>): void {
  const { heard, replacement, companyId } = wordFixSchema.parse(input);
  if (!isUsefulFix(heard, replacement)) throw new WordFixError("NOT_A_FIX");
  if (companyId && !db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).get())
    throw new WordFixError("NOT_FOUND");
  const fix = { heard: normalizePhrase(heard), replacement: tidyReplacement(replacement) };
  const same = findSame(db, fix, companyId);
  if (same) {
    db.update(wordFixes).set({ trusted: true, enabled: true }).where(eq(wordFixes.id, same.id)).run();
    return;
  }
  db.insert(wordFixes).values({ ...fix, companyId, trusted: true, seenIn: 0 }).run();
}

/** Turns a fix on or off, or approves it for use now. */
export function updateWordFix(db: AppDatabase, id: string, change: { enabled?: boolean; trusted?: boolean }): void {
  const res = db.update(wordFixes).set(change).where(eq(wordFixes.id, id)).run();
  if (res.changes === 0) throw new WordFixError("NOT_FOUND");
}

export function deleteWordFix(db: AppDatabase, id: string): void {
  db.delete(wordFixes).where(eq(wordFixes.id, id)).run();
}

/**
 * The company a recording is being imported for, when it is already known:
 * the job's company, or a company with the typed name. A new company has no
 * fixes yet, so it doesn't matter that this doesn't create one.
 */
export function companyForImport(db: AppDatabase, meta: { roleId: string | null; company: string | null }): string | null {
  if (meta.roleId) return db.select({ companyId: roles.companyId }).from(roles).where(eq(roles.id, meta.roleId)).get()?.companyId ?? null;
  const name = meta.company?.trim();
  if (!name) return null;
  return (
    db
      .select({ id: companies.id })
      .from(companies)
      .where(sql`lower(${companies.name}) = ${name.toLowerCase()}`)
      .get()?.id ?? null
  );
}

/** Adds newly applied fixes to the ones a transcript already records. */
export function withApplied(previous: readonly AppliedFix[] | null | undefined, now: readonly AppliedFix[]): AppliedFix[] {
  return mergeApplied([...(previous ?? []), ...now]);
}

/**
 * Puts the word-fix list into a labelled transcript's words, as if the user
 * had made the changes (so Undo speaker labels puts the words back). Returns
 * what was changed; nothing is saved when nothing matched.
 */
export function fixTranscriptWords(db: AppDatabase, docId: string): AppliedFix[] {
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc) throw new WordFixError("NOT_FOUND");
  if (!doc.speakers) throw new WordFixError("NO_SPEAKERS");
  const fixes = activeFixes(db, doc.companyId);
  const applied: AppliedFix[] = [];
  const parts = doc.speakers.parts.map((p) => {
    const out = fixText(p.text, fixes);
    applied.push(...out.applied);
    return out.text === p.text ? p : { ...p, text: out.text };
  });
  if (!applied.length) return [];
  const speakers = { ...doc.speakers, parts, textEdited: true };
  const parsedText = renderSpeakers(speakers);
  const merged = mergeApplied(applied);
  db.update(sourceDocuments)
    .set({ speakers, parsedText, fixesApplied: withApplied(doc.fixesApplied, merged) })
    .where(eq(sourceDocuments.id, docId))
    .run();
  return merged;
}
