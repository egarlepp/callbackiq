import type { PrepStatus } from "../db/schema";

/** How each prep status reads in the app, in the order they are offered. */
export const PREP_LABELS: Record<PrepStatus, string> = {
  todo: "To do",
  working: "Working on it",
  ready: "Ready",
  skip: "Skip",
};

/** Text color per prep status, matching the practice status colors. */
export const PREP_TONES: Record<PrepStatus, string> = {
  todo: "text-muted",
  working: "text-product",
  ready: "text-people",
  skip: "text-muted line-through",
};
