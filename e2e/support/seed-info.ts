import { readFileSync } from "node:fs";
import path from "node:path";

/** Where global setup left the sample vault, for the workers. */
export const SEED_ENV = "CALLBACKIQ_E2E_SEED";

/** Fictional: it only ever opens the sample vault. */
export const PASSPHRASE = "synthetic browser test passphrase";

/** Ids of the seeded rows that have a page of their own. */
export interface SeedIds {
  job: string;
  /** A job with an offer to answer. */
  offerJob: string;
  negotiation: string;
  company: string;
  /** An interview still to come, with a cheat sheet. */
  round: string;
  /** An interview that happened, with a transcript. */
  pastRound: string;
  source: string;
  answersDoc: string;
  attempt: string;
  practiceSession: string;
  mockSession: string;
  libraryEntry: string;
  sheet: string;
  role: string;
}

export function seedFolder(): string {
  const dir = process.env[SEED_ENV];
  if (!dir) throw new Error("The sample vault is missing: global setup did not run.");
  return dir;
}

export function seedIds(): SeedIds {
  return JSON.parse(readFileSync(path.join(seedFolder(), "ids.json"), "utf8")) as SeedIds;
}
