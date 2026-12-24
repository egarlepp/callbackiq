"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { redirect } from "@/lib/app/fresh-redirect";
import { appConfig, appRuntime, friendlyError, requireUnlocked } from "@/lib/app/server";
import { BackupFolderError, prepareFolder, saveAutoBackup, snoozeReminder, turnOffAutoBackup } from "@/lib/backup/auto";
import { AUTO_EVERY_DAYS, AUTO_KEEP } from "@/lib/backup/constants";
import { BackupError, discardStagedBackup, RESTORE_CONFIRM_WORD as REPLACE_WORD, type RestoreCredential } from "@/lib/backup/backup";
import { lookToCookies } from "@/lib/app/look-cookies";
import { refreshFeeds } from "@/lib/services/calendar-sync";
import { getLook } from "@/lib/services/settings";

export interface RestoreFormState {
  error?: string;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/**
 * Step 2 of a restore: checks the credential against the staged backup and,
 * if the install already has data, the typed confirmation; then swaps the
 * data in and unlocks. The previous data is kept in a pre-restore folder.
 */
export async function restoreBackupAction(_prev: RestoreFormState, form: FormData): Promise<RestoreFormState> {
  const runtime = appRuntime();
  const status = await runtime.status();
  const replacing = status === "unlocked";
  if (replacing && str(form, "confirm").trim() !== REPLACE_WORD) {
    return { error: `Type ${REPLACE_WORD} to confirm that this install's data will be replaced.` };
  }
  const credential: RestoreCredential =
    str(form, "mode") === "recovery"
      ? { kind: "recovery", recoveryKey: str(form, "recoveryKey") }
      : { kind: "passphrase", passphrase: str(form, "passphrase") };
  let setAside: string | null;
  try {
    ({ setAside } = await runtime.restore(str(form, "id"), credential, { replaceExisting: replacing }));
  } catch (err) {
    return { error: err instanceof BackupError ? err.message : friendlyError(err) };
  }
  void refreshFeeds(runtime.require()).catch(() => undefined);
  // The backup's theme and colors, so this browser looks the way it did where the backup was made.
  const jar = await cookies();
  for (const c of lookToCookies(getLook(runtime.require().database.db))) jar.set(c);
  revalidatePath("/", "layout");
  redirect(`/settings/backup?restored=1${setAside ? `&aside=${encodeURIComponent(setAside)}` : ""}`);
}

/** Drops an uploaded backup that the user decided not to restore. */
export async function discardBackupAction(form: FormData): Promise<void> {
  try {
    await discardStagedBackup(appConfig().dataDir, str(form, "id"));
  } catch {
    // An unknown or expired id has nothing to discard.
  }
}

// ── Automatic backups ───────────────────────────────────────────────────────

export interface AutoBackupFormState {
  error?: string;
  /** What was typed, so an error doesn't clear it. */
  folder?: string;
}

const autoFormSchema = z.object({
  everyDays: z.coerce.number().pipe(z.union(AUTO_EVERY_DAYS.map((n) => z.literal(n)))),
  keep: z.coerce.number().pipe(z.union(AUTO_KEEP.map((n) => z.literal(n)))),
});

/** Saves the folder and schedule, then makes the first copy right away, so a folder that doesn't work shows now. */
export async function saveAutoBackupAction(_prev: AutoBackupFormState, form: FormData): Promise<AutoBackupFormState> {
  const ctx = await requireUnlocked();
  const { backups } = appRuntime();
  const typed = str(form, "folder");
  const parsed = autoFormSchema.safeParse({ everyDays: str(form, "everyDays"), keep: str(form, "keep") });
  if (!parsed.success) return { error: "Pick how often to back up and how many copies to keep.", folder: typed };
  try {
    const picked = await prepareFolder(typed, appConfig().dataDir, process.cwd());
    // A copy being made now belongs to the old folder: let it finish first.
    await backups.settled();
    saveAutoBackup(ctx.database.db, { ...parsed.data, ...picked });
  } catch (err) {
    return { error: err instanceof BackupFolderError ? err.message : friendlyError(err), folder: typed };
  }
  const failed = await backups.runNow();
  redirect(`/settings/backup?${failed ? "autoFailed" : "autoOn"}=1`);
}

export async function backUpNowAction(): Promise<void> {
  await requireUnlocked();
  const failed = await appRuntime().backups.runNow();
  redirect(`/settings/backup?${failed ? "autoFailed" : "copied"}=1`);
}

export async function turnOffAutoBackupAction(): Promise<void> {
  const ctx = await requireUnlocked();
  await appRuntime().backups.settled();
  turnOffAutoBackup(ctx.database.db);
  redirect("/settings/backup?autoOff=1");
}

/** Home's "Remind me in a week". */
export async function snoozeBackupReminderAction(): Promise<void> {
  const ctx = await requireUnlocked();
  snoozeReminder(ctx.database.db, new Date());
  redirect("/");
}
