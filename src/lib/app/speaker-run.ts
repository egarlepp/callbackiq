import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import type { RunSpec } from "../services/ai-runs";
import { labelTranscriptSpeakers } from "../services/speakers";
import type { RunResult } from "./background-runs";
import { documentLabel } from "./run-labels";

/**
 * The background run that has Claude label a transcript's speakers, for
 * startBackgroundRun. Used by the source page and the recording import.
 */
export function speakerLabelRun(
  db: AppDatabase,
  client: ClaudeClient,
  docId: string,
): [RunSpec, () => Promise<RunResult>] {
  const href = `/sources/${docId}`;
  return [
    {
      feature: "label-speakers",
      key: `label-speakers:${docId}`,
      label: `Speaker labels: ${documentLabel(db, docId)}`,
      href,
    },
    async () => {
      const n = await labelTranscriptSpeakers(db, client, docId);
      return {
        message: `Speakers labelled: ${n} ${n === 1 ? "person" : "people"}. Check the names on the transcript.`,
        href: `${href}#speakers`,
      };
    },
  ];
}
