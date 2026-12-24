/*
 * What a CV check holds and how it is grouped for the page. Pure, so the
 * schema, the AI step, the service and the page share one definition.
 */

export const CV_PRIORITIES = ["must", "nice"] as const;
export type CvPriority = (typeof CV_PRIORITIES)[number];

/** "check": the AI said the CV covers it, but the words it pointed at are not in the CV. */
export type CvStatus = "met" | "partly" | "missing" | "check";

export interface CvRequirement {
  text: string;
  priority: CvPriority;
  /** The posting's own words, looked up in the posting. */
  posting: string;
  status: CvStatus;
  /** The CV's own words, looked up in the CV; empty when it has none. */
  cv: string;
  /** A verified fact that covers it, when the CV does not say so (or not fully). */
  factId: string | null;
  /** What to change in the CV, from what the CV or the fact already says; empty when there is nothing to work from. */
  suggestion: string;
}

export interface CvCheckResult {
  summary: string;
  requirements: CvRequirement[];
  /** Words the posting uses that are nowhere in the CV. */
  terms: string[];
}

/** A requirement as shown: its fact looked up now, so a deleted or unverified fact is never quoted. */
export interface CvRequirementView extends Omit<CvRequirement, "factId"> {
  fact: { id: string; text: string } | null;
}

export interface CvCheckGroups {
  /** Things you can fix in the CV: it says it only partly, or you have a verified fact it leaves out. */
  fix: CvRequirementView[];
  /** Asked for, and neither the CV nor your facts show it. */
  gaps: CvRequirementView[];
  /** Could not be confirmed in the CV. */
  check: CvRequirementView[];
  covered: CvRequirementView[];
}

/** Requirements by what to do about them, must-haves first in each group. */
export function groupRequirements(items: readonly CvRequirementView[]): CvCheckGroups {
  const sorted = [...items].sort((a, b) => Number(a.priority === "nice") - Number(b.priority === "nice"));
  return {
    fix: sorted.filter((r) => r.status === "partly" || (r.status === "missing" && r.fact)),
    gaps: sorted.filter((r) => r.status === "missing" && !r.fact),
    check: sorted.filter((r) => r.status === "check"),
    covered: sorted.filter((r) => r.status === "met"),
  };
}
