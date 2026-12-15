import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { AiError, type ClaudeClient } from "../ai/client";
import { extractFacts } from "../ai/extract-facts";
import { extractWebFacts } from "../ai/extract-web-facts";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import { FACT_TYPES, facts, sourceDocuments } from "../db/schema";
import { addImportedFacts, closeReviewedDocs, notFlagged } from "./fact-import";
import { markStaleForFacts } from "./library";

/*
 * Profile facts: atomic claims from the CV and LinkedIn that practice answers
 * may cite. Extracted facts start unverified; only the user can verify one.
 */

export type FactExtractionOutcome = { ok: true; added: number; same: number; similar: number } | { ok: false; code: string };

/**
 * Sends a CV to Claude and adds the facts it finds, unverified. Facts already
 * in the profile word for word are skipped; similar ones are flagged for the
 * user to decide (src/lib/services/fact-import.ts).
 */
export async function runFactExtraction(ctx: UnlockedContext, client: ClaudeClient, docId: string): Promise<FactExtractionOutcome> {
  const { db } = ctx.database;
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc || (doc.kind !== "cv" && doc.kind !== "linkedin" && doc.kind !== "web_profile")) return { ok: false, code: "NOT_FOUND" };
  if (doc.status === "parsed" || doc.status === "reviewed") return { ok: false, code: "ALREADY_REVIEWED" };
  if (!doc.parsedText) return { ok: false, code: "NO_TEXT" };
  try {
    // GitHub and portfolio snapshots are untrusted web pages: they get the prompt that treats them as data only.
    const extracted =
      doc.kind === "web_profile"
        ? await extractWebFacts(client, doc.title.startsWith("GitHub") ? "github" : "portfolio", doc.parsedText)
        : await extractFacts(client, doc.parsedText);
    const result = db.transaction((tx) => {
      const r = addImportedFacts(tx, docId, extracted);
      tx.update(sourceDocuments)
        .set({ status: r.added ? "parsed" : "reviewed", errorCode: null })
        .where(eq(sourceDocuments.id, docId))
        .run();
      return r;
    });
    return { ok: true, ...result };
  } catch (err) {
    const code = err instanceof AiError ? err.code : "UNEXPECTED";
    db.update(sourceDocuments).set({ status: "failed", errorCode: code }).where(eq(sourceDocuments.id, docId)).run();
    return { ok: false, code };
  }
}

export type Fact = typeof facts.$inferSelect & { sourceTitle: string | null };

export function listFacts(db: AppDatabase, opts: { verified?: boolean } = {}): Fact[] {
  return db
    .select({ fact: facts, sourceTitle: sourceDocuments.title })
    .from(facts)
    .leftJoin(sourceDocuments, eq(facts.sourceDocId, sourceDocuments.id))
    .where(opts.verified === undefined ? undefined : eq(facts.verified, opts.verified))
    .orderBy(asc(facts.type), asc(facts.createdAt))
    .all()
    .map((r) => ({ ...r.fact, sourceTitle: r.sourceTitle }));
}

export const factEditSchema = z.object({
  text: z.string().trim().min(3, "A fact needs some text").max(1000),
  type: z.enum(FACT_TYPES),
});

/**
 * Saves the user's edit and marks the fact verified or not. Verifying is
 * always the user's act. Library answers citing the fact are flagged for
 * review when its text or type changes or it is unverified.
 */
export function updateFact(db: AppDatabase, id: string, edit: z.infer<typeof factEditSchema> & { verified: boolean }): void {
  const valid = factEditSchema.parse(edit);
  db.transaction((tx) => {
    const prev = tx.select().from(facts).where(eq(facts.id, id)).get();
    if (!prev) throw new Error("Fact not found");
    // Verifying a flagged fact from its own card, with the similar one shown on it, means keeping both.
    const settle = edit.verified && prev.similarToId ? { similarToId: null, similarScore: null, similarKept: true } : {};
    tx.update(facts).set({ ...valid, verified: edit.verified, ...settle }).where(eq(facts.id, id)).run();
    if (prev.text !== valid.text || prev.type !== valid.type || (prev.verified && !edit.verified)) markStaleForFacts(tx, [id]);
  });
}

/** A fact the user typed themselves is verified by definition. */
export function addFact(db: AppDatabase, edit: z.infer<typeof factEditSchema>): string {
  const valid = factEditSchema.parse(edit);
  return db.insert(facts).values({ ...valid, verified: true }).returning({ id: facts.id }).get().id;
}

export function deleteFact(db: AppDatabase, id: string): void {
  db.transaction((tx) => {
    markStaleForFacts(tx, [id]);
    tx.delete(facts).where(eq(facts.id, id)).run();
  });
}

/**
 * Marks every unverified fact from one document as verified, after the user
 * has read them. Facts flagged as similar to another stay unverified until the
 * user decides on them.
 */
export function verifyAllFrom(db: AppDatabase, docId: string): number {
  return db.transaction((tx) => {
    const res = tx
      .update(facts)
      .set({ verified: true })
      .where(and(eq(facts.sourceDocId, docId), eq(facts.verified, false), notFlagged))
      .run();
    closeReviewedDocs(tx, [docId]);
    return res.changes;
  });
}

/** The most facts one bulk verify may touch; far above any real CV plus LinkedIn export. */
export const MAX_BULK_FACTS = 1000;

export const bulkFactIdsSchema = z
  .array(z.string().trim().min(1).max(64))
  .min(1, "Select at least one fact")
  .max(MAX_BULK_FACTS, `Select at most ${MAX_BULK_FACTS} facts at once`);

/**
 * Verifies the facts the user ticked, as a block. Like verifyAllFrom this is
 * the user's act after reading them; text and type are left as they are.
 * Facts flagged as similar to another are held back until decided. A
 * source document whose facts are now all verified is marked reviewed.
 * Returns how many facts changed from unverified to verified.
 */
export function verifyFacts(db: AppDatabase, ids: readonly string[]): number {
  const valid = [...new Set(bulkFactIdsSchema.parse(ids))];
  return db.transaction((tx) => {
    const docIds = tx
      .selectDistinct({ id: facts.sourceDocId })
      .from(facts)
      .where(and(inArray(facts.id, valid), isNotNull(facts.sourceDocId)))
      .all()
      .map((r) => r.id)
      .filter((id): id is string => id !== null);
    const changed = tx
      .update(facts)
      .set({ verified: true })
      .where(and(inArray(facts.id, valid), eq(facts.verified, false), notFlagged))
      .run().changes;
    closeReviewedDocs(tx, docIds);
    return changed;
  });
}

/**
 * Deletes the facts the user ticked, as a block, after they confirm. Library
 * answers citing them are flagged for review first, as with a single delete.
 * A source document left with no open facts is marked reviewed. Returns how
 * many facts were deleted.
 */
export function deleteFacts(db: AppDatabase, ids: readonly string[]): number {
  const valid = [...new Set(bulkFactIdsSchema.parse(ids))];
  return db.transaction((tx) => {
    const docIds = tx
      .selectDistinct({ id: facts.sourceDocId })
      .from(facts)
      .where(and(inArray(facts.id, valid), isNotNull(facts.sourceDocId)))
      .all()
      .map((r) => r.id)
      .filter((id): id is string => id !== null);
    markStaleForFacts(tx, valid);
    const deleted = tx.delete(facts).where(inArray(facts.id, valid)).run().changes;
    closeReviewedDocs(tx, docIds);
    return deleted;
  });
}
