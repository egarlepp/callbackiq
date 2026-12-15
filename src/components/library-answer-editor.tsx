import Link from "next/link";
import { Save } from "lucide-react";
import { updateLibraryAnswerAction } from "@/app/library/actions";
import { PART_LABELS } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { Banner, inputClass } from "@/components/ui";
import { ANSWER_PARTS, type CitedSentence } from "@/lib/db/schema";

const EXTRA_ROWS = 2;

/**
 * Sentence-by-sentence editor for a best answer, with the verified facts each
 * claim cites. Used on the answer's own page and in place under a question.
 * `back` (a path in the app) is where saving returns; without it, the
 * answer's own page.
 */
export function LibraryAnswerEditor({
  entryId,
  sentences,
  facts,
  demo,
  cancelHref,
  back,
}: {
  entryId: string;
  sentences: readonly CitedSentence[];
  facts: readonly { id: string; type: string; text: string }[];
  demo: boolean;
  cancelHref: string;
  back?: string;
}) {
  const rows: (CitedSentence | null)[] = [...sentences, ...Array.from({ length: EXTRA_ROWS }, () => null)];
  return (
    <form action={updateLibraryAnswerAction.bind(null, entryId, rows.length)} className="mb-8 space-y-4">
      {back ? <input type="hidden" name="back" value={back} /> : null}
      <p className="text-sm text-muted">
        One sentence per box. Pick the verified facts each claim rests on (Ctrl or Cmd to pick several). A claim with no fact stays a
        gap. Tick <span className="font-bold text-ink">No claim</span> only for short connecting sentences with no numbers. Empty a box to drop
        the sentence.
      </p>
      {facts.length === 0 ? (
        <Banner tone="info">
          You have no verified facts yet, so every claim will be a gap. Verify facts on your <Link href="/profile" className="font-semibold text-accent-text underline">profile</Link>.
        </Banner>
      ) : null}
      <ol className="space-y-4">
        {rows.map((s, i) => (
          <li key={i} className="rounded-xl border border-line bg-surface p-4">
            <div className="grid gap-3 md:grid-cols-[1fr_minmax(0,22rem)]">
              <div className="space-y-2">
                <textarea name={`s${i}_text`} defaultValue={s?.text ?? ""} rows={2} className={inputClass} aria-label={`Sentence ${i + 1}`} placeholder={s ? undefined : "Add a sentence"} />
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <input name={`s${i}_gap`} defaultValue={s?.factIds.length ? "" : (s?.gap ?? "")} placeholder="Gap note: what fact is missing" className={`${inputClass} max-w-sm text-xs`} aria-label={`Gap note for sentence ${i + 1}`} />
                  <label className="flex items-center gap-1">
                    <input type="checkbox" name={`s${i}_framing`} defaultChecked={s?.framing ?? false} /> No claim
                  </label>
                  {demo ? (
                    <select name={`s${i}_part`} defaultValue={s?.part ?? ""} aria-label={`Part of answer for sentence ${i + 1}`} className="rounded-md border border-line-2 bg-field px-2 py-1 text-ink">
                      <option value="">Part…</option>
                      {ANSWER_PARTS.map((p) => (
                        <option key={p} value={p}>{PART_LABELS[p]}</option>
                      ))}
                    </select>
                  ) : null}
                </div>
              </div>
              <select
                name={`s${i}_facts`}
                multiple
                defaultValue={s?.factIds ?? []}
                size={Math.min(5, Math.max(3, facts.length))}
                aria-label={`Facts for sentence ${i + 1}`}
                className="w-full rounded-md border border-line-2 bg-field p-1 text-xs text-ink"
              >
                {facts.map((f) => (
                  <option key={f.id} value={f.id} title={f.text}>
                    {f.text}
                  </option>
                ))}
              </select>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-4">
        <SubmitButton title="Save the answer and check its citations" icon={<Save />} pending="Checking citations…">Save</SubmitButton>
        <Link href={cancelHref} className="text-sm underline" title="Leave without saving">Cancel</Link>
      </div>
    </form>
  );
}
