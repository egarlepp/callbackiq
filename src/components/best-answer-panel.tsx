import Link from "next/link";
import { ExternalLink, Pencil, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { deleteLibraryAnswerAction, unverifyLibraryAnswerAction, verifyLibraryAnswerAction } from "@/app/library/actions";
import { CitedAnswer, LibraryStatusChip } from "@/components/cited-answer";
import { LibraryAnswerEditor } from "@/components/library-answer-editor";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, METHODOLOGY_LABELS } from "@/components/ui";
import type { Methodology } from "@/lib/db/schema";
import type { LibraryEntryDetail } from "@/lib/services/library";
import { rowPanelId } from "@/lib/table/row-panel-id";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** URL parameters the panel uses; a page drops them when it builds `here`. */
export const BEST_ANSWER_PARAMS = ["bestOpen", "bestEdit", "bestDone", "bestError"] as const;

export type BestAnswerParams = Partial<Record<(typeof BEST_ANSWER_PARAMS)[number], string>>;

/** The row panel key for one methodology's best answer. */
export const bestPanelKey = (m: Methodology) => `best-${m}`;

/** Adds query parameters to a path that may already have some. */
function withQuery(path: string, params: Record<string, string>): string {
  const [base, query = ""] = path.split("?");
  const q = new URLSearchParams(query);
  for (const [k, v] of Object.entries(params)) q.set(k, v);
  const qs = q.toString();
  return `${base}${qs ? `?${qs}` : ""}`;
}

/** `path` with the panel's own parameters removed, plus any others the caller drops. */
export function pathWithout(path: string, query: Record<string, string | string[] | undefined>, drop: readonly string[] = []): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if ((BEST_ANSWER_PARAMS as readonly string[]).includes(k) || drop.includes(k) || v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) q.append(k, one);
  }
  const qs = q.toString();
  return `${path}${qs ? `?${qs}` : ""}`;
}

/** `path` with only the listed query parameters kept from `query`, then `set` added. */
export function pathKeeping(path: string, query: Record<string, string | string[] | undefined>, keep: readonly string[], set: Record<string, string> = {}): string {
  const picked: Record<string, string | string[] | undefined> = {};
  for (const k of keep) picked[k] = query[k];
  return withQuery(pathWithout(path, picked), set);
}

function doneMessage(done: string): { tone: "ok" | "info"; text: string } | null {
  if (done === "verified") return { tone: "ok", text: "Marked verified. It now comes up in the flashcard drill." };
  if (done === "unverified") return { tone: "info", text: "Back to draft." };
  const updated = /^updated-(\d+)$/.exec(done);
  if (!updated) return null;
  const gaps = Number(updated[1]);
  return gaps === 0
    ? { tone: "ok", text: "Saved. Every claim cites a verified fact." }
    : { tone: "info", text: `Saved. ${gaps} sentence${gaps === 1 ? " still has a gap" : "s still have gaps"}: cite a verified fact, reword it as framing with no claim, or remove it.` };
}

/**
 * A best answer shown in place under its question in a table: the full answer
 * with its citations, and everything its own page offers (edit, verify, back
 * to draft, delete). Each action returns here with the panel still open.
 */
export function BestAnswerPanel({
  detail,
  here,
  tableId,
  rowKey,
  params,
  verifiedFacts,
}: {
  detail: LibraryEntryDetail;
  /** This page's path and query, without the panel's own parameters. */
  here: string;
  tableId: string;
  rowKey: string;
  params: BestAnswerParams;
  /** Facts that can be cited; only needed while this answer is being edited. */
  verifiedFacts: readonly { id: string; type: string; text: string }[];
}) {
  const { entry, citedFacts, gaps } = detail;
  const demo = entry.methodology === "demo";
  const anchor = `#${rowPanelId(tableId, rowKey, bestPanelKey(entry.methodology))}`;
  const back = `${withQuery(here, { bestOpen: entry.id })}${anchor}`;
  const isOpen = params.bestOpen === entry.id || params.bestEdit === entry.id;
  const editing = params.bestEdit === entry.id;
  const done = isOpen && params.bestDone ? doneMessage(params.bestDone) : null;
  const error = isOpen ? params.bestError : undefined;
  const backField = <input type="hidden" name="back" value={back} />;

  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold text-ink">My best answer · {METHODOLOGY_LABELS[entry.methodology]}</span>
        <LibraryStatusChip status={entry.status} stale={entry.stale} />
        {entry.verifiedAt ? <span className="text-muted">verified {dateFmt.format(entry.verifiedAt)}</span> : null}
        {entry.origin === "ai" ? <span className="text-muted">· from an AI answer{entry.status === "verified" ? "" : ": check every line before you verify it"}</span> : null}
        {entry.origin === "imported" ? <span className="text-muted">· imported from your own document of answers</span> : null}
        {entry.promotedFromAttemptId ? (
          <span className="text-muted">
            · saved from a{" "}
            <Link href={`/practice/attempts/${entry.promotedFromAttemptId}`} className="font-semibold text-accent-text underline">practice answer</Link>
          </span>
        ) : null}
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {done ? <Banner tone={done.tone}>{done.text}</Banner> : null}
      {entry.stale && !editing ? (
        <Banner tone="info">
          A fact this answer cites was edited, unverified or deleted after the answer was saved. Re-read it against your{" "}
          <Link href="/profile" className="font-semibold text-accent-text underline">profile</Link>, then verify it again or edit it.
        </Banner>
      ) : null}

      {editing ? (
        <LibraryAnswerEditor entryId={entry.id} sentences={entry.answer} facts={verifiedFacts} demo={demo} cancelHref={back} back={back} />
      ) : (
        <>
          <CitedAnswer sentences={entry.answer} facts={citedFacts} showParts={demo} />
          <div className="flex flex-wrap items-center gap-3">
            <ButtonLink title="Edit this best answer here" href={`${withQuery(here, { bestEdit: entry.id })}${anchor}`} variant="secondary" icon={<Pencil />}>
              Edit
            </ButtonLink>
            {entry.status === "verified" && !entry.stale ? (
              <form action={unverifyLibraryAnswerAction.bind(null, entry.id)}>
                {backField}
                <SubmitButton title="Turn this answer back into a draft" variant="secondary" icon={<Undo2 />} pending="Saving…">Back to draft</SubmitButton>
              </form>
            ) : (
              <form action={verifyLibraryAnswerAction.bind(null, entry.id)}>
                {backField}
                <SubmitButton title="Check every citation against your verified facts and mark the answer verified" icon={<ShieldCheck />} pending="Checking…" disabled={gaps > 0}>
                  {entry.stale ? "Re-verify" : "Mark verified"}
                </SubmitButton>
              </form>
            )}
            {gaps > 0 ? (
              <span className="text-sm text-product">
                {gaps} gap{gaps === 1 ? "" : "s"} to fill before this can be verified.
              </span>
            ) : null}
            <ButtonLink title="Open this best answer on its own page" href={`/library/${entry.id}`} variant="secondary" icon={<ExternalLink />}>
              Open full page
            </ButtonLink>
          </div>
          <details>
            <summary title="Delete this best answer, after a check" className="cursor-pointer text-sm font-semibold text-danger">Delete this answer</summary>
            <form action={deleteLibraryAnswerAction.bind(null, entry.id, entry.methodology)} className="mt-3">
              <input type="hidden" name="back" value={here} />
              <SubmitButton title="Delete this best answer for good" variant="danger" icon={<Trash2 />} pending="Deleting…">Delete permanently</SubmitButton>
            </form>
          </details>
        </>
      )}
    </div>
  );
}
