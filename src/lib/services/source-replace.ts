import type { UnlockedContext } from "../app/runtime";
import { deleteSource, SourceLinkError } from "./source-delete";
import { getSource, importSource } from "./sources";

export class SourceReplaceError extends Error {}

/**
 * Replaces a transcript or notes with a newer version. The new text is
 * imported under the same title, job, interview, date and people, waiting for
 * extraction, and then the old import and its file are deleted. The questions
 * and answers already read from the old one stay in the bank. Returns the new
 * import's id.
 */
export async function replaceSource(ctx: UnlockedContext, docId: string, roleId: string, input: { text: string; fileName: string | null }, original?: Buffer): Promise<string> {
  const doc = getSource(ctx.database.db, docId)?.doc;
  if (!doc || doc.roleId !== roleId || (doc.kind !== "transcript" && doc.kind !== "notes")) throw new SourceLinkError("NOT_FOUND");
  if (doc.format === "audio") throw new SourceReplaceError("Import the new recording first, then delete this one.");
  const newId = await importSource(
    ctx,
    {
      title: doc.title,
      kind: doc.kind,
      text: input.text,
      fileName: input.fileName,
      roleId,
      roundId: doc.roundId,
      interviewDate: doc.interviewDate,
      interviewers: doc.interviewerHints.slice(0, 20),
      extractPicks: doc.extractPlan?.picks ?? null,
      // Confirmed for this interview when the first version was imported.
      consentConfirmed: true,
    },
    original,
  );
  await deleteSource(ctx, docId, "import");
  return newId;
}
