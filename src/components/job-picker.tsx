"use client";

import { BriefcaseBusiness, Plus, X } from "lucide-react";
import { useId, useRef, useState, useTransition } from "react";
import { companyChoicesAction, quickAddJobAction } from "@/app/jobs/actions";
import { CompanyPicker, type CompanyChoice, type CompanyPick } from "@/components/company-picker";
import { Banner, Button, Field, inputClass, selectClass } from "@/components/ui";
import { CompanyLookPicker, type CompanyLookValue } from "@/components/company-look-picker";
import { JOB_STAGES, WORK_ARRANGEMENTS } from "@/lib/db/schema";
import { ARRANGEMENT_LABELS, STAGE_LABELS } from "@/lib/jobs/labels";
import type { JobOption } from "@/lib/services/jobs";

/**
 * Picks the job (and with it, the company) that new content belongs to, with
 * an "Add job" button beside it. Adding a job happens in a small dialog and
 * never submits or reloads the surrounding form, so a chosen file or pasted
 * text stays where it is.
 *
 * The dialog's inputs have no `name`, so they are never sent with the form
 * around the picker; only the select (`name`) is.
 */
export function JobPicker({
  jobs: initialJobs,
  name = "roleId",
  defaultValue = "",
  label = "Job",
  hint,
  emptyLabel = "Not linked to a job",
  required = false,
  onChange,
}: {
  jobs: readonly JobOption[];
  name?: string;
  defaultValue?: string;
  label?: string;
  hint?: string;
  emptyLabel?: string;
  required?: boolean;
  onChange?: (roleId: string) => void;
}) {
  const [jobs, setJobs] = useState<readonly JobOption[]>(initialJobs);
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const companyRef = useRef<HTMLSelectElement>(null);
  // Loaded when the dialog first opens, so pages using the picker need not pass them.
  const [companies, setCompanies] = useState<readonly CompanyChoice[] | null>(null);
  const [company, setCompany] = useState<CompanyPick>({ companyId: null, name: "", website: null });
  const roleRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLSelectElement>(null);
  const arrangementRef = useRef<HTMLSelectElement>(null);
  const titleId = useId();
  // Null until the user picks something, so an existing company keeps its look.
  const [look, setLook] = useState<CompanyLookValue | null>(null);
  const [lookKey, setLookKey] = useState(0);

  const pick = (roleId: string) => {
    setValue(roleId);
    onChange?.(roleId);
  };

  const open = () => {
    setError(null);
    dialogRef.current?.showModal();
    if (companies === null) {
      void companyChoicesAction().then((list) => setCompanies(list), () => setCompanies([]));
    }
    companyRef.current?.focus();
  };

  const add = () => {
    setError(null);
    startTransition(async () => {
      const res = await quickAddJobAction({
        companyId: company.companyId,
        company: company.name,
        role: roleRef.current?.value ?? "",
        stage: stageRef.current?.value ?? "applied",
        workArrangement: arrangementRef.current?.value ?? "",
        companyLook: look,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setJobs(res.jobs);
      pick(res.job.roleId);
      if (roleRef.current) roleRef.current.value = "";
      setCompanies(res.companies);
      setCompany({ companyId: null, name: "", website: null });
      setLook(null);
      setLookKey((k) => k + 1);
      dialogRef.current?.close();
    });
  };

  return (
    <div>
      <Field label={label} hint={hint}>
        <div className="flex gap-2">
          <select
            name={name}
            value={value}
            required={required}
            onChange={(e) => pick(e.target.value)}
            className={`${selectClass} min-w-0 flex-1`}
          >
            <option value="" disabled={required}>
              {required ? "Choose a job…" : emptyLabel}
            </option>
            {jobs.map((j) => (
              <option key={j.roleId} value={j.roleId}>
                {j.label}
              </option>
            ))}
          </select>
          <Button title="Add a new job without leaving this page" type="button" variant="secondary" icon={<Plus />} onClick={open}>
            Add job
          </Button>
        </div>
      </Field>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          // Enter would otherwise submit the form around the picker.
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            add();
          }
        }}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/50"
      >
        <div className="space-y-4 p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <BriefcaseBusiness className="size-5 text-accent-text" aria-hidden />
              Add a job
            </h2>
            <button title="Close without adding a job" type="button" onClick={() => dialogRef.current?.close()} aria-label="Close" className="text-muted hover:text-ink">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          {error ? <Banner tone="error">{error}</Banner> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Company">
                {companies === null ? (
                  <p className="text-sm text-muted">Loading your companies…</p>
                ) : (
                  <CompanyPicker key={lookKey} companies={companies} onChange={setCompany} inputRef={companyRef} />
                )}
              </Field>
            </div>
            <Field label="Role title">
              <input ref={roleRef} maxLength={120} className={inputClass} autoComplete="off" />
            </Field>
            <Field label="Stage">
              <select ref={stageRef} defaultValue="applied" className={`${selectClass} w-full`}>
                {JOB_STAGES.filter((s) => s !== "closed").map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Work arrangement">
              <select ref={arrangementRef} defaultValue="" className={`${selectClass} w-full`}>
                <option value="">Not sure yet</option>
                {WORK_ARRANGEMENTS.map((a) => (
                  <option key={a} value={a}>
                    {ARRANGEMENT_LABELS[a]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {company.companyId === null && company.name ? (
            <details className="rounded-lg border border-line p-3">
              <summary className="cursor-pointer text-sm font-bold text-ink">New company&apos;s icon and color (optional)</summary>
              <div className="mt-3">
                <CompanyLookPicker key={lookKey} company={company.name} onChange={setLook} />
              </div>
            </details>
          ) : null}
          <p className="text-xs text-muted">
            Add links, pay, the job description and interviews on the job&apos;s page later. If this job already exists, it is
            picked instead of added twice.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button title="Add the job and pick it"
              type="button"
              icon={pending ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Plus />}
              onClick={add}
              disabled={pending}
              aria-busy={pending}
            >
              {pending ? "Adding…" : "Add job"}
            </Button>
            <Button title="Close without adding a job" type="button" variant="ghost" onClick={() => dialogRef.current?.close()}>
              Cancel
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
