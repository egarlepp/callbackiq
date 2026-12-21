import Link from "next/link";
import { UpgradeNote } from "@/components/upgrade-note";
import { notFound } from "next/navigation";
import { deleteLibraryAnswerAction, unverifyLibraryAnswerAction, verifyLibraryAnswerAction } from "../actions";
import { LibraryAnswerEditor } from "@/components/library-answer-editor";
import { CitedAnswer, LibraryStatusChip } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { Pencil, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { Banner, ButtonLink, CATEGORY_LABELS, CATEGORY_TONES, Card, Chip, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { getLibraryEntry } from "@/lib/services/library";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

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
      <PageHeader title={question.text}>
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
        <LibraryAnswerEditor entryId={entry.id} sentences={entry.answer} facts={view.verifiedFacts} demo={demo} cancelHref={`/library/${entry.id}`} />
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
        {entry.origin === "ai" ? <p>Written with Claude (AI answers in the Question bank, or Clean up with AI on a scored answer). Check every line and fill the gaps before you verify it.</p> : null}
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
