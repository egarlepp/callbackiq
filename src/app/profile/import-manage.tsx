import { CheckCheck, Download, FileUser, PenLine, RefreshCw, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { deleteImportAction, renameCvAction, replaceCvAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { Chip, Field, inputClass } from "@/components/ui";
import type { ProfileImport } from "@/lib/services/user-profile";

/*
 * Managing Profile imports with no client code: each action opens in a
 * <details> panel that says what will happen before anything is changed.
 */

export const IMPORT_STATUS: Record<string, { label: string; tone: "people" | "process" | "product" | "danger" }> = {
  pending: { label: "Facts not extracted", tone: "process" },
  parsed: { label: "Facts awaiting verification", tone: "product" },
  reviewed: { label: "Verified", tone: "people" },
  failed: { label: "Extraction failed", tone: "danger" },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function sizeLabel(bytes: number | null): string {
  if (bytes === null) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const summaryClass =
  "inline-flex cursor-pointer list-none items-center gap-1.5 text-sm font-bold hover:underline [&::-webkit-details-marker]:hidden [&_svg]:size-4";

/**
 * What to do with the facts an import added. Verified facts are kept unless
 * the user picks the last option, because answers may cite them.
 */
function FactChoice({ doc, verb }: { doc: ProfileImport; verb: "deleting" | "replacing" }) {
  if (doc.facts === 0) return <input type="hidden" name="facts" value="keep_all" />;
  const unverified = doc.facts - doc.verifiedFacts;
  const options = [
    {
      value: "drop_unverified",
      label:
        unverified && doc.verifiedFacts
          ? `Keep the ${plural(doc.verifiedFacts, "verified fact")}, delete the ${plural(unverified, "unverified one")}`
          : unverified
            ? `Delete ${unverified === 1 ? "the unverified fact" : `the ${unverified} unverified facts`}`
            : `Keep ${doc.verifiedFacts === 1 ? "the verified fact" : `all ${doc.verifiedFacts} verified facts`}`,
      hint: verb === "replacing" ? "Recommended. Extracting the new CV skips facts you already have word for word." : "Recommended. Answers can keep citing what you verified.",
    },
    { value: "keep_all", label: doc.facts === 1 ? "Keep it" : `Keep all ${doc.facts} facts`, hint: "Unverified ones stay on your list to verify." },
    {
      value: "drop_all",
      label: doc.verifiedFacts ? `Delete ${doc.facts === 1 ? "it" : `all ${doc.facts} facts`}, verified ones too` : `Delete ${doc.facts === 1 ? "it" : `all ${doc.facts} facts`}`,
      hint: "Answers that cite them are flagged for review. This cannot be undone.",
    },
  ].filter((o) => !(o.value === "keep_all" && unverified === 0) && !(o.value === "drop_all" && doc.verifiedFacts === 0));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-bold text-ink">
        Its {plural(doc.facts, "fact")} ({doc.verifiedFacts} verified)
      </legend>
      {options.map((o, i) => (
        <label key={o.value} className="flex gap-2 text-sm">
          <input type="radio" name="facts" value={o.value} defaultChecked={i === 0} className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="text-ink">{o.label}</span>
            {o.hint ? <span className="block text-xs text-muted">{o.hint}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const KIND_NOUN: Record<ProfileImport["kind"], string> = { cv: "CV", linkedin: "LinkedIn import", playbook: "playbook import", web: "GitHub or portfolio import" };

/** "Delete": opens a panel that asks what to do with the facts before deleting. */
export function DeleteImport({ doc }: { doc: ProfileImport }) {
  return (
    <details className="min-w-0 open:basis-full">
      <summary title="Delete this import; you choose what happens to its facts first" className={`${summaryClass} text-danger`}>
        <Trash2 aria-hidden />
        Delete
      </summary>
      <form action={deleteImportAction.bind(null, doc.id)} className="mt-3 space-y-3 rounded-lg border border-danger/40 bg-surface-2 p-3" aria-label={`Delete ${doc.title}`}>
        <p className="text-sm text-ink">
          Delete this {KIND_NOUN[doc.kind]} and its encrypted file?
          {doc.kind === "playbook" ? " Questions, answers and lessons it added stay in your bank." : ""}
          {doc.jobs.length ? ` ${plural(doc.jobs.length, "job")} using it will show no CV until you pick another.` : ""}
        </p>
        <FactChoice doc={doc} verb="deleting" />
        <SubmitButton title="Delete this import for good" variant="danger" icon={<Trash2 />} pending="Deleting…">
          Yes, delete it
        </SubmitButton>
      </form>
    </details>
  );
}

/** One CV on the "Your CVs" card: what it is, which jobs use it, and what you can do with it. */
export function CvRow({ doc, hasKey }: { doc: ProfileImport; hasKey: boolean }) {
  const status = IMPORT_STATUS[doc.status];
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <div className="flex items-start gap-2.5">
        <FileUser className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-ink">{doc.title}</span>
            {status ? <Chip tone={status.tone}>{status.label}</Chip> : null}
          </div>
          <p className="text-xs text-muted">
            {[doc.fileName, sizeLabel(doc.sizeBytes), `uploaded ${shortDate(doc.createdAt)}`, plural(doc.facts, "fact")].filter(Boolean).join(" · ")}
          </p>
          <p className="text-xs text-text">
            {doc.jobs.length ? (
              <>
                Sent for:{" "}
                {doc.jobs.map((j, i) => (
                  <span key={j.id}>
                    {i ? ", " : ""}
                    <Link href={`/jobs/${j.id}?docs=1#files`} className="font-semibold text-accent-text underline">
                      {j.company ? `${j.title} at ${j.company}` : j.title}
                    </Link>
                  </span>
                ))}
              </>
            ) : (
              <span className="text-muted">Not picked for any job yet. Pick it on a job page under Documents.</span>
            )}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2 pl-7">
        {doc.fileId ? (
          <a href={`/api/profile/imports/${doc.id}`} download title="Download the original file, decrypted" className={`${summaryClass} text-accent-text`}>
            <Download aria-hidden />
            Download
          </a>
        ) : null}
        <details className="min-w-0 open:basis-full">
          <summary title="Give this CV a new name" className={`${summaryClass} text-accent-text`}>
            <PenLine aria-hidden />
            Rename
          </summary>
          <form action={renameCvAction.bind(null, doc.id)} className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="Name">
              <input name="title" required maxLength={120} defaultValue={doc.title} className={inputClass} />
            </Field>
            <SubmitButton title="Save the new name" variant="secondary" icon={<CheckCheck />} pending="Saving…">
              Save name
            </SubmitButton>
          </form>
        </details>
        <details className="min-w-0 open:basis-full">
          <summary title="Upload a newer version of this CV" className={`${summaryClass} text-accent-text`}>
            <RefreshCw aria-hidden />
            Replace with a newer version
          </summary>
          <form action={replaceCvAction.bind(null, doc.id)} className="mt-3 space-y-3 rounded-lg border border-line bg-surface-2 p-3">
            <p className="text-sm text-ink">
              The new file takes this CV&apos;s place{doc.jobs.length ? ` for ${plural(doc.jobs.length, "job")}` : ""} and the old file is deleted.
            </p>
            <Field label="Newer CV (.docx, .pdf, .md, .txt)">
              <input name="file" type="file" required accept=".docx,.pdf,.md,.txt" className="w-full min-w-0 text-sm" />
            </Field>
            <Field label="Name" hint="leave blank to keep it">
              <input name="title" maxLength={120} placeholder={doc.title} className={inputClass} />
            </Field>
            <FactChoice doc={doc} verb="replacing" />
            <label className="flex gap-2 text-sm">
              <input type="checkbox" name="extract" defaultChecked={hasKey} disabled={!hasKey} className="mt-0.5 size-4 shrink-0" />
              <span>
                <span className="text-ink">Extract facts from the new CV now</span>
                <span className="block text-xs text-muted">
                  {hasKey ? "Sends the CV's text to Claude. New facts arrive unverified; look-alikes are flagged for you to decide." : "Needs your Claude API key. You can extract later."}
                </span>
              </span>
            </label>
            <SubmitButton title="Replace the CV with the newer file; jobs that used it move to the new one" icon={<Upload />} pending="Replacing…">
              Replace CV
            </SubmitButton>
          </form>
        </details>
        <DeleteImport doc={doc} />
      </div>
    </li>
  );
}
