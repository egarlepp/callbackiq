"use client";

import { FilePlus2 } from "lucide-react";
import { useActionState } from "react";
import { importJobDescriptionAction, type JdFormState } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { JobPicker } from "@/components/job-picker";
import { Banner, Field, inputClass } from "@/components/ui";
import type { JobOption } from "@/lib/services/jobs";

/** Adds a job description. With `fixedJob` the form is for that job only (no picker), as on a job's Job Fit panel. */
export function JobDescriptionForm({ jobs, defaultJob, fixedJob }: { jobs: readonly JobOption[]; defaultJob?: string; fixedJob?: string }) {
  const [state, action] = useActionState<JdFormState, FormData>(importJobDescriptionAction, {});
  return (
    <form action={action} className="max-w-2xl space-y-5 rounded-xl border border-line bg-surface p-6">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {fixedJob ? <input type="hidden" name="roleId" value={fixedJob} /> : <JobPicker jobs={jobs} defaultValue={defaultJob} required label="For which job?" />}
      <Field label="File" hint=".txt, .md, .docx or .pdf">
        <input name="file" type="file" accept=".txt,.md,.markdown,.docx,.pdf" className="text-sm" />
      </Field>
      <Field label="Or paste the job description">
        <textarea name="text" rows={8} className={inputClass} />
      </Field>
      <p className="text-xs text-muted">
        The job description is encrypted on this computer and filed with the job, replacing any it had before (the earlier one stays
        under Sources). Questions already tagged with the job count towards it. Nothing is sent to Claude until you choose to analyze it.
      </p>
      <SubmitButton title="Encrypt the job description and add it" icon={<FilePlus2 />} pending="Encrypting…">Add job description</SubmitButton>
    </form>
  );
}
