"use client";

import { Check, RefreshCcw } from "lucide-react";
import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button } from "@/components/ui";
import { newRecoveryKeyAction, type RecoveryFormState } from "./actions";
import { CurrentCredential } from "./current-credential";

export function NewRecoveryKeyForm() {
  const [state, action] = useActionState<RecoveryFormState, FormData>(newRecoveryKeyAction, {});
  const [saved, setSaved] = useState(false);
  const [done, setDone] = useState(false);

  if (state.recoveryKey && !done) {
    return (
      <div className="max-w-xl space-y-5">
        <Banner tone="info">
          This is your new recovery key. It is shown once and never stored in plain text. The old one no longer opens this
          install, but backups made before now still open with the old one.
        </Banner>
        <p className="rounded-lg bg-navy p-4 text-center font-mono text-lg tracking-wider text-teal">{state.recoveryKey}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          I saved it in my password manager or printed it.
        </label>
        {saved ? (
          <Button title="Hide the new recovery key" type="button" icon={<Check aria-hidden />} onClick={() => setDone(true)}>
            Done
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <form action={action} className="max-w-md space-y-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {done ? <Banner tone="ok">New recovery key saved. The old one no longer opens this install.</Banner> : null}
      <CurrentCredential />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="understood" value="yes" required className="mt-0.5 size-4 accent-[var(--accent)]" />
        I understand the old recovery key stops working here, and I will save the new one when it is shown.
      </label>
      <SubmitButton
        title="Replace the recovery key; the new one is shown once"
        icon={<RefreshCcw />}
        variant="secondary"
        pending="Making a new recovery key…"
      >
        Make a new recovery key
      </SubmitButton>
    </form>
  );
}
