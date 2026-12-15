import { BookmarkPlus } from "lucide-react";
import Link from "next/link";
import { saveAttemptToLibraryAction } from "./actions";
import { LibraryStatusChip } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { requireUnlocked } from "@/lib/app/server";
import { slotForAttempt } from "@/lib/services/library";

/** "Save as my best answer" for a scored attempt's suggested answer, shown on the result page. */
export async function SaveToLibrary({ attemptId }: { attemptId: string }) {
  const ctx = await requireUnlocked();
  const slot = slotForAttempt(ctx.database.db, attemptId);
  if (slot?.fromThisAttempt) {
    return (
      <p className="mt-4 flex items-center gap-2 text-sm">
        <LibraryStatusChip status={slot.status} stale={false} />
        <Link href={`/library/${slot.id}`} className="font-semibold text-accent-text underline">In your library</Link>
      </p>
    );
  }
  return (
    <form action={saveAttemptToLibraryAction.bind(null, attemptId)} className="mt-4 flex flex-wrap items-center gap-4 text-sm">
      <SubmitButton title={slot ? "Replace the best answer you have for this question" : "Keep this answer in My best answers"} variant="secondary" icon={<BookmarkPlus />} pending="Saving…">
        {slot ? "Replace my best answer with this" : "Save as my best answer"}
      </SubmitButton>
      {slot?.status === "verified" ? (
        <label className="flex items-center gap-2 text-product">
          <input type="checkbox" name="replace" /> Replace my verified answer
        </label>
      ) : null}
      {slot ? (
        <Link href={`/library/${slot.id}`} className="font-semibold text-accent-text underline">See the current one</Link>
      ) : (
        <span className="text-muted">It goes in as a draft. Fill its gaps, then mark it verified.</span>
      )}
    </form>
  );
}
