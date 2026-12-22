"use client";

import { FileUp } from "lucide-react";
import { useActionState } from "react";
import { storeAnswersDocumentAction, type AnswersFormState } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Field, inputClass } from "@/components/ui";

export function AnswersDocumentForm() {
  const [state, action] = useActionState<AnswersFormState, FormData>(storeAnswersDocumentAction, {});
  return (
    <form action={action} className="max-w-2xl space-y-5 rounded-xl border border-line bg-surface p-6">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <Field label="Title" hint="defaults to the file name">
        <input name="title" className={inputClass} placeholder="Interview playbook" />
      </Field>
      <Field label="File" hint=".txt, .md, .docx, .pdf or a playbook .html page, up to 20 MB">
        <input name="file" type="file" accept=".txt,.md,.markdown,.docx,.pdf,.html,.htm" className="text-sm" />
      </Field>
      <Field label="Or paste the text">
        <textarea name="text" rows={8} className={inputClass} />
      </Field>
      <p className="text-xs text-muted">
        The document is encrypted on this computer. Nothing is sent to the AI until you choose to pull the answers out. A playbook
        saved as an .html page is read on this computer instead, with its themes, rounds and Article way answers, and never goes to
        the AI.
      </p>
      <SubmitButton title="Encrypt the document so you can pull answers from it" icon={<FileUp />} pending="Encrypting…">Add document</SubmitButton>
    </form>
  );
}
