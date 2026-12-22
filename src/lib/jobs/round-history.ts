import { formatDate } from "./calendar";

/**
 * When a finished round started and was completed, for its hover text. No
 * start date is stored: a round starts when the one before it (skipped rounds
 * aside) was held, so "Started" is that interview's date. Only what is known
 * is said, and a round that is not done has no history.
 */
export function roundHistory(steps: readonly { state: string; interview: { date: string } | null }[], index: number, today: string): string | null {
  const step = steps[index];
  if (step?.state !== "done") return null;
  const held = step.interview && step.interview.date <= today ? step.interview.date : null;
  const before = steps.slice(0, index).findLast((s) => s.state !== "skipped");
  const started = before?.state === "done" && before.interview && before.interview.date <= (held ?? today) ? before.interview.date : null;
  const completed = held ? `Completed ${formatDate(held)}` : "Completed, no date kept";
  return started ? `Started ${formatDate(started)} · ${completed}` : completed;
}
