import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { findRepeatedFacts } from "../ai/similar-facts";
import type { AppDatabase, DbExecutor } from "../db/client";
import { answerLibrary, cheatSheets, facts, sourceDocuments, stories, type CheatSheetContent, type FactType } from "../db/schema";
import { FactMatcher, type DedupeCandidate, type FactMatch } from "./fact-dedupe";

/*
 * How imported facts meet the facts already in the profile, for every import
 * that adds facts (CV extraction, LinkedIn ZIP and PDF, playbook proof points):
 *  - word for word the same as a fact you have: not added, counted;
 *  - similar to one: added unverified and flagged with the fact it looks
 *    like. It cannot be verified, alone or in bulk, until the user decides:
 *    keep the one they have, take the new wording, or keep both;
 *  - anything else: added unverified, as before.
 * "Check for similar facts" runs the same test over facts already saved, so
 * repeats from earlier imports can be cleaned up the same way.
 */

export interface ImportFactCandidate extends DedupeCandidate {
  sourceQuote?: string | null;
  /** Set for a proof point: the label its tile shows on the Profile page. */
  proofLabel?: string | null;
  proofNew?: boolean;
}

export interface FactImportResult {
  added: number;
  /** Skipped: the same words as a fact already in the profile, or earlier in this import. */
  same: number;
  /** Added, but flagged as similar to a fact already there, for the user to decide. */
  similar: number;
}

/** Ties on created_at (same millisecond) fall back to insert order. */
const insertOrder = sql`rowid`;

function existingFacts(db: DbExecutor) {
  return db.select({ id: facts.id, type: facts.type, text: facts.text, verified: facts.verified }).from(facts).orderBy(asc(facts.createdAt), insertOrder).all();
}

/** A matcher over every fact in the profile, for review screens that show what an import would flag. */
export function profileMatcher(db: DbExecutor): FactMatcher {
  return new FactMatcher(existingFacts(db));
}

/** Adds imported facts, unverified, skipping exact repeats and flagging similar ones. Call inside the import's transaction. */
export function addImportedFacts(db: DbExecutor, docId: string | null, candidates: readonly ImportFactCandidate[]): FactImportResult {
  const matcher = profileMatcher(db);
  const out: FactImportResult = { added: 0, same: 0, similar: 0 };
  for (const c of candidates) {
    const m = matcher.match(c);
    if (m?.level === "same") {
      out.same += 1;
      // A proof point you already have as a plain fact becomes a proof point.
      if (c.proofLabel && m.existing.id) {
        db.update(facts)
          .set({ proofLabel: c.proofLabel, proofNew: c.proofNew ?? false })
          .where(and(eq(facts.id, m.existing.id), isNull(facts.proofLabel)))
          .run();
      }
      continue;
    }
    const similarToId = m?.existing.id ?? null;
    const similarScore = similarToId && m ? m.score : null;
    const id = db
      .insert(facts)
      .values({
        type: c.type,
        text: c.text,
        sourceQuote: c.sourceQuote ?? null,
        sourceDocId: docId,
        verified: false,
        similarToId,
        similarScore,
        proofLabel: c.proofLabel ?? null,
        proofNew: c.proofNew ?? false,
      })
      .returning({ id: facts.id })
      .get().id;
    matcher.add({ id, type: c.type, text: c.text, verified: false });
    out.added += 1;
    if (similarToId) out.similar += 1;
  }
  return out;
}

/** Marks a source document reviewed once none of its facts wait for verifying. */
export function closeReviewedDocs(db: DbExecutor, docIds: readonly (string | null)[]): void {
  for (const docId of new Set(docIds)) {
    if (!docId) continue;
    const open = db.select({ id: facts.id }).from(facts).where(and(eq(facts.sourceDocId, docId), eq(facts.verified, false))).get();
    if (!open) {
      db.update(sourceDocuments).set({ status: "reviewed" }).where(and(eq(sourceDocuments.id, docId), eq(sourceDocuments.status, "parsed"))).run();
    }
  }
}

/**
 * Moves every citation of one fact to another: library answers, stories and
 * cheat sheet lines. Answers now citing an unverified fact are flagged for
 * review, since only verified facts may back an answer.
 */
