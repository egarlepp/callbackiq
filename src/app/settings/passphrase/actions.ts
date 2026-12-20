"use server";

import { appRuntime, friendlyError } from "@/lib/app/server";
import type { VaultCredential } from "@/lib/app/runtime";
import { MIN_PASSPHRASE_LENGTH } from "@/lib/vault";

export interface PassphraseFormState {
  error?: string;
  /** Set after a successful change, so the form can show what happened. */
  changed?: boolean;
}

export interface RecoveryFormState {
  error?: string;
  /** The new recovery key, shown once. */
  recoveryKey?: string;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

function currentCredential(form: FormData): VaultCredential {
  return str(form, "mode") === "recovery"
    ? { kind: "recovery", recoveryKey: str(form, "currentRecoveryKey") }
    : { kind: "passphrase", passphrase: str(form, "currentPassphrase") };
}

/** Sets a new passphrase after checking the current passphrase or the recovery key. */
export async function changePassphraseAction(_prev: PassphraseFormState, form: FormData): Promise<PassphraseFormState> {
  const next = str(form, "newPassphrase");
  if (next.normalize("NFKC").length < MIN_PASSPHRASE_LENGTH) {
    return { error: `Use a new passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.` };
  }
  if (next !== str(form, "confirm")) return { error: "The two new passphrases don't match." };
  const current = currentCredential(form);
  if (current.kind === "passphrase" && current.passphrase === next) {
    return { error: "The new passphrase is the same as the current one." };
  }
  try {
    await appRuntime().changePassphrase(current, next);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  return { changed: true };
}

/** Replaces the recovery key after checking the current passphrase or the old recovery key. */
export async function newRecoveryKeyAction(_prev: RecoveryFormState, form: FormData): Promise<RecoveryFormState> {
  if (str(form, "understood") !== "yes") {
    return { error: "Tick the box to confirm that the old recovery key will stop working." };
  }
  try {
    return { recoveryKey: await appRuntime().newRecoveryKey(currentCredential(form)) };
  } catch (err) {
    return { error: friendlyError(err) };
  }
}
