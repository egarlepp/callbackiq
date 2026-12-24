"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { Banner, Button } from "./ui";

export interface ActionFormState {
  error?: string;
}

/**
 * A form that keeps what was typed when its action turns it down, and says
 * why above the button. React empties a form once its action has run, so the
 * action is called by hand instead of through the form's own submit.
 */
export function ActionForm({
  action,
  submit,
  extra,
  children,
  className = "space-y-4",
}: {
  action: (prev: ActionFormState, form: FormData) => Promise<ActionFormState>;
  submit: { label: string; title: string; icon: ReactNode; pending?: string };
  /** Beside the button, such as a Cancel link. */
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  return (
    <form
      action={dispatch}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        startTransition(() => dispatch(form));
      }}
      className={className}
    >
      {children}
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          title={submit.title}
          disabled={pending}
          aria-busy={pending}
          icon={pending ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : submit.icon}
        >
          {pending ? (submit.pending ?? "Saving…") : submit.label}
        </Button>
        {extra}
      </div>
    </form>
  );
}
