/*
 * Which Home number views to show and which opens first. A view with nothing
 * in it is left out. Readiness leads when an interview is within a week, then
 * Momentum, then Pipeline.
 */

export const METRIC_VIEWS = ["setup", "readiness", "pipeline", "momentum"] as const;
export type MetricView = (typeof METRIC_VIEWS)[number];

/** Readiness opens first when the next interview is this many days away or closer. */
export const READINESS_LEAD_DAYS = 7;

export interface MetricAvailability {
  /** Days until the next interview; null when none is booked. */
  nextInterviewInDays: number | null;
  /** A Set up or Prepare step is still left. */
  setupLeft: boolean;
  hasJobs: boolean;
  hasMomentum: boolean;
}

export function availableViews(a: MetricAvailability): MetricView[] {
  return METRIC_VIEWS.filter((v) => (v === "setup" ? a.setupLeft : v === "readiness" ? a.nextInterviewInDays !== null : v === "pipeline" ? a.hasJobs : a.hasMomentum));
}

export function defaultView(a: MetricAvailability): MetricView | null {
  const views = availableViews(a);
  if (views.includes("readiness") && a.nextInterviewInDays !== null && a.nextInterviewInDays <= READINESS_LEAD_DAYS) return "readiness";
  if (views.includes("setup")) return "setup";
  if (views.includes("momentum")) return "momentum";
  return views[0] ?? null;
}

/** The cookie that keeps the numbers strip open on Home until it is closed again. */
export const METRICS_OPEN_COOKIE = "callbackiq-home-metrics-open";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Readiness in one line: "Next 3 interviews 40% ready on average · Most missing: cheat sheet". */
export function readinessLine(r: { interviews: readonly unknown[]; average: number | null; weakest: string | null }, names: Record<string, string>): string {
  if (!r.interviews.length || r.average === null) return "No interviews booked";
  const head = `Next ${r.interviews.length === 1 ? "interview" : plural(r.interviews.length, "interview")} ${Math.round(r.average)}% ready${r.interviews.length > 1 ? " on average" : ""}`;
  return r.weakest ? `${head} · Most missing: ${(names[r.weakest] ?? r.weakest).toLowerCase()}` : head;
}

/** Momentum in one line: reps this week, the streak and the average score. */
export function momentumLine(m: { repsThisWeek: number; streak: number; score: number | null }): string {
  return [
    `${plural(m.repsThisWeek, "practice rep")} this week`,
    m.streak > 1 ? `${m.streak}-day streak` : null,
    m.score !== null ? `average score ${Math.round(m.score)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
