import {
  ArrowRightLeft,
  AudioLines,
  ExternalLink,
  FileText,
  Link2Off,
  MoreHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { extractAction } from "@/app/actions";
import { aiLastRun } from "@/lib/app/server";
import { unlinkSourceAction } from "@/app/sources/[id]/manage-actions";
import { DeleteImportForm } from "@/components/delete-import-form";
import {
  IMPORT_STATUS,
  importStatusLabel,
} from "@/components/import-status";
import { Chip } from "@/components/ui";
import { jobHref, sourceHref } from "@/lib/links";
import type { DeletePreview } from "@/lib/services/source-delete";
import type { JobProject } from "@/lib/services/jobs";

/*
 * A job's imported transcripts, notes and recordings: each interview's own
 * imports inside its row in the Interviews card, and the pieces the Artifacts
 * tab shows for an open import.
 */

export type JobImport = JobProject["sources"][number];

const smallButton =
  "inline-flex items-center gap-1 text-xs font-bold text-accent-text hover:underline [&_svg]:size-3";

export function StatusChip({ item }: { item: JobImport }) {
  return (
    <Chip tone={IMPORT_STATUS[item.status]?.tone}>
      {importStatusLabel(item.status, item.questions)}
    </Chip>
  );
}

/** Extract, when the import has not been extracted yet (or extraction failed). */
export function ExtractButton({ item, hasKey }: { item: JobImport; hasKey: boolean }) {
  if (item.status !== "pending" && item.status !== "failed") return null;
  return (
    <form action={extractAction.bind(null, item.id)}>
      <button
        type="submit"
        disabled={!hasKey}
        title={
          hasKey
            ? `The AI pulls the interview questions out of this import (uses your AI service). ${aiLastRun(`extract-questions:${item.id}`)}`.trim()
            : "Connect an AI service in Settings to extract"
        }
        className={`${smallButton} disabled:cursor-not-allowed disabled:opacity-50`}
      >
        <Sparkles aria-hidden />
        {item.status === "failed" ? "Extract again" : "Extract"}
      </button>
    </form>
  );
}

/** Unlink, Move and, given its preview, Delete for one import. */
export function ImportManage({
  roleId,
  item,
  preview,
}: {
  roleId: string;
  item: JobImport;
  preview: DeletePreview | undefined;
}) {
  return (
    <>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <form action={unlinkSourceAction.bind(null, item.id)}>
          <input type="hidden" name="back" value={jobHref(roleId)} />
          <button
            type="submit"
            title="Take this import off the job; it stays in Imports and its questions stay in your bank"
            className={smallButton}
          >
            <Link2Off aria-hidden />
            Unlink
          </button>
        </form>
        <Link
          href={`${sourceHref(item.id)}#manage`}
          title="Move this import to another job or interview"
          className={smallButton}
        >
          <ArrowRightLeft aria-hidden />
          Move
        </Link>
      </div>
      {preview ? (
        <details>
          <summary className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-danger">
            <Trash2 className="size-3" aria-hidden />
            Delete…
          </summary>
          <DeleteImportForm
            docId={item.id}
            preview={preview}
            recording={item.format === "audio"}
          />
        </details>
      ) : null}
    </>
  );
}

/** Unlink, Move and Delete, folded away behind "⋯". */
function ImportMenu({
  roleId,
  item,
  preview,
}: {
  roleId: string;
  item: JobImport;
  preview: DeletePreview | undefined;
}) {
  return (
    <details className="group">
      <summary
        className="inline-flex cursor-pointer list-none items-center gap-1 rounded px-1 text-xs font-bold text-muted hover:text-ink"
        aria-label={`More for ${item.title}`}
      >
        <MoreHorizontal className="size-4" aria-hidden />
        <span className="sr-only">More</span>
      </summary>
      <div className="mt-2 space-y-2 rounded-lg border border-line bg-surface p-3">
        <ImportManage roleId={roleId} item={item} preview={preview} />
      </div>
    </details>
  );
}

/**
 * One interview's imports inside its row in the Interviews card. An interview
 * that has happened and has none gets a dashed spot that opens Import on it.
 */
export function RoundImports({
  roleId,
  roundId,
  imports,
  previews,
  hasKey,
  happened,
}: {
  roleId: string;
  roundId: string;
  imports: readonly JobImport[];
  previews: ReadonlyMap<string, DeletePreview>;
  hasKey: boolean;
  /** The interview's date has come, so there may be something to import. */
  happened: boolean;
}) {
  const mine = imports.filter((s) => s.roundId === roundId);
  if (!mine.length) {
    return happened ? (
      <Link
        href={`/import?job=${encodeURIComponent(roleId)}&interview=${encodeURIComponent(roundId)}&mode=recording`}
        title="Import this interview's recording, transcript or notes"
        className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-dashed border-line-2 px-2.5 py-1 text-xs font-bold text-muted hover:border-accent hover:text-accent-text"
      >
        <Upload className="size-3" aria-hidden />
        Import
      </Link>
    ) : null;
  }
  return (
    <ul className="mt-2 space-y-1.5">
      {mine.map((item) => (
        <li
          key={item.id}
          className="rounded-md border border-line bg-surface-2/60 px-2.5 py-1.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={sourceHref(item.id)}
              className="inline-flex min-w-0 items-center gap-1.5 text-xs font-bold text-ink hover:underline"
            >
              {item.format === "audio" ? (
                <AudioLines className="size-3 shrink-0" aria-hidden />
              ) : (
                <FileText className="size-3 shrink-0" aria-hidden />
              )}
              <span className="truncate">{item.title}</span>
            </Link>
            <StatusChip item={item} />
          </div>
          <div className="mt-1 flex flex-wrap items-start gap-x-3 gap-y-1">
            <ExtractButton item={item} hasKey={hasKey} />
            <Link
              href={sourceHref(item.id)}
              title="Open this import's page"
              className={smallButton}
            >
              <ExternalLink aria-hidden />
              Open
            </Link>
            <ImportMenu
              roleId={roleId}
              item={item}
              preview={previews.get(item.id)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
