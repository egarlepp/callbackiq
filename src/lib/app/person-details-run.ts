import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import type { RunSpec } from "../services/ai-runs";
import { runPersonDetails } from "../services/person-details";
import type { RunResult } from "./background-runs";
import { documentLabel } from "./run-labels";

/**
 * The background run that has Claude read a transcript for what the
 * interviewers said about themselves. The result opens the transcript's
 * "About the people" card, where the user ticks what to keep.
 */
export function personDetailsRun(db: AppDatabase, client: ClaudeClient, docId: string): [RunSpec, () => Promise<RunResult>] {
  const href = `/sources/${docId}#people`;
  return [
    {
      feature: "person-details",
      key: `person-details:${docId}`,
      label: `What they shared: ${documentLabel(db, docId)}`,
      href: `/sources/${docId}`,
    },
    async () => {
      const n = await runPersonDetails(db, client, docId);
      return {
        message: n ? `Found ${n} ${n === 1 ? "thing" : "things"} the interviewers said about themselves. Tick what to keep.` : "Nothing the interviewers said about themselves stood out in this call.",
        href,
      };
    },
  ];
}
