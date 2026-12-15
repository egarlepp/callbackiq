import Link from "next/link";
import { UpgradeNote } from "@/components/upgrade-note";
import { notFound } from "next/navigation";
import { deleteLibraryAnswerAction, unverifyLibraryAnswerAction, updateLibraryAnswerAction, verifyLibraryAnswerAction } from "../actions";
import { CitedAnswer, LibraryStatusChip, PART_LABELS } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { Pencil, Save, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { Banner, ButtonLink, CATEGORY_LABELS, CATEGORY_TONES, Card, Chip, inputClass, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { ANSWER_PARTS, type CitedSentence } from "@/lib/db/schema";
import { getLibraryEntry } from "@/lib/services/library";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const EXTRA_ROWS = 2;

type Params = { error?: string; saved?: string; updated?: string; verified?: string; edit?: string };

export default async function LibraryEntryPage({ params, searchParams }: { params: Promise<{ entryId: string }>; searchParams: Promise<Params> }) {
  const { entryId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const view = getLibraryEntry(ctx.database.db, entryId);
  if (!view) notFound();
  const { entry, question } = view;
  const demo = entry.methodology === "demo";
  const editing = sp.edit === "1";

  return (
    <>
      <PageHeader title={question.text} eyebrow="My best answer">
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={CATEGORY_TONES[question.category]}>{CATEGORY_LABELS[question.category]}</Chip>
          <Chip>{METHODOLOGY_LABELS[entry.methodology]}</Chip>
          <LibraryStatusChip status={entry.status} stale={entry.stale} />
          {entry.verifiedAt ? <span>verified {dateFmt.format(entry.verifiedAt)}</span> : null}
          <Link href={`/library${demo ? "?method=demo" : ""}`} className="font-semibold text-accent-text underline">All best answers</Link>
        </span>
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {question.upgrade ? <UpgradeNote upgrade={question.upgrade} className="mb-5" /> : null}
      {sp.saved ? <Banner tone="ok">Saved to your library as a draft. Check every claim, fill any gaps, then mark it verified.</Banner> : null}
      {sp.updated !== undefined ? (
        <Banner tone={sp.updated === "0" ? "ok" : "info"}>
          Saved.{" "}
          {sp.updated === "0"
            ? "Every claim cites a verified fact."
            : `${sp.updated} sentence${sp.updated === "1" ? "" : "s"} still ${sp.updated === "1" ? "has a gap" : "have gaps"}: cite a verified fact, reword it as framing with no claim, or remove it.`}
        </Banner>
      ) : null}
      {sp.verified ? <Banner tone="ok">Marked verified. It now comes up in the flashcard drill.</Banner> : null}
      {entry.stale ? (
        <Banner tone="info">
          A fact this answer cites was edited, unverified or deleted after the answer was saved. Re-read it against your{" "}
          <Link href="/profile" className="font-semibold text-accent-text underline">profile</Link>, then verify it again or edit it.
        </Banner>
      ) : null}

      {editing ? (
        <Editor entryId={entry.id} sentences={entry.answer} facts={view.verifiedFacts} demo={demo} />
      ) : (
        <>
          <Card className="mb-8">
            <CitedAnswer sentences={entry.answer} facts={view.citedFacts} showParts={demo} />
          </Card>
          <div className="mb-8 flex flex-wrap items-center gap-4">
            <ButtonLink title="Edit this best answer" href={`/library/${entry.id}?edit=1`} variant="secondary" icon={<Pencil />}>
              Edit
            </ButtonLink>
            {entry.status === "verified" && !entry.stale ? (
              <form action={unverifyLibraryAnswerAction.bind(null, entry.id)}>
                <SubmitButton title="Turn this answer back into a draft" variant="secondary" icon={<Undo2 />} pending="Saving…">Back to draft</SubmitButton>
              </form>
            ) : (
              <form action={verifyLibraryAnswerAction.bind(null, entry.id)}>
                <SubmitButton title="Check every citation against your verified facts and mark the answer verified" icon={<ShieldCheck />} pending="Checking…" disabled={view.gaps > 0}>
                  {entry.stale ? "Re-verify" : "Mark verified"}
                </SubmitButton>
              </form>
            )}
            {view.gaps > 0 ? (
              <span className="text-sm text-product">
                {view.gaps} gap{view.gaps === 1 ? "" : "s"} to fill before this can be verified.
              </span>
            ) : null}
          </div>
        </>
      )}

      <section className="mb-8 space-y-1 text-sm text-muted">
        {view.sibling ? (
          <p>
            <Link href={`/library/${view.sibling.id}`} className="font-semibold text-accent-text underline">
              {METHODOLOGY_LABELS[view.sibling.methodology]} version
            </Link>{" "}
            ({view.sibling.status}).
          </p>
        ) : null}
        {entry.promotedFromAttemptId ? (
          <p>
            Saved from a <Link href={`/practice/attempts/${entry.promotedFromAttemptId}`} className="font-semibold text-accent-text underline">practice answer</Link>.
          </p>
        ) : null}
        {entry.origin === "imported" ? <p>Imported from your own document of answers.</p> : null}
        {entry.origin === "ai" ? <p>Saved from an AI answer in the Question bank. Check every line and fill the gaps before you verify it.</p> : null}
      </section>

      <details>
        <summary title="Delete this best answer, after a check" className="cursor-pointer text-sm font-semibold text-danger">Delete this answer</summary>
        <form action={deleteLibraryAnswerAction.bind(null, entry.id, entry.methodology)} className="mt-3">
          <SubmitButton title="Delete this best answer for good" variant="danger" icon={<Trash2 />} pending="Deleting…">Delete permanently</SubmitButton>
        </form>
      </details>
    </>
  );
}

function Editor({
  entryId,
  sentences,
  facts,
  demo,
}: {
  entryId: string;
  sentences: CitedSentence[];
  facts: { id: string; type: string; text: string }[];
  demo: boolean;
}) {
  const rows: (CitedSentence | null)[] = [...sentences, ...Array.from({ length: EXTRA_ROWS }, () => null)];
  return (
    <form action={updateLibraryAnswerAction.bind(null, entryId, rows.length)} className="mb-8 space-y-4">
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
        <Link href={`/library/${entryId}`} className="text-sm underline">Cancel</Link>
      </div>
    </form>
  );
}
