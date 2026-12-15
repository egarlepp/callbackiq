import type { FACT_TYPES } from "@/lib/db/schema";

// Type-only import: this file is used in the browser, and the schema module pulls in Drizzle.
export type FactType = (typeof FACT_TYPES)[number];

/** Display names for fact types, shared by the fact list and the add-a-fact form. */
export const FACT_TYPE_LABELS: Record<FactType, string> = {
  role: "Role",
  achievement: "Achievement",
  metric: "Metric",
  skill: "Skill",
  education: "Education",
  other: "Other",
  recommendation: "Recommendation",
};

/** Fact types in display order. A test checks it matches FACT_TYPES in the schema. */
export const FACT_TYPE_ORDER = Object.keys(FACT_TYPE_LABELS) as FactType[];

export interface FactView {
  id: string;
  type: FactType;
  text: string;
  sourceQuote: string | null;
  sourceTitle: string | null;
  verified: boolean;
  /** The text of an older fact this one looks like, while the user has not decided. */
  similarTo?: string | null;
}

interface Group {
  type: FactView["type"];
  facts: FactView[];
  /** Ids of the group's facts that still need verifying. */
  open: string[];
}

/** Groups facts by type in FACT_TYPES order, unverified first within each group. Empty groups are left out. */
export function groupFacts(facts: readonly FactView[]): Group[] {
  return FACT_TYPE_ORDER.map((type) => {
    const inType = facts.filter((f) => f.type === type);
    const ordered = [...inType.filter((f) => !f.verified), ...inType.filter((f) => f.verified)];
    return { type, facts: ordered, open: ordered.filter((f) => !f.verified).map((f) => f.id) };
  }).filter((g) => g.facts.length > 0);
}
