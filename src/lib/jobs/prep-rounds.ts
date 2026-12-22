/*
 * Which round the job page's prep card is showing, and the rounds it can step
 * back and forward through. Prep belongs to a booked interview (prep_items
 * are keyed by interview), so a round with no interview yet is listed with no
 * checklist: its prep starts once it has a date.
 *
 * Rounds come from the job's hiring process (every interview has a step
 * there), numbered as the Rounds section numbers them. Skipped rounds are
 * left out. Interviews with no step, which the process sync should not
 * leave behind, are added after it by date so none is lost.
 */

export interface PrepRoundSource {
  /** Hiring step id. */
  id: string;
  number: number;
  name: string;
  state: "done" | "scheduled" | "to-schedule" | "paused" | "skipped";
  interview: { id: string; date: string; time: string | null } | null;
}

export interface PrepRound {
  /** The interview id when booked, else the hiring step id. Used in ?prep=. */
  key: string;
  /** "Round 3" as the Rounds section shows it. */
  number: number;
  name: string;
  interview: { id: string; date: string; time: string | null } | null;
  /** Booked, not paused, and still to come (today counts). */
  upcoming: boolean;
  state: "done" | "scheduled" | "to-schedule" | "paused";
}

export interface PrepTimeline {
  rounds: PrepRound[];
  /** Index into rounds of the one shown, or -1 when there are none. */
  index: number;
}

export function prepTimeline(
  steps: readonly PrepRoundSource[],
  extraInterviews: readonly { id: string; name: string; date: string; time: string | null }[],
  today: string,
  requested?: string | null,
): PrepTimeline {
  const rounds: PrepRound[] = steps
    .filter((s) => s.state !== "skipped")
    .map((s) => ({
      key: s.interview?.id ?? s.id,
      number: s.number,
      name: s.name,
      interview: s.interview,
      upcoming: s.state !== "paused" && s.interview !== null && s.interview.date >= today,
      state: s.state as PrepRound["state"],
    }));
  const seen = new Set(rounds.flatMap((r) => (r.interview ? [r.interview.id] : [])));
  let n = steps.length;
  for (const i of [...extraInterviews].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""))) {
    if (seen.has(i.id)) continue;
    rounds.push({ key: i.id, number: ++n, name: i.name, interview: { id: i.id, date: i.date, time: i.time }, upcoming: i.date >= today, state: i.date >= today ? "scheduled" : "done" });
  }
  if (!rounds.length) return { rounds, index: -1 };

  const asked = requested ? rounds.findIndex((r) => r.key === requested) : -1;
  if (asked >= 0) return { rounds, index: asked };
  // Default: the next interview to come, then the next round still to book, then the last round.
  const next = rounds
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.upcoming)
    .sort((a, b) => (a.r.interview?.date ?? "").localeCompare(b.r.interview?.date ?? "") || (a.r.interview?.time ?? "").localeCompare(b.r.interview?.time ?? ""))[0];
  if (next) return { rounds, index: next.i };
  const unbooked = rounds.findIndex((r) => r.state === "to-schedule" || r.state === "paused");
  return { rounds, index: unbooked >= 0 ? unbooked : rounds.length - 1 };
}
