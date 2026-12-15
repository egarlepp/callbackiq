"use client";

import { Upload } from "lucide-react";
import { useActionState } from "react";
import { importProfileAction, type FormState } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Field, inputClass } from "@/components/ui";

export function ProfileUploadForm({ hasCvs }: { hasCvs: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(importProfileAction, {});
  return (
    <form action={action} className="space-y-3">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <Field label="CV file (.docx, .pdf, .md, .txt)">
        <input name="file" type="file" required accept=".docx,.pdf,.md,.txt" className="text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-line-2 file:bg-surface file:px-4 file:font-bold file:text-ink" />
      </Field>
      <Field label="Name" hint="optional, such as the kind of job it is for">
        <input name="title" maxLength={120} className={inputClass} placeholder={hasCvs ? "CV for enterprise roles" : "Defaults to the file name"} />
      </Field>
      <SubmitButton title="Encrypt the CV into your vault" icon={<Upload />} pending="Reading and encrypting…">
        {hasCvs ? "Add this CV" : "Upload CV"}
      </SubmitButton>
    </form>
  );
}
