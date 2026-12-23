import { eq, isNotNull } from "drizzle-orm";
import type { DbExecutor } from "../db/client";
import { interviewRounds } from "../db/schema";
import { emptyLikely, type LikelyState } from "../jobs/likely";

/* Reads and writes an interview's changes to its likely questions. */

export function readLikely(db: DbExecutor, roundId: string): LikelyState {
  const row = db.select({ likely: interviewRounds.likely }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  return { ...emptyLikely(), ...(row?.likely ?? {}) };
}

export function writeLikely(db: DbExecutor, roundId: string, state: LikelyState): void {
  db.update(interviewRounds).set({ likely: state }).where(eq(interviewRounds.id, roundId)).run();
}

/** Two people were merged: questions matched to the duplicate now belong to the one kept. */
export function remapLikelyPerson(db: DbExecutor, fromId: string, intoId: string): void {
  const swap = (ids: readonly string[]) => [...new Set(ids.map((id) => (id === fromId ? intoId : id)))];
  for (const { id, likely } of db.select({ id: interviewRounds.id, likely: interviewRounds.likely }).from(interviewRounds).where(isNotNull(interviewRounds.likely)).all()) {
    if (!likely || !JSON.stringify(likely).includes(fromId)) continue;
    const { [fromId]: moved, ...people } = likely.people;
    writeLikely(db, id, {
      ...likely,
      edits: likely.edits.map((e) => ({ ...e, personIds: e.personIds && swap(e.personIds) })),
      changes: likely.changes.map((c) => ({ ...c, personIds: swap(c.personIds) })),
      people: moved ? { [intoId]: moved, ...people } : people,
    });
  }
}
