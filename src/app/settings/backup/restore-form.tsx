"use client";

import { ArchiveRestore, FileUp, LockOpen, X } from "lucide-react";
import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button, Field, inputClass } from "@/components/ui";
import { BACKUP_EXTENSION, RESTORE_CONFIRM_WORD } from "@/lib/backup/constants";
import { discardBackupAction, restoreBackupAction, type RestoreFormState } from "./actions";

interface StagedSummary {
  id: string;
  createdAt: string;
  appVersion: string;
  files: number;
  bytes: number;
  /** What the backup's settings files hold, such as "calendar links". */
  settings: string[];
  schema: "same" | "older" | "newer";
  /** Database updates the restore applies to an older backup. */
  pending: number;
}

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/**
 * Restore in two steps: upload the file (checked, nothing decrypted), then
 * enter the backup's passphrase or recovery key. `replacing` is true when
 * this install already has data, which adds a typed confirmation.
 */
export function RestoreForm({ replacing }: { replacing: boolean }) {
  const [staged, setStaged] = useState<StagedSummary | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [mode, setMode] = useState<"passphrase" | "recovery">("passphrase");
  const [state, action] = useActionState<RestoreFormState, FormData>(restoreBackupAction, {});

  async function upload(file: File) {
    setUploading(true);
    setUploadError(null);
    setStaged(null);
    try {
      const res = await fetch("/api/backup/restore", { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } });
      const body = (await res.json().catch(() => ({}))) as Partial<StagedSummary> & { error?: string };
      if (!res.ok || !body.id) setUploadError(body.error ?? "The backup could not be read.");
      else setStaged(body as StagedSummary);
    } catch {
      setUploadError("The backup could not be uploaded. Check that the app is still running.");
    } finally {
      setUploading(false);
    }
  }

  if (!staged) {
    return (
      <div className="space-y-4">
        {uploadError ? <Banner tone="error">{uploadError}</Banner> : null}
        <label className="block text-sm">
          <span className="font-bold text-ink">Backup file</span>
          <span className="ml-2 text-muted">{BACKUP_EXTENSION} file made by Download backup</span>
          <input
            type="file"
            accept={`${BACKUP_EXTENSION},application/x-tar`}
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
            className={`${inputClass} mt-1.5 file:mr-3 file:rounded file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:font-semibold`}
          />
        </label>
        {uploading ? (
          <p className="flex items-center gap-2 text-sm text-muted" role="status">
            <FileUp className="size-4" aria-hidden />
            Checking the backup… Large backups with recordings take a moment.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <input type="hidden" name="id" value={staged.id} />
      <input type="hidden" name="mode" value={mode} />
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 rounded-lg border border-line bg-surface-2 p-4 text-sm">
        <dt className="font-bold text-ink">Made</dt>
        <dd>{when.format(new Date(staged.createdAt))}</dd>
        <dt className="font-bold text-ink">App version</dt>
        <dd>
          v{staged.appVersion}
          {staged.schema === "older" ? (
            <span className="text-muted">
              {" "}
              · older, {staged.pending} database {staged.pending === 1 ? "update" : "updates"} will be applied as it is restored
            </span>
          ) : null}
        </dd>
        <dt className="font-bold text-ink">Contents</dt>
        <dd>
          The whole database, {staged.files} {staged.files === 1 ? "file" : "files"}
          {staged.settings.length ? `, ${staged.settings.join(", ")}` : ""} · {formatBytes(staged.bytes)}
        </dd>
      </dl>
      {staged.schema === "newer" ? (
        <Banner tone="error">This backup was made by a newer version of CallbackIQ. Update the app on this computer, then restore.</Banner>
      ) : null}
      {mode === "passphrase" ? (
        <Field label="The backup's passphrase" hint="the one in use when the backup was made">
          <input name="passphrase" type="password" autoComplete="off" required className={inputClass} />
        </Field>
      ) : (
        <Field label="The backup's recovery key" hint="groups of four, dashes optional">
          <input name="recoveryKey" autoComplete="off" spellCheck={false} required className={`${inputClass} font-mono`} />
        </Field>
      )}
      <button title={mode === "passphrase" ? "Unlock the backup with your recovery key" : "Unlock the backup with your passphrase"}
        type="button"
        className="text-sm font-semibold text-accent-text underline"
        onClick={() => setMode(mode === "passphrase" ? "recovery" : "passphrase")}
      >
        {mode === "passphrase" ? "Use the recovery key instead" : "Use the passphrase instead"}
      </button>
      {replacing ? (
        <div className="space-y-3">
          <Banner tone="warn">
            Restoring replaces everything in this install with the backup: jobs, questions, answers, files and settings. Your
            current data is moved to a pre-restore folder inside the data folder, not deleted. After the restore, this install
            opens with the backup&apos;s passphrase and recovery key.
          </Banner>
          <Field label={`Type ${RESTORE_CONFIRM_WORD} to confirm`}>
            <input name="confirm" autoComplete="off" spellCheck={false} required pattern={RESTORE_CONFIRM_WORD} className={`${inputClass} max-w-48 font-mono`} />
          </Field>
        </div>
      ) : (
        <p className="text-sm text-muted">After the restore, this install opens with the backup&apos;s passphrase and recovery key.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton title={replacing ? "Replace everything in this install with the backup" : "Restore the backup and unlock it"} icon={replacing ? <ArchiveRestore /> : <LockOpen />} pending="Restoring…" disabled={staged.schema === "newer"}>
          {replacing ? "Replace this install's data" : "Restore and unlock"}
        </SubmitButton>
        <Button title="Pick a different backup file"
          type="button"
          variant="ghost"
          icon={<X />}
          onClick={() => {
            const fd = new FormData();
            fd.set("id", staged.id);
            void discardBackupAction(fd);
            setStaged(null);
          }}
        >
          Choose another file
        </Button>
      </div>
    </form>
  );
}
