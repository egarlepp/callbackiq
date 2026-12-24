import { Clock, DatabaseBackup } from "lucide-react";
import { snoozeBackupReminderAction } from "@/app/settings/backup/actions";
import { PAGE_GUTTER } from "@/components/page-gutter";
import { SubmitButton } from "@/components/submit-button";
import { ButtonLink } from "@/components/ui";
import type { UnlockedContext } from "@/lib/app/runtime";
import { appConfig } from "@/lib/app/server";
import { AUTO_ERRORS, backupReminder, getAutoBackup, getBackupState, hasDataToBackUp, type BackupReminder } from "@/lib/backup/auto";
import { readKeyfile } from "@/lib/vault/keyfile";

const daysAgo = (n: number) => (n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`);

function wording(r: BackupReminder): { title: string; text: string; action: string } {
  switch (r.kind) {
    case "never":
      return {
        title: "Your data has no backup yet.",
        text: "Everything is on this computer only. Pick a folder once and CallbackIQ keeps copies there.",
        action: "Set up backups",
      };
    case "old":
      return {
        title: `Your last backup was ${daysAgo(r.days)}.`,
        text: "Download a new one, or pick a folder and let CallbackIQ do it for you.",
        action: "Back up",
      };
    case "failing":
      return {
        title: r.days === null ? "Automatic backups aren't working." : `Automatic backups stopped working. Your newest backup is from ${daysAgo(r.days)}.`,
        text: AUTO_ERRORS[r.error],
        action: "Fix backups",
      };
  }
}

/** A line at the top of Home when backups are missing, old or failing. Shown only there, so it never interrupts practice. */
export async function BackupReminderBanner({ ctx, now }: { ctx: UnlockedContext; now: Date }) {
  const { db } = ctx.database;
  const { createdAt } = await readKeyfile(appConfig().dataDir);
  const reminder = backupReminder({
    config: getAutoBackup(db),
    state: getBackupState(db),
    now,
    createdAt: new Date(createdAt),
    hasData: hasDataToBackUp(db),
  });
  if (!reminder) return null;
  const { title, text, action } = wording(reminder);
  return (
    <div role="status" className="border-b border-line bg-product-soft text-ink">
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 ${PAGE_GUTTER}`}>
        <DatabaseBackup className="size-5 shrink-0 text-product" aria-hidden />
        <p className="min-w-0 flex-1 basis-80 text-sm">
          <span className="font-bold">{title}</span> {text}
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ButtonLink href="/settings/backup" title="Open Settings, Backup and export" icon={<DatabaseBackup aria-hidden />}>
            {action}
          </ButtonLink>
          <form action={snoozeBackupReminderAction}>
            <SubmitButton title="Hide this reminder for a week" variant="ghost" icon={<Clock aria-hidden />} pending="Hiding…">
              Remind me in a week
            </SubmitButton>
          </form>
        </div>
      </div>
    </div>
  );
}
