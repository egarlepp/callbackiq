"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass, type ButtonVariant } from "./ui";

/** A submit button that disables itself and shows progress while its form's action runs. */
export function SubmitButton({
  children,
  pending: pendingLabel,
  variant = "primary",
  disabled = false,
  icon,
  name,
  value,
  title,
  formAction,
  lastRun,
}: {
  children: ReactNode;
  pending?: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  /** Shown on the left, e.g. <Sparkles />. */
  icon?: ReactNode;
  name?: string;
  value?: string;
  /** Hover text saying what the button does, e.g. what the action sends where. Required on every button. */
  title: string;
  /** Posts the form to this action instead of the form's own. */
  formAction?: (form: FormData) => void | Promise<void>;
  /** For a button that runs AI: when it last ran (lastRunTitle), added to the hover text. */
  lastRun?: string;
}) {
  const { pending } = useFormStatus();
  const hover = lastRun ? `${title.replace(/\.?\s*$/, ".")} ${lastRun}` : title;
  return (
    <button
      type="submit"
      name={name}
      value={value}
      title={hover}
      formAction={formAction}
      className={buttonClass(variant)}
      disabled={disabled || pending}
      aria-busy={pending}
    >
      {pending ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : icon}
      {pending ? (pendingLabel ?? "Working…") : children}
    </button>
  );
}
