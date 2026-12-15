"use client";

import { FileUp, Lock } from "lucide-react";
import { useActionState } from "react";
import { importAction, type FormState } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { JobPicker } from "@/components/job-picker";
import { Banner, Field, inputClass } from "@/components/ui";
import type { JobOption } from "@/lib/services/jobs";

export function ImportForm({ jobs, defaultJob }: { jobs: readonly JobOption[]; defaultJob?: string }) {
  const [state, action] = useActionState<FormState, FormData>(importAction, {});
  return (
    <form action={action} className="grid gap-5 lg:grid-cols-[3fr_2fr]">
      {state.error ? <div className="lg:col-span-2"><Banner tone="error">{state.error}</Banner></div> : null}
      <div className="flex flex-col gap-5">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line-2 bg-surface px-6 py-12 text-center hover:border-accent">
          <FileUp className="size-8 text-accent" aria-hidden />
          <span className="text-xl font-extrabold text-ink">Choose a transcript or notes</span>
          <span className="text-sm">.txt, .md, .docx or .pdf, up to 20 MB. Encrypted on arrival.</span>
          <input name="file" type="file" accept=".txt,.md,.markdown,.docx,.pdf" className="mt-3 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-accent file:px-4 file:font-bold file:text-on-accent" />
        </label>
        <Field label="Or paste the text">
          <textarea name="text" rows={10} className={`${inputClass} font-mono`} />
        </Field>
      </div>
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
        <Field label="Title" hint="defaults to the file name">
          <input name="title" className={inputClass} placeholder="Fernbrook: Priya, round 2" />
        </Field>
        <Field label="Type">
          <select name="kind" className={inputClass} defaultValue="transcript">
            <option value="transcript">Transcript</option>
            <option value="notes">Notes</option>
          </select>
        </Field>
        <JobPicker jobs={jobs} defaultValue={defaultJob} hint="sets the company too" />
        <Field label="Interview date">
          <input name="interviewDate" type="date" className={inputClass} />
        </Field>
        <Field label="Interviewers" hint="comma separated">
          <input name="interviewers" className={inputClass} placeholder="Priya, Dan" />
        </Field>
      <label className="flex items-start gap-2 text-sm">
        <input name="consent" type="checkbox" required className="mt-1 size-4 accent-[var(--accent)]" />
        <span>I may use this transcript: the conversation was recorded with consent, or these are my own notes.</span>
      </label>
      <p className="text-xs text-muted">
        Importing encrypts the text on this computer. Nothing is sent to Claude until you choose to extract questions.
      </p>
      <SubmitButton title="Encrypt the transcript into your vault and add it to Sources" icon={<Lock />} pending="Encrypting…">Import and encrypt</SubmitButton>
      </div>
    </form>
  );
}
