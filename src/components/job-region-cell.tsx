"use client";

import { Globe2, Pencil, Save, X } from "lucide-react";
import { useId, useRef, useState, useTransition } from "react";
import { setJobRegionsAction } from "@/app/jobs/actions";
import { RegionCheckboxes } from "@/components/region-checkboxes";
import { RegionChips } from "@/components/region-chips";
import { Button } from "@/components/ui";
import { DEFAULT_REGIONS } from "@/lib/questions/regions";

/**
 * A job's regions in a table cell, settable right there: the pencil opens the
 * shared region list in a dialog, and saving updates the job everywhere it is
 * shown. Questions asked for the job with no region of their own take it.
 */
export function JobRegionCell({
  roleId,
  job,
  regions,
  empty,
}: {
  roleId: string;
  job: string;
  regions: readonly string[];
  /** Shown when the job has no region; a dash by default. */
  empty?: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(regions));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const choices = [...new Set([...DEFAULT_REGIONS, ...regions])];

  const open = () => {
    setPicked(new Set(regions));
    setError(null);
    dialogRef.current?.showModal();
  };
  const save = () =>
    start(async () => {
      const res = await setJobRegionsAction(roleId, [...picked]);
      if (res.ok) dialogRef.current?.close();
      else setError(res.error);
    });

  return (
    <span className="inline-flex items-center gap-1.5">
      <RegionChips regions={regions} icon={empty !== undefined} empty={empty} />
      <button
        type="button"
        onClick={open}
        title={regions.length ? "Change the region" : "Set the region"}
        aria-label={`${regions.length ? "Change" : "Set"} the region for ${job}`}
        className="rounded p-1 text-muted hover:bg-surface-2 hover:text-accent-text"
      >
        <Pencil className="size-3.5" aria-hidden />
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-left font-normal whitespace-normal text-ink shadow-xl backdrop:bg-black/50"
      >
        <div className="space-y-4 p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <Globe2 className="size-5 text-accent-text" aria-hidden />
              Region for {job}
            </h2>
            <button title="Close without saving" type="button" onClick={() => dialogRef.current?.close()} aria-label="Close" className="text-muted hover:text-ink">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <RegionCheckboxes name="regions" choices={choices} checked={picked} onToggle={setPicked} />
          <p className="text-xs text-muted">Questions asked for this job that have no region of their own take this one.</p>
          {error ? (
            <p role="alert" className="text-sm font-bold text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button title="Save this job's regions" type="button" icon={<Save />} onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save region"}
            </Button>
            <Button title="Close without saving" type="button" variant="secondary" icon={<X />} onClick={() => dialogRef.current?.close()}>
              Cancel
            </Button>
          </div>
        </div>
      </dialog>
    </span>
  );
}
