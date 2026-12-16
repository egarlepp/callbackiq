import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import type { RunSpec } from "../services/ai-runs";
import { type LabelOutcome, labelTranscriptSpeakers } from "../services/speakers";
import type { RunResult } from "./background-runs";
import { documentLabel } from "./run-labels";

/** The one-line outcome shown when labeling finishes. */
export function labelMessage(outcome: LabelOutcome): string {
  const people = `${outcome.speakers} ${outcome.speakers === 1 ? "person" : "people"}`;
  const how =
    outcome.method === "audio"
      ? " from the recording"
      : outcome.method === "audio+claude"
        ? " (the recording said who spoke, Claude named them)"
        : outcome.method === "text"
          ? " from the names in the transcript"
          : "";
  const check = outcome.toCheck
    ? ` ${outcome.toCheck} ${outcome.toCheck === 1 ? "part is" : "parts are"} marked to check.`
    : "";
  return `Speakers labeled${how}: ${people}.${check} Check the names on the transcript.`;
}

/**
 * The background run that labels a transcript's speakers, for
 * startBackgroundRun: from the recording's loudness when it can tell the
 * voices apart, with Claude when there is a client. Used by the source page
 * and the recording import.
 */
export function speakerLabelRun(
  db: AppDatabase,
  client: ClaudeClient | null,
  docId: string,
): [RunSpec, () => Promise<RunResult>] {
  const href = `/sources/${docId}`;
  return [
    {
      feature: client ? "label-speakers" : "speaker-audio",
      key: `label-speakers:${docId}`,
      label: `Speaker labels: ${documentLabel(db, docId)}`,
      href,
    },
    async () => {
      const outcome = await labelTranscriptSpeakers(db, client, docId);
      return { message: labelMessage(outcome), href: `${href}#speakers` };
    },
  ];
}
