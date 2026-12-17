"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "@/lib/app/fresh-redirect";
import { appConfig, appRuntime, friendlyError } from "@/lib/app/server";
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
