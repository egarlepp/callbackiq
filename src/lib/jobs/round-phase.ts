import type { StepState } from "../services/hiring-process";
import type { LoopKey } from "../services/home-loop";

/**
 * Which of Prepare, Practice and Prove a round of the hiring process sits in:
 * a finished round is Prove (debrief, thank-you notes), a round happening today
 * is Practice, and any round still ahead, paused or not, is Prepare. A skipped round has none.
 */
export function roundPhase(state: StepState, date: string | null, today: string): LoopKey | null {
  if (state === "skipped") return null;
  if (state === "done") return "prove";
  if (state === "scheduled" && date === today) return "practice";
  return "prepare";
}

/** The round the job is on now: the first booked round, else the first still to book or paused, else the last. */
export function currentRoundId(steps: readonly { id: string; state: StepState }[]): string | null {
  return steps.find((s) => s.state === "scheduled")?.id ?? steps.find((s) => s.state === "to-schedule" || s.state === "paused")?.id ?? steps.findLast((s) => s.state !== "skipped")?.id ?? null;
}
