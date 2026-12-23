import { Trash2 } from "lucide-react";
import { deleteSourceAction } from "@/app/sources/[id]/manage-actions";
import { SubmitButton } from "@/components/submit-button";
import type { DeletePreview } from "@/lib/services/source-delete";

/**
 * The confirm for deleting an import, on its own page and on the job page:
 * what came from it, counted, and the two choices. The delete goes back to
 * the job's interview the import was linked to, or to Sources.
 */
export function DeleteImportForm({
  docId,
  preview,
  recording,
  back,
}: {
  docId: string;
  preview: DeletePreview;
  recording: boolean;
  /** The job's page to go back to, when the form is on its Artifacts tab. */
  back?: string;
}) {
  return (
    <form
      action={deleteSourceAction.bind(null, docId)}
      className="mt-3 space-y-3 text-sm"
    >
      {back ? <input type="hidden" name="back" value={back} /> : null}
      <p>
        Deleting removes the import and its encrypted file
        {recording ? " (the recording)" : ""}. An interview&apos;s debrief and
        thank-you notes, and your practice answers, are never touched. Choose
        what happens to what came from it:
      </p>
      <DeleteChoices preview={preview} />
      <div className="flex flex-wrap gap-3">
        <SubmitButton
          variant="danger"
          name="scope"
          value="import"
          title="Delete the import and its file; questions and answers from it stay in your bank"
          icon={<Trash2 />}
          pending="Deleting…"
        >
          Delete the import only
        </SubmitButton>
        <SubmitButton
          variant="danger"
          name="scope"
          value="everything"
          title="Delete the import and everything listed that came only from it; this can't be undone"
          icon={<Trash2 />}
          pending="Deleting…"
        >
          Delete it and what came only from it
        </SubmitButton>
      </div>
    </form>
  );
}

/** What each delete choice does with what came from the import. */
function DeleteChoices({ preview }: { preview: DeletePreview }) {
  const plural = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  const lines = [
    preview.questions
      ? plural(
          preview.questions,
          "question that came only from it",
          "questions that came only from it",
        )
      : null,
    preview.interviewAnswers
      ? plural(
          preview.interviewAnswers,
          "answer you gave in the interview, read from it",
          "answers you gave in the interview, read from it",
        )
      : null,
    preview.libraryAnswers
      ? plural(
          preview.libraryAnswers,
          "library answer seeded from it",
          "library answers seeded from it",
        )
      : null,
    preview.lessons ? plural(preview.lessons, "lesson", "lessons") : null,
    preview.unverifiedFacts
      ? plural(
          preview.unverifiedFacts,
          "unverified profile fact",
          "unverified profile facts",
        )
      : null,
  ].filter((l): l is string => l !== null);
  return (
    <ul className="space-y-1.5">
      <li>
        <span className="font-semibold text-ink">The import only:</span>{" "}
        everything that came from it stays and simply no longer points at it.
      </li>
      <li>
        <span className="font-semibold text-ink">
          It and what came only from it:
        </span>{" "}
        {lines.length
          ? `also deletes ${lines.join(", ")}.`
          : "nothing else came only from it, so this is the same as the import only."}
        {preview.keptQuestions
          ? ` ${plural(preview.keptQuestions, "question stays", "questions stay")}, because you practiced or answered it, or it came from somewhere else too.`
          : ""}
      </li>
      {preview.jobsUsingIt ? (
        <li className="text-muted">
          {plural(preview.jobsUsingIt, "job uses", "jobs use")} it as a job
          description or CV and will just lose the link.
        </li>
      ) : null}
    </ul>
  );
}
