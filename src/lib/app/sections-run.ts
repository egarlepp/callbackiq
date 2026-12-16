import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import type { RunSpec } from "../services/ai-runs";
import { splitTranscriptSections } from "../services/transcript-sections";
import type { RunResult } from "./background-runs";
import { documentLabel } from "./run-labels";

/**
 * The background run that has Claude split a transcript into the sections the
 * call had, against the interview's run of show. `href` is where the result
 * notice opens: the transcript, or the interview page it was started from.
 */
export function sectionsRun(db: AppDatabase, client: ClaudeClient, docId: string, href = `/sources/${docId}#sections`): [RunSpec, () => Promise<RunResult>] {
  return [
    {
      feature: "transcript-sections",
      key: `transcript-sections:${docId}`,
      label: `Run of show: ${documentLabel(db, docId)}`,
      href: href.split("#")[0] ?? href,
    },
    async () => {
      const n = await splitTranscriptSections(db, client, docId);
      return { message: `The call split into ${n} ${n === 1 ? "section" : "sections"}, set beside your plan.`, href };
    },
  ];
}
