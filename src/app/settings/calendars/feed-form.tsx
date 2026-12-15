"use client";

import { Eye, EyeOff, Link2 } from "lucide-react";
import { useActionState, useState } from "react";
import { Banner, Button, inputClass } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import type { CalendarFormState } from "./actions";

/** Name and feed link for a new calendar. The link is hidden like a password by default. */
export function AddFeedForm({ action, disabled }: { action: (prev: CalendarFormState, form: FormData) => Promise<CalendarFormState>; disabled: boolean }) {
  const [state, submit] = useActionState(action, {});
  const [show, setShow] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {state.ok ? <Banner tone="ok">{state.ok}</Banner> : null}
      <form action={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-[220px_minmax(0,1fr)]">
          <div>
            <label htmlFor="feed-name" className="text-sm font-bold text-ink">
              Name
            </label>
            <input id="feed-name" name="name" required maxLength={80} placeholder="Gmail, Outlook…" className={`${inputClass} mt-1.5`} autoComplete="off" />
          </div>
          <div className="min-w-0">
            <label htmlFor="feed-url" className="text-sm font-bold text-ink">
              Private calendar link (ICS)
            </label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <input
                id="feed-url"
                name="url"
                required
                maxLength={2048}
                type={show ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                placeholder="https://… .ics"
                className={`${inputClass} min-w-0 flex-1 font-mono`}
                aria-describedby="feed-url-hint"
              />
              <Button title={show ? "Hide the address" : "Show the address you typed"} type="button" variant="secondary" onClick={() => setShow((s) => !s)} icon={show ? <EyeOff /> : <Eye />} aria-pressed={show}>
                {show ? "Hide" : "Show"}
              </Button>
            </div>
            <p id="feed-url-hint" className="mt-1.5 text-[13px] text-muted">
              Stored encrypted in your vault. Connecting reads the calendar once to check the link; a link that does not work is not saved.
            </p>
          </div>
        </div>
        <div>
          <SubmitButton title="Read the calendar feed and save it, encrypted" icon={<Link2 />} pending="Reading the calendar…" disabled={disabled}>
            Connect calendar
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}
