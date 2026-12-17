"use client";

import { CalendarPlus, Check, Tags, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { buttonClass, inputClass, selectClass } from "@/components/ui";
import { bulkAskAction } from "./actions";

/** The id the row checkboxes point at with their form="" attribute. */
export const ASK_BULK_FORM_ID = "ask-bulk";

const rowBoxes = () => [...document.querySelectorAll<HTMLInputElement>(`input[data-bulk-row][form="${ASK_BULK_FORM_ID}"]`)];

/**
 * Tag or delete many questions to ask at once. Row checkboxes are rendered by
 * the server table and joined to this form with form="ask-bulk"; this bar
 * only counts them and holds the changes.
 */
export function AskBulkBar({
  back,
  themes,
  stages,
  audiences,
  roles,
  companies,
  interviews,
}: {
  back: string;
  /** Interviews coming up, to put the ticked questions on one's list. */
  interviews: readonly { id: string; label: string }[];
  themes: readonly string[];
  stages: readonly string[];
  audiences: readonly string[];
  roles: readonly string[];
  companies: readonly { id: string; name: string }[];
}) {
  const [count, setCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const [toInterview, setToInterview] = useState(false);
  const [themeMode, setThemeMode] = useState("keep");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [returnTo, setReturnTo] = useState(back);
  const allRef = useRef<HTMLInputElement>(null);

  const recount = useCallback(() => {
    const boxes = rowBoxes();
    setTotal(boxes.length);
    setCount(boxes.filter((b) => b.checked).length);
    setConfirmDelete(false);
  }, []);

  useEffect(() => {
    recount();
    const onChange = (e: Event) => {
      if (e.target instanceof HTMLInputElement && e.target.dataset.bulkRow !== undefined) recount();
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, [recount]);

  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = count > 0 && count < total;
  }, [count, total]);

  // Keep a sort picked since the page loaded.
  const keepUrl = () => setReturnTo(`${window.location.pathname}${window.location.search}`);

  const selectAll = (on: boolean) => {
    for (const b of rowBoxes()) b.checked = on;
    recount();
  };

  const multi = (name: string, legend: string, values: readonly string[]) => (
    <fieldset className="text-[13px]">
      <legend className="mb-1 font-bold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {values.map((v) => (
          <label key={v} className="flex items-center gap-1.5">
            <input type="checkbox" name={name} value={v} className="size-4 accent-[var(--accent)]" />
            {v}
          </label>
        ))}
      </div>
      <input name={`${name}Other`} maxLength={400} placeholder="Others, comma separated" aria-label={`Other: ${legend}`} className={`${inputClass} mt-1.5 min-h-9 max-w-sm py-1 text-[13px]`} />
    </fieldset>
  );

  return (
    <form id={ASK_BULK_FORM_ID} action={bulkAskAction} onSubmit={keepUrl} className="sticky top-[var(--pinned-top,0px)] z-10 mb-3 rounded-xl border border-line bg-surface/95 px-4 py-3 backdrop-blur">
      <input type="hidden" name="back" value={returnTo} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input
            ref={allRef}
            type="checkbox"
            checked={total > 0 && count === total}
            onChange={(e) => selectAll(e.target.checked)}
            disabled={total === 0}
            aria-label="Select every question in this list"
            className="size-5 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed"
          />
          Select all {total ? `(${total})` : ""}
        </label>
        <span className="text-sm text-muted">{count ? `${count} selected` : "Tick questions to tag, add to an interview or delete"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            title={interviews.length ? "Put the ticked questions on an upcoming interview's list" : "No interviews coming up: add one on a job's page first"}
            type="button"
            onClick={() => {
              setToInterview((o) => !o);
              setOpen(false);
            }}
            disabled={!count || !interviews.length}
            aria-expanded={toInterview}
            className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
          >
            <CalendarPlus aria-hidden />
            Add to an interview
          </button>
          <button title="Set stage, interviewer, company or job on the ticked questions" type="button" onClick={() => {
              setOpen((o) => !o);
              setToInterview(false);
            }} disabled={!count} aria-expanded={open} className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
            <Tags aria-hidden />
            Tag selected
          </button>
          {confirmDelete ? (
            <>
              <button title="Delete the ticked questions for good" type="submit" name="intent" value="delete" onClick={keepUrl} className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}>
                <Trash2 aria-hidden />
                Delete {count}
              </button>
              <button title="Go back without deleting" type="button" onClick={() => setConfirmDelete(false)} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
                <X aria-hidden />
                Keep them
              </button>
            </>
          ) : (
            <button title="Delete the ticked questions, after a check" type="button" onClick={() => setConfirmDelete(true)} disabled={!count} className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}>
              <Trash2 aria-hidden />
              Delete selected
            </button>
          )}
        </div>
      </div>
      {toInterview && count && interviews.length ? (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3 text-[13px]">
          <label className="flex flex-col gap-1">
            <span className="font-bold text-ink">Interview</span>
            <select name="bulkRound" required defaultValue={interviews[0]?.id} className={`${selectClass} min-h-9 py-1 text-[13px]`}>
              {interviews.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </label>
          <button title="Add the ticked questions to the end of that interview's list" type="submit" name="intent" value="interview" onClick={keepUrl} className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}>
            <CalendarPlus aria-hidden />
            Add {count} to its list
          </button>
          <span className="text-xs text-muted">Questions already on its list are skipped. An interview holds up to 12.</span>
        </div>
      ) : null}
      {open && count ? (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-end gap-4 text-[13px]">
            <label className="flex flex-col gap-1">
              <span className="font-bold text-ink">Theme</span>
              <select name="themeMode" value={themeMode} onChange={(e) => setThemeMode(e.target.value)} className={`${selectClass} min-h-9 py-1 text-[13px]`}>
                <option value="keep">Keep as is</option>
                <option value="set">Set to…</option>
                <option value="clear">Clear</option>
              </select>
            </label>
            {themeMode === "set" ? (
              <label className="flex flex-col gap-1">
                <span className="font-bold text-ink">New theme</span>
                <input name="bulkTheme" list="ask-theme-choices" required maxLength={120} className={`${inputClass} min-h-9 py-1 text-[13px]`} />
                <datalist id="ask-theme-choices">
                  {themes.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </label>
            ) : null}
            <label className="flex flex-col gap-1">
              <span className="font-bold text-ink">Company</span>
              <select name="bulkCompany" defaultValue="" className={`${selectClass} min-h-9 py-1 text-[13px]`}>
                <option value="">Keep as is</option>
                <option value="__any">Any company</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    Only {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-xs text-muted">Ticked tags below are added to each question; tags they already have stay.</p>
          {multi("bulkStage", "Add when in the process", stages)}
          {multi("bulkAudience", "Add who to ask", audiences)}
          {roles.length ? multi("bulkRole", "Add the kind of job", roles) : null}
          <button title="Save these tags on the ticked questions" type="submit" name="intent" value="tag" onClick={keepUrl} className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}>
            <Check aria-hidden />
            Apply to {count} {count === 1 ? "question" : "questions"}
          </button>
        </div>
      ) : null}
    </form>
  );
}
