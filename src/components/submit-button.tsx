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
  form,
  lastRun,
  iconOnly = false,
  id,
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
  /**
   * Submits the form with this id instead of the one around it, for a button
   * that sits inside another form (a row action in a table that is itself a
   * form). Its pending state then doesn't show, since that follows the form around it.
   */
  form?: string;
  /** For a button that runs AI: when it last ran (lastRunTitle), added to the hover text. */
  lastRun?: string;
  /** A small square button showing only the icon; the hover text names it. */
  iconOnly?: boolean;
  /** For a keyboard shortcut that clicks this button. */
  id?: string;
}) {
  const status = useFormStatus();
  const pending = form ? false : status.pending;
  const hover = lastRun ? `${title.replace(/\.?\s*$/, ".")} ${lastRun}` : title;
  return (
    <button
      type="submit"
      id={id}
      name={name}
      value={value}
      title={hover}
      formAction={formAction}
      form={form}
      aria-label={iconOnly && typeof children === "string" ? children : undefined}
      className={
        iconOnly
          ? "grid size-9 place-items-center rounded-md border border-line-2 bg-surface text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4"
          : buttonClass(variant)
      }
      disabled={disabled || pending}
      aria-busy={pending}
    >
      {pending ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : icon}
      {iconOnly ? null : pending ? (pendingLabel ?? "Working…") : children}
    </button>
  );
}
