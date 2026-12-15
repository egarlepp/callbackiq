"use client";

import { ContactRound, FileArchive, FileText, Sparkles, Upload, X } from "lucide-react";
import { useActionState, useState } from "react";
import { importLinkedInAction, type LinkedInImportState } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Field } from "@/components/ui";

/**
 * The Profile page's LinkedIn import: a button that opens the steps for
 * getting the file from LinkedIn and the upload form. The ZIP is read on this
 * computer; the PDF, and the ZIP's job descriptions when the box is ticked,
 * go to Claude.
 */
export function LinkedInImport({ hasKey, startOpen = false }: { hasKey: boolean; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [state, action] = useActionState<LinkedInImportState, FormData>(importLinkedInAction, {});
  const [kind, setKind] = useState<"zip" | "pdf" | null>(null);
  const showForm = open;

  if (!showForm) {
    return (
      <div className="flex flex-wrap items-center gap-4">
        <button title="Import your LinkedIn data export ZIP or Save to PDF file" type="button" onClick={() => setOpen(true)} className={buttonClass("primary")}>
          <ContactRound aria-hidden />
          Import from LinkedIn
        </button>
        <p className="min-w-64 flex-1 text-sm text-muted">
          Roles, education, certifications, skills and recommendations from your LinkedIn data export or profile PDF. They
          arrive unverified, and anything already in your profile is skipped.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-line bg-surface-2/50 p-4 text-sm">
          <h3 className="mb-2 flex items-center gap-2 font-bold text-ink">
            <FileArchive className="size-[18px] text-accent-text" aria-hidden />
            Data export ZIP <span className="text-xs font-semibold text-people">Recommended</span>
          </h3>
          <ol className="list-decimal space-y-1 pl-5">
            <li>On linkedin.com, open Me, then Settings &amp; Privacy, then Data privacy.</li>
            <li>Choose Get a copy of your data (some accounts show Download your data).</li>
            <li>Pick the specific data option and tick the profile items, then Request archive.</li>
            <li>LinkedIn emails you a link, usually within minutes. Download the ZIP and choose it below.</li>
          </ol>
          <p className="mt-2 text-xs text-muted">
            Read on this computer. Only the profile files are opened; messages, connections and ads data are skipped and
            never stored. Includes recommendations you have received.
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface-2/50 p-4 text-sm">
          <h3 className="mb-2 flex items-center gap-2 font-bold text-ink">
            <FileText className="size-[18px] text-accent-text" aria-hidden />
            Profile PDF
          </h3>
          <ol className="list-decimal space-y-1 pl-5">
            <li>On linkedin.com in a browser (not the app), open Me, then View Profile.</li>
            <li>Click More under your name, then Save to PDF.</li>
            <li>Choose the downloaded PDF below.</li>
          </ol>
          <p className="mt-2 text-xs text-muted">
            Quicker to get, but it has no recommendations and its text goes to Claude to be split into facts. Email
            addresses, phone numbers and links are removed first.
          </p>
        </div>
      </div>

      <form action={action} className="flex flex-wrap items-end gap-4">
        <Field label="LinkedIn file (.zip or .pdf)">
          <input
            name="file"
            type="file"
            required
            accept=".zip,.pdf"
            onChange={(e) => {
              const name = e.target.files?.[0]?.name.toLowerCase() ?? "";
              setKind(name.endsWith(".zip") ? "zip" : name.endsWith(".pdf") ? "pdf" : null);
            }}
            className="text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-line-2 file:bg-surface file:px-4 file:font-bold file:text-ink"
          />
        </Field>
        {kind !== "pdf" ? (
          <label className="flex max-w-md items-start gap-2 pb-2 text-sm">
            <input type="checkbox" name="useClaude" defaultChecked={hasKey} disabled={!hasKey} className="mt-0.5 size-4 accent-accent" />
            <span>
              <span className="inline-flex items-center gap-1 font-semibold text-ink">
                <Sparkles className="size-4 text-accent-text" aria-hidden />
                Use Claude to split job descriptions into facts
              </span>
              <span className="block text-xs text-muted">
                {hasKey
                  ? "Sends your job descriptions and About section to the Claude API. Untick to split them line by line on this computer."
                  : "Needs your Claude API key. Without it, descriptions are split line by line."}
              </span>
            </span>
          </label>
        ) : null}
        <div className="flex gap-2">
          <SubmitButton title="Read the file and add its items as facts to verify" icon={<Upload />} pending="Importing…" disabled={kind === "pdf" && !hasKey}>
            Import
          </SubmitButton>
          <button title="Close without importing" type="button" onClick={() => setOpen(false)} className={buttonClass("ghost")}>
            <X aria-hidden />
            Cancel
          </button>
        </div>
      </form>
      {kind === "pdf" && !hasKey ? <p className="text-sm text-danger">Reading the PDF needs your Claude API key. The ZIP works without it.</p> : null}
    </div>
  );
}
