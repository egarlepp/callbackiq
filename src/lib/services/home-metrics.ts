/*
 * Which Home number views to show and which opens first. A view with nothing
 * in it is left out. Readiness leads when an interview is within a week, then
 * Momentum, then Pipeline.
 */

export const METRIC_VIEWS = ["readiness", "pipeline", "momentum"] as const;
export type MetricView = (typeof METRIC_VIEWS)[number];

/** Readiness opens first when the next interview is this many days away or closer. */
export const READINESS_LEAD_DAYS = 7;

export interface MetricAvailability {
  /** Days until the next interview; null when none is booked. */
  nextInterviewInDays: number | null;
  hasJobs: boolean;
  hasMomentum: boolean;
}

export function availableViews(a: MetricAvailability): MetricView[] {
  return METRIC_VIEWS.filter((v) => (v === "readiness" ? a.nextInterviewInDays !== null : v === "pipeline" ? a.hasJobs : a.hasMomentum));
}

export function defaultView(a: MetricAvailability): MetricView | null {
  const views = availableViews(a);
  if (views.includes("readiness") && a.nextInterviewInDays !== null && a.nextInterviewInDays <= READINESS_LEAD_DAYS) return "readiness";
  if (views.includes("momentum")) return "momentum";
  return views[0] ?? null;
}
