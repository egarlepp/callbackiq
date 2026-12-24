import { CircleSlash, Copy, HardDrive } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { Banner } from "@/components/ui";
import { AUTO_ERRORS, type AutoBackupConfig, type BackupState } from "@/lib/backup/auto";
import { formatBytes } from "@/lib/format-bytes";
import { backUpNowAction, turnOffAutoBackupAction } from "./actions";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** What automatic backups last did, with Back up now and Turn off. */
export function AutoBackupStatus({ config, state }: { config: AutoBackupConfig; state: BackupState }) {
  const { lastAutoAt, lastAutoBytes, files } = state;
  return (
    <div className="space-y-4">
      {state.error ? (
        <div className="[&>*]:!mb-0">
          <Banner tone="error">
            <strong>The last automatic backup failed{state.errorAt ? ` (${when(state.errorAt)})` : ""}.</strong> {AUTO_ERRORS[state.error]}
          </Banner>
        </div>
      ) : null}
      {!config.separateDrive ? (
        <div className="[&>*]:!mb-0">
          <Banner tone="warn">
            This folder is on the same drive as your data. That is fine if a cloud service syncs it. If not, a failed drive would take
            your data and its backups together.
          </Banner>
        </div>
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-bold text-ink">Newest copy</dt>
        <dd>{lastAutoAt ? `${when(lastAutoAt)}${lastAutoBytes === null ? "" : `, ${formatBytes(lastAutoBytes)}`}` : "None yet"}</dd>
        <dt className="font-bold text-ink">Copies kept</dt>
        <dd>
          {files.length} of {config.keep}
        </dd>
        <dt className="font-bold text-ink">Folder</dt>
        <dd className="flex items-start gap-1.5">
          <HardDrive className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
          <code className="font-mono text-[13px] break-all">{config.folder}</code>
        </dd>
      </dl>
      <div className="flex flex-wrap gap-3">
        <form action={backUpNowAction}>
          <SubmitButton title="Make a copy in the backup folder now" variant="secondary" icon={<Copy aria-hidden />} pending="Backing up…">
            Back up now
          </SubmitButton>
        </form>
        <form action={turnOffAutoBackupAction}>
          <SubmitButton title="Stop making copies. The ones already made stay in the folder." variant="ghost" icon={<CircleSlash aria-hidden />} pending="Turning off…">
            Turn off
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
