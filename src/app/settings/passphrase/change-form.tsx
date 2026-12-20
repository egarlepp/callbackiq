"use client";

import { KeyRound } from "lucide-react";
import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Field, inputClass } from "@/components/ui";
import { changePassphraseAction, type PassphraseFormState } from "./actions";
import { CurrentCredential } from "./current-credential";

export function ChangePassphraseForm({ minLength }: { minLength: number }) {
  const [state, action] = useActionState<PassphraseFormState, FormData>(changePassphraseAction, {});
  return (
    <form action={action} className="max-w-md space-y-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {state.changed ? (
        <Banner tone="ok">
          Passphrase changed. Use the new one the next time you unlock. Your recovery key is the same as before. Backups made
          before now still open with the old passphrase, so download a fresh backup if you keep one.
        </Banner>
      ) : null}
      <CurrentCredential />
      <Field label="New passphrase" hint={`at least ${minLength} characters`}>
        <input name="newPassphrase" type="password" autoComplete="new-password" required minLength={minLength} className={inputClass} />
      </Field>
      <Field label="Confirm new passphrase">
        <input name="confirm" type="password" autoComplete="new-password" required minLength={minLength} className={inputClass} />
      </Field>
      <SubmitButton
        title="Check the current passphrase or recovery key, then unlock with the new passphrase from now on"
        icon={<KeyRound />}
        pending="Changing the passphrase…"
      >
        Change passphrase
      </SubmitButton>
    </form>
  );
}
