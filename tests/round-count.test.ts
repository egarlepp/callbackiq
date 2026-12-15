import { describe, expect, it } from "vitest";
import { countRounds, roundCountDetail } from "@/lib/jobs/round-count";

// Synthetic rounds and transcripts only.
const ROUNDS = [
  { id: "r1", date: "2026-12-01" },
  { id: "r2", date: "2026-12-08" },
];
const t = (roundId: string | null, interviewDate: string | null, status = "reviewed") => ({ roundId, interviewDate, status });

describe("counting a job's rounds", () => {
  it("counts booked interviews when there are no transcripts", () => {
    expect(countRounds(ROUNDS, [])).toEqual({ total: 2, booked: 2, fromTranscripts: 0 });
    expect(countRounds([], [])).toEqual({ total: 0, booked: 0, fromTranscripts: 0 });
  });

  it("does not double count a transcript attached to an interview or dated the same day as one", () => {
    expect(countRounds(ROUNDS, [t("r1", null), t(null, "2026-12-08"), t("r2", "2026-12-08")])).toMatchObject({ total: 2, fromTranscripts: 0 });
  });

  it("adds one round per new interview date, and one per undated transcript", () => {
    const count = countRounds(ROUNDS, [t(null, "2026-11-20"), t(null, "2026-11-20"), t(null, "2026-11-25"), t(null, null), t(null, " ")]);
    expect(count).toEqual({ total: 6, booked: 2, fromTranscripts: 4 });
  });

  it("counts transcripts alone when nothing is booked, and ignores failed imports", () => {
    expect(countRounds([], [t(null, "2026-12-01"), t(null, "2026-12-02", "failed")])).toEqual({ total: 1, booked: 0, fromTranscripts: 1 });
  });

  it("treats a transcript pointing at a deleted interview by its date", () => {
    expect(countRounds(ROUNDS, [t("gone", "2026-12-01"), t("gone", "2026-12-03")])).toMatchObject({ total: 3, fromTranscripts: 1 });
  });

  it("describes the transcript share only when there is one", () => {
    expect(roundCountDetail({ total: 2, booked: 2, fromTranscripts: 0 })).toBeNull();
    expect(roundCountDetail({ total: 3, booked: 2, fromTranscripts: 1 })).toBe("1 from a transcript");
    expect(roundCountDetail({ total: 4, booked: 2, fromTranscripts: 2 })).toBe("2 from transcripts");
  });
});