export function repointCitations(db: DbExecutor, fromId: string, toId: string, toVerified: boolean): void {
  const swap = (ids: readonly string[]) => (ids.includes(fromId) ? [...new Set(ids.map((id) => (id === fromId ? toId : id)))] : null);
  for (const e of db.select({ id: answerLibrary.id, answer: answerLibrary.answer }).from(answerLibrary).all()) {
    if (!e.answer.some((s) => s.factIds.includes(fromId))) continue;
    const answer = e.answer.map((s) => ({ ...s, factIds: swap(s.factIds) ?? s.factIds }));
    db.update(answerLibrary)
      .set(toVerified ? { answer } : { answer, stale: true })
      .where(eq(answerLibrary.id, e.id))
      .run();
  }
  for (const s of db.select({ id: stories.id, factIds: stories.factIds }).from(stories).all()) {
    const next = swap(s.factIds);
    if (next) db.update(stories).set({ factIds: next }).where(eq(stories.id, s.id)).run();
  }
  for (const sheet of db.select({ id: cheatSheets.id, content: cheatSheets.content }).from(cheatSheets).all()) {
    let changed = false;
    const sections: CheatSheetContent["sections"] = {};
    for (const [key, items] of Object.entries(sheet.content.sections ?? {})) {
      sections[key as keyof CheatSheetContent["sections"]] = (items ?? []).map((it) => {
        const next = swap(it.factIds);
        if (!next) return it;
        changed = true;
        return { ...it, factIds: next };
      });
    }
    if (changed) db.update(cheatSheets).set({ content: { ...sheet.content, sections } }).where(eq(cheatSheets.id, sheet.id)).run();
  }
}

export const SIMILAR_CHOICES = ["keep_existing", "use_new", "keep_both"] as const;
export type SimilarChoice = (typeof SIMILAR_CHOICES)[number];

export class SimilarFactError extends Error {
  constructor(readonly code: "NOT_FLAGGED" | "NOT_FOUND") {
    super(code === "NOT_FOUND" ? "That fact no longer exists." : "That fact is not waiting on a decision.");
  }
}

/**
 * The user's decision on a flagged fact:
 *  - keep_existing: the flagged fact is deleted; anything citing it now cites the one kept.
 *  - use_new: the older fact takes the flagged fact's wording, type and source,
 *    keeping its id, so answers citing it still do (they are flagged for
 *    review because the wording changed). It stays verified if either was:
 *    choosing a wording after reading both is the user's act, as with an edit.
 *  - keep_both: the flag is cleared and not raised again for this fact.
 */
export function resolveSimilarFact(db: AppDatabase, factId: string, choice: SimilarChoice): void {
  const valid = z.enum(SIMILAR_CHOICES).parse(choice);
  db.transaction((tx) => {
    const flagged = tx.select().from(facts).where(eq(facts.id, factId)).get();
    if (!flagged) throw new SimilarFactError("NOT_FOUND");
    if (!flagged.similarToId) throw new SimilarFactError("NOT_FLAGGED");
    const older = tx.select().from(facts).where(eq(facts.id, flagged.similarToId)).get();
    if (!older || valid === "keep_both") {
      tx.update(facts).set({ similarToId: null, similarScore: null, similarNote: null, similarKept: true }).where(eq(facts.id, factId)).run();
      return;
    }
    const keptVerified = valid === "use_new" ? older.verified || flagged.verified : older.verified;
    if (valid === "use_new") {
      const reworded = older.text !== flagged.text || older.type !== flagged.type;
      tx.update(facts)
        .set({ text: flagged.text, type: flagged.type, sourceQuote: flagged.sourceQuote, sourceDocId: flagged.sourceDocId ?? older.sourceDocId, verified: keptVerified })
        .where(eq(facts.id, older.id))
        .run();
      if (reworded) {
        // Same rule as editing a fact by hand: answers citing it are flagged for a re-read.
        for (const e of tx.select({ id: answerLibrary.id, answer: answerLibrary.answer }).from(answerLibrary).where(eq(answerLibrary.stale, false)).all()) {
          if (e.answer.some((s) => s.factIds.includes(older.id))) tx.update(answerLibrary).set({ stale: true }).where(eq(answerLibrary.id, e.id)).run();
        }
      }
    }
    repointCitations(tx, flagged.id, older.id, keptVerified);
    // Facts flagged against the one going away now point at the one kept.
    tx.update(facts).set({ similarToId: older.id }).where(eq(facts.similarToId, flagged.id)).run();
    tx.delete(facts).where(eq(facts.id, flagged.id)).run();
    closeReviewedDocs(tx, [flagged.sourceDocId, older.sourceDocId]);
  });
}

/**
 * Looks through every saved fact, oldest first, and flags each one that is
 * the same as or similar to an older one. Facts the user chose to keep, or
 * already flagged, are left alone. Returns how many were flagged.
 */
