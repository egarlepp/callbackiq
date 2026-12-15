import { ListChecks } from "lucide-react";
import type { ExtractOption } from "@/lib/db/schema";
import { EXTRACT_OPTION_FIELD, EXTRACT_OPTION_INFO, EXTRACT_OPTIONS_SHOWN_FIELD } from "@/lib/ingest/extract-options";

/**
 * The "Also do" ticks for question extraction: steps the interview page
 * already offers, run for the transcript's interview. Used on the Import page
 * (saved for later, nothing runs), the Extract step, and the review form
 * (the steps that need reviewed questions). Without an interview the steps are
 * shown but can't be ticked.
 */
export function ExtractOptionsFields({
  picked,
  available,
  show = "all",
  legend = "When you extract, also",
  unavailableNote = "These need the transcript tied to one of the job's interviews.",
  showCore = false,
}: {
  picked: readonly ExtractOption[];
  /** False when there is no interview to run them for. */
  available: boolean;
  /** Which steps to list: all, only those that run with extraction, or only those that run after the review. */
  show?: "all" | "extract" | "review";
  legend?: string;
  unavailableNote?: string;
  /** Lists "Questions and my answers" first, ticked and fixed. */
  showCore?: boolean;
}) {
  const items = EXTRACT_OPTION_INFO.filter((i) => show === "all" || i.when === show);
  return (
    <fieldset className="text-sm">
      <legend className="flex items-center gap-1.5 font-bold text-ink">
        <ListChecks className="size-4 text-accent-text" aria-hidden />
        {legend}
      </legend>
      {available ? <input type="hidden" name={EXTRACT_OPTIONS_SHOWN_FIELD} value="1" /> : null}
      <ul className="mt-1.5 space-y-1.5">
        {showCore ? (
          <li>
            <label className="flex items-start gap-2 text-muted">
              <input type="checkbox" checked disabled readOnly className="mt-0.5 size-4 accent-[var(--accent)]" />
              <span>
                <span className="font-semibold">Questions and my answers</span> <span className="text-xs">always; this is what extraction does</span>
              </span>
            </label>
          </li>
        ) : null}
        {items.map((i) => (
          <li key={i.option}>
            <label className={`flex items-start gap-2 ${available ? "" : "text-muted"}`}>
              <input
                type="checkbox"
                name={EXTRACT_OPTION_FIELD}
                value={i.option}
                defaultChecked={available && picked.includes(i.option)}
                disabled={!available}
                className="mt-0.5 size-4 accent-[var(--accent)]"
              />
              <span>
                <span className="font-semibold">{i.label}</span> <span className="text-xs text-muted">{i.hint}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-muted">
        {available ? "Each tick is one more Claude call, a few cents each." : unavailableNote}
      </p>
    </fieldset>
  );
}
