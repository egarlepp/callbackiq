import Link from "next/link";
import { UpgradeNote } from "@/components/upgrade-note";
import { notFound } from "next/navigation";
import { deleteLibraryAnswerAction, unverifyLibraryAnswerAction, verifyLibraryAnswerAction } from "../actions";
import { LibraryAnswerEditor } from "@/components/library-answer-editor";
import { LibraryStatusChip } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { ArrowLeft, Pencil, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { Banner, ButtonLink, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { AiCard, AnswerCard, CompareCard, MissingCard } from "./parts";
import { aiForTasks, aiLastRun, requireUnlocked } from "@/lib/app/server";
import { runningRun } from "@/lib/services/ai-runs";
import { listGaps } from "@/lib/services/best-answer-gaps";
import { getProposal, improveRunKey } from "@/lib/services/best-answer-proposals";
import { getLibraryEntry } from "@/lib/services/library";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

type Params = { error?: string; saved?: string; updated?: string; verified?: string; edit?: string; compare?: string; fixed?: string; left?: string; replaced?: string; kept?: string };

const MAX_CRUMB = 60;
const shorten = (text: string) => (text.length > MAX_CRUMB ? `${text.slice(0, MAX_CRUMB - 1).trimEnd()}…` : text);

/** "2 sentences still need proof.", or that none do. */
function gapsLeft(count: string | undefined): string {
  const n = Number(count);
  if (!n) return "Every claim has a verified fact behind it, so you can mark it verified.";
  return `${n} ${n === 1 ? "sentence still needs" : "sentences still need"} proof.`;
}

export default async function LibraryEntryPage({ params, searchParams }: { params: Promise<{ entryId: string }>; searchParams: Promise<Params> }) {
  const { entryId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const view = getLibraryEntry(ctx.database.db, entryId);
  if (!view) notFound();
  const { entry, question } = view;
  const demo = entry.methodology === "demo";
  const editing = sp.edit === "1";
  const db = ctx.database.db;
  const gaps = listGaps(db, entry.answer);
  const proposal = editing ? null : getProposal(db, entry.id);
  const comparing = proposal !== null && sp.compare === "1";
  const running = runningRun(db, improveRunKey(entry.id)) !== undefined;
  const ai = await aiForTasks(["clean-best-answer", "write-best-answer"]);
  const ready = { clean: ai["clean-best-answer"].ready, best: ai["write-best-answer"].ready };

  return (
    <>
      <PageHeader title={question.text} eyebrow={shorten(question.text)}>
        <span className="flex flex-wrap items-center gap-2">
          <Link
            title="Back to the full list of your best answers"
            href={`/library${demo ? "?method=demo" : ""}`}
            className="mr-1 inline-flex items-center gap-1.5 rounded-md border border-line-2 bg-surface px-3 py-1 font-semibold text-ink hover:border-accent"
          >
            <ArrowLeft className="size-4" aria-hidden />
            All best answers
          </Link>
          <Chip tone={CATEGORY_TONES[question.category]}>{CATEGORY_LABELS[question.category]}</Chip>
          <Chip>{METHODOLOGY_LABELS[entry.methodology]}</Chip>
          <LibraryStatusChip status={entry.status} stale={entry.stale} />
          {entry.verifiedAt ? <span>verified {dateFmt.format(entry.verifiedAt)}</span> : null}
        </span>
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {question.upgrade ? <UpgradeNote upgrade={question.upgrade} className="mb-5" /> : null}
      {sp.saved ? <Banner tone="ok">Saved to your library as a draft. Check every claim, fill any gaps, then mark it verified.</Banner> : null}
      {sp.updated !== undefined ? <Banner tone={sp.updated === "0" ? "ok" : "info"}>Saved. {gapsLeft(sp.updated)}</Banner> : null}
      {sp.fixed ? (
        <Banner tone={sp.left === "0" ? "ok" : "info"}>
          {sp.fixed === "dropped" ? "Sentence dropped." : "Done. The fact is verified on your profile and backs this sentence."} {gapsLeft(sp.left)}
        </Banner>
      ) : null}
      {sp.replaced ? <Banner tone={sp.left === "0" ? "ok" : "info"}>The AI version is now your draft. Read every line before you verify it. {gapsLeft(sp.left)}</Banner> : null}
      {sp.kept ? <Banner tone="ok">Kept your answer. Nothing changed.</Banner> : null}
      {proposal && !comparing ? (
        <Banner tone="info">
          An AI version of this answer is waiting.{" "}
          <Link href={`/library/${entry.id}?compare=1`} className="font-semibold text-accent-text underline">Compare it with yours</Link>.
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
      ) : comparing ? (
        <CompareCard view={view} gaps={gaps} proposal={proposal} ready={ready[proposal.kind]} running={running} />
      ) : (
        <div className="mb-8 grid items-start gap-6 xl:grid-cols-2">
          <div className="space-y-6">
            <AnswerCard view={view} gaps={gaps} />
            <div className="flex flex-wrap items-center gap-4">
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
                {gapsLeft(String(view.gaps))}
              </span>
            ) : null}
            </div>
          </div>
          <div className="space-y-6">
            <MissingCard entryId={entry.id} gaps={gaps} />
            <AiCard entryId={entry.id} ready={ready} running={running} hasFacts={view.verifiedFacts.length > 0} lastRun={aiLastRun(improveRunKey(entry.id))} />
          </div>
        </div>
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
        {entry.origin === "ai" ? <p>Written with AI (on this page, AI answers in the Question bank, or Clean up with AI on a scored answer). Check every line and fill the gaps before you verify it.</p> : null}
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