export function flagSimilarFacts(db: AppDatabase): number {
  return db.transaction((tx) => {
    const rows = tx
      .select({ id: facts.id, type: facts.type, text: facts.text, verified: facts.verified, similarToId: facts.similarToId, similarKept: facts.similarKept })
      .from(facts)
      .orderBy(asc(facts.createdAt), insertOrder)
      .all();
    const matcher = new FactMatcher([]);
    let flagged = 0;
    for (const r of rows) {
      if (!r.similarToId && !r.similarKept) {
        const m: FactMatch | null = matcher.match(r);
        if (m?.existing.id) {
          tx.update(facts).set({ similarToId: m.existing.id, similarScore: m.score }).where(eq(facts.id, r.id)).run();
          flagged += 1;
        }
      }
      matcher.add(r);
    }
    return flagged;
  });
}

export interface SimilarPair {
  fact: { id: string; type: string; text: string; verified: boolean; sourceTitle: string | null };
  similarTo: { id: string; type: string; text: string; verified: boolean; sourceTitle: string | null };
  /** 0 to 1 from the local check; null when Claude flagged the pair. */
  score: number | null;
  /** Claude's reason, when Claude flagged the pair. */
  note: string | null;
}

/** Flagged facts with the fact each looks like, for the Profile page. */
export function listSimilarPairs(db: AppDatabase): SimilarPair[] {
  const flagged = db
    .select({ fact: facts, sourceTitle: sourceDocuments.title })
    .from(facts)
    .leftJoin(sourceDocuments, eq(facts.sourceDocId, sourceDocuments.id))
    .where(isNotNull(facts.similarToId))
    .orderBy(asc(facts.createdAt))
    .all();
  const olderIds = [...new Set(flagged.map((r) => r.fact.similarToId as string))];
  const older = new Map(
    (olderIds.length
      ? db
          .select({ fact: facts, sourceTitle: sourceDocuments.title })
          .from(facts)
          .leftJoin(sourceDocuments, eq(facts.sourceDocId, sourceDocuments.id))
          .where(inArray(facts.id, olderIds))
          .all()
      : []
    ).map((r) => [r.fact.id, r]),
  );
  const view = (r: { fact: typeof facts.$inferSelect; sourceTitle: string | null }) => ({
    id: r.fact.id,
    type: r.fact.type,
    text: r.fact.text,
    verified: r.fact.verified,
    sourceTitle: r.sourceTitle,
  });
  return flagged.flatMap((r) => {
    const o = older.get(r.fact.similarToId as string);
    return o ? [{ fact: view(r), similarTo: view(o), score: r.fact.similarScore, note: r.fact.similarNote }] : [];
  });
}

/** Ids of facts waiting on a similar-fact decision; these are held back from verifying. */
export function heldFactIds(db: DbExecutor, among?: readonly string[]): Set<string> {
  const where = among ? and(isNotNull(facts.similarToId), inArray(facts.id, [...among])) : isNotNull(facts.similarToId);
  return new Set(db.select({ id: facts.id }).from(facts).where(where).all().map((r) => r.id));
}

export const notFlagged = isNull(facts.similarToId);

/**
 * The optional Claude pass: sends every fact's type and text, oldest first,
 * and flags each newer fact Claude calls a repeat of an older one, with its
 * reason. Facts already flagged or kept are left alone. Returns how many were
 * flagged.
 */
export async function flagSimilarFactsWithClaude(db: AppDatabase, client: ClaudeClient): Promise<number> {
  const rows = db
    .select({ id: facts.id, type: facts.type, text: facts.text, similarToId: facts.similarToId, similarKept: facts.similarKept })
    .from(facts)
    .orderBy(asc(facts.createdAt), insertOrder)
    .all();
  const pairs = await findRepeatedFacts(client, rows);
  return db.transaction((tx) => {
    let flagged = 0;
    const done = new Set<string>();
    for (const p of pairs) {
      if (done.has(p.newerId)) continue;
      const newer = tx.select().from(facts).where(eq(facts.id, p.newerId)).get();
      const older = tx.select({ id: facts.id }).from(facts).where(eq(facts.id, p.olderId)).get();
      if (!newer || !older || newer.similarToId || newer.similarKept) continue;
      tx.update(facts).set({ similarToId: older.id, similarScore: null, similarNote: p.reason }).where(eq(facts.id, newer.id)).run();
      done.add(newer.id);
      flagged += 1;
    }
    return flagged;
  });
}

/** Facts in the profile that repeat or resemble the text the user is about to add, closest first. */
export function similarToTyped(db: DbExecutor, input: { type: FactType; text: string }) {
  const text = input.text.trim();
  if (text.length < 3) return [];
  return profileMatcher(db)
    .matches({ type: input.type, text }, 3)
    .flatMap((m) => (m.existing.id ? [{ id: m.existing.id, text: m.existing.text, type: m.existing.type, verified: m.existing.verified ?? false, score: m.score, level: m.level }] : []));
}
