"use client";

import { useState } from "react";
import { Field, inputClass } from "@/components/ui";

/**
 * The current passphrase, or the recovery key instead, asked for again before
 * any change to how the vault opens. Posts `mode` plus the field in use.
 */
export function CurrentCredential() {
  const [mode, setMode] = useState<"passphrase" | "recovery">("passphrase");
  return (
    <div className="space-y-2">
      <input type="hidden" name="mode" value={mode} />
      {mode === "passphrase" ? (
        <Field label="Current passphrase">
          <input name="currentPassphrase" type="password" autoComplete="current-password" required className={inputClass} />
        </Field>
      ) : (
        <Field label="Recovery key" hint="groups of four, dashes optional">
          <input name="currentRecoveryKey" autoComplete="off" spellCheck={false} required className={`${inputClass} font-mono`} />
        </Field>
      )}
      <button
        title={mode === "passphrase" ? "Prove it is you with the recovery key instead" : "Prove it is you with the current passphrase"}
        type="button"
        className="text-sm font-semibold text-accent-text underline"
        onClick={() => setMode(mode === "passphrase" ? "recovery" : "passphrase")}
      >
        {mode === "passphrase" ? "Forgot it? Use the recovery key instead" : "Use the current passphrase instead"}
      </button>
    </div>
  );
}
