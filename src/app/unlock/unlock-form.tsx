"use client";

import { LockOpen } from "lucide-react";
import { useActionState, useState } from "react";
import { unlockAction, type FormState } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Field, inputClass } from "@/components/ui";

export function UnlockForm() {
  const [state, action] = useActionState<FormState, FormData>(unlockAction, {});
  const [mode, setMode] = useState<"passphrase" | "recovery">("passphrase");
  return (
    <form action={action} className="max-w-md space-y-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <input type="hidden" name="mode" value={mode} />
      {mode === "passphrase" ? (
        <Field label="Passphrase">
          <input name="passphrase" type="password" autoComplete="current-password" required autoFocus className={inputClass} />
        </Field>
      ) : (
        <Field label="Recovery key" hint="groups of four, dashes optional">
          <input name="recoveryKey" autoComplete="off" spellCheck={false} required autoFocus className={`${inputClass} font-mono`} />
        </Field>
      )}
      <div className="flex items-center gap-4">
        <SubmitButton title="Unlock your vault" icon={<LockOpen />} pending="Unlocking…">Unlock</SubmitButton>
        <button title={mode === "passphrase" ? "Unlock with your recovery key" : "Unlock with your passphrase"}
          type="button"
          className="text-sm font-semibold text-accent-text underline"
          onClick={() => setMode(mode === "passphrase" ? "recovery" : "passphrase")}
        >
          {mode === "passphrase" ? "Use the recovery key instead" : "Use the passphrase instead"}
        </button>
      </div>
    </form>
  );
}
