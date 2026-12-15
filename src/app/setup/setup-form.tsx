"use client";

import { ArrowRight, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { setupAction, type FormState } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Field, inputClass } from "@/components/ui";

export function SetupForm({ alreadySetUp }: { alreadySetUp: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(setupAction, {});
  const [saved, setSaved] = useState(false);

  if (state.recoveryKey) {
    return (
      <div className="space-y-6">
        <Banner tone="info">
          This is your recovery key. It is shown once and never stored in plain text. If you forget your passphrase,
          it is the only way back into your data.
        </Banner>
        <p className="rounded-lg bg-navy p-4 text-center font-mono text-lg tracking-wider text-teal">
          {state.recoveryKey}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          I saved it in my password manager or printed it.
        </label>
        {saved ? (
          <ButtonLink title="Open the app" href="/" icon={<ArrowRight />}>
            Continue
          </ButtonLink>
        ) : null}
      </div>
    );
  }

  if (alreadySetUp) {
    return (
      <p className="text-sm">
        The vault is already set up. <Link href="/" className="font-bold text-accent-text underline">Go home</Link>.
      </p>
    );
  }

  return (
    <form action={action} className="max-w-md space-y-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <Field label="Passphrase" hint="at least 12 characters">
        <input name="passphrase" type="password" autoComplete="new-password" required minLength={12} className={inputClass} />
      </Field>
      <Field label="Confirm passphrase">
        <input name="confirm" type="password" autoComplete="new-password" required minLength={12} className={inputClass} />
      </Field>
      <SubmitButton title="Create your encrypted vault with this passphrase" icon={<ShieldCheck />} pending="Creating the vault…">Create vault</SubmitButton>
    </form>
  );
}
