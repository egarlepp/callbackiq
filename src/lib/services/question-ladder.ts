/*
 * A question's place in the loop: Prepared (a verified best answer), Practiced
 * (said out loud, scored or reviewed), Proven (scored PROVEN_SCORE or better).
 * Each rung stands on its own, so a question can be practiced before it has a
 * verified answer; the ladder shows which rungs are reached.
 */

/** Best score (out of 100) that counts as proven: a 4 out of 5. */
export const PROVEN_SCORE = 80;

export interface LadderInput {
  verifiedBest: boolean;
  seenCount: number;
  bestScore: number | null;
}

export interface Ladder {
  prepared: boolean;
  practiced: boolean;
  proven: boolean;
}

export function questionLadder({ verifiedBest, seenCount, bestScore }: LadderInput): Ladder {
  return {
    prepared: verifiedBest,
    practiced: seenCount > 0 || bestScore !== null,
    proven: bestScore !== null && bestScore >= PROVEN_SCORE,
  };
}

/** Sort weight: more rungs reached sorts later, so what needs work comes first. */
export function ladderRank(l: Ladder): number {
  return Number(l.prepared) + Number(l.practiced) * 2 + Number(l.proven) * 4;
}
