import { ROUND_KIND_LABELS } from "./round-catalog";
import type { JobFileKind, JobOutcome, JobStage, WorkArrangement } from "../db/schema";

export const STAGE_LABELS: Record<JobStage, string> = {
  saved: "Saved",
  applied: "Applied",
  screen: "Screen",
  onsite: "Onsite",
  offer: "Offer",
  closed: "Closed",
};

/** The "What is it?" choices for a job's files, in the order the dropdown shows them. */
export const JOB_FILE_KIND_LABELS: Record<JobFileKind, string> = {
  cover_letter: "Cover letter",
  case_study: "Case study",
  interview_spec: "Interview spec",
  other: "Other file or notes",
};

export const OUTCOME_LABELS: Record<JobOutcome, string> = {
  accepted: "Accepted",
  declined: "Declined",
  rejected: "Not selected",
  withdrawn: "Withdrew",
};

export const STAGE_TONES: Record<JobStage, "people" | "process" | "product" | undefined> = {
  saved: undefined,
  applied: undefined,
  screen: "process",
  onsite: "process",
  offer: "people",
  closed: undefined,
};

/** Suggested names for an interview round: the round catalog. */
export const ROUND_SUGGESTIONS = ROUND_KIND_LABELS;

export const ARRANGEMENT_LABELS: Record<WorkArrangement, string> = {
  onsite: "Onsite",
  remote: "Remote",
  hybrid: "Hybrid",
};
