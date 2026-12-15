/**
 * How many interview rounds a job has had, counting both the rounds on its
 * interviews table and the rounds its transcripts and notes give evidence of.
 *
 * A transcript is the same round as an interview row when it is attached to
 * that row, or when its interview date matches a row's date. Transcripts left
 * over are grouped by interview date, one round per date. A transcript with no
 * interview date can't be matched to anything, so it counts as a round of its
 * own. Failed imports are ignored.
 */

export interface RoundLike {
  id: string;
  date: string;
}

export interface TranscriptLike {
  roundId: string | null;
  interviewDate: string | null;
  status: string;
}

export interface RoundCount {
  /** Every distinct round: booked interviews plus transcript-only rounds. */
  total: number;
  /** Rows on the job's interviews table. */
  booked: number;
  /** Rounds known only from a transcript or note, not on the interviews table. */
  fromTranscripts: number;
}

export function countRounds(rounds: readonly RoundLike[], transcripts: readonly TranscriptLike[]): RoundCount {
  const roundIds = new Set(rounds.map((r) => r.id));
  const roundDates = new Set(rounds.map((r) => r.date));
  const extraDates = new Set<string>();
  let undated = 0;
  for (const t of transcripts) {
    if (t.status === "failed") continue;
    if (t.roundId && roundIds.has(t.roundId)) continue;
    const date = t.interviewDate?.trim() || null;
    if (date === null) {
      undated += 1;
    } else if (!roundDates.has(date)) {
      extraDates.add(date);
    }
  }
  const fromTranscripts = extraDates.size + undated;
  return { total: rounds.length + fromTranscripts, booked: rounds.length, fromTranscripts };
}

/** "1 booked, 2 from transcripts" style detail, or null when nothing came from transcripts. */
export function roundCountDetail(count: RoundCount): string | null {
  if (!count.fromTranscripts) return null;
  return `${count.fromTranscripts} from ${count.fromTranscripts === 1 ? "a transcript" : "transcripts"}`;
}
