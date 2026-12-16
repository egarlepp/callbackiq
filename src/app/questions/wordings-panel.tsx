import { ArrowUpToLine, Plus, Trash2, Unlink } from "lucide-react";
import { Button, inputClass } from "@/components/ui";
import type { QuestionWording } from "@/lib/services/question-links";
import { addWordingsAction, wordingAction } from "./actions";

const SMALL = "min-h-9 px-3 text-[13px]";

/**
 * A bank question's other wordings ("Also asked as"): make one the main
 * wording, unlink it into a question of its own, delete it, or add more.
 */
export function WordingsPanel({ questionId, wordings, back }: { questionId: string; wordings: readonly QuestionWording[]; back: string }) {
  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-4 text-sm">
      <p className="text-xs text-muted">
        Other ways this same question is asked. They share its answers and practice history, search finds them, and an imported question worded like one
        is matched to this question.
      </p>
      {wordings.length ? (
        <ul className="space-y-2">
          {wordings.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2">
              <span className="min-w-64 flex-1 text-ink">{w.text}</span>
              <form action={wordingAction.bind(null, "main", w.id, questionId, back)}>
                <Button type="submit" variant="secondary" className={SMALL} icon={<ArrowUpToLine aria-hidden />} title="Show the question under this wording; the current one becomes Also asked as">
                  Make main
                </Button>
              </form>
              <form action={wordingAction.bind(null, "unlink", w.id, questionId, back)}>
                <Button type="submit" variant="secondary" className={SMALL} icon={<Unlink aria-hidden />} title="Make this wording a question of its own again. Answers and askings stay with this question.">
                  Unlink
                </Button>
              </form>
              <form action={wordingAction.bind(null, "delete", w.id, questionId, back)}>
                <Button type="submit" variant="danger" className={SMALL} icon={<Trash2 aria-hidden />} title="Delete this wording. The question and its answers stay.">
                  Delete
                </Button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}
      <form action={addWordingsAction.bind(null, questionId, back)} className="space-y-2">
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-ink">Add other wordings, one per line</span>
          <textarea name="wordings" rows={2} maxLength={8000} required placeholder="Another way an interviewer asks this" className={`${inputClass} text-[13px]`} />
        </label>
        <Button type="submit" variant="secondary" className={SMALL} icon={<Plus aria-hidden />} title="Save these as other wordings of this question">
          Add wordings
        </Button>
      </form>
    </div>
  );
}
