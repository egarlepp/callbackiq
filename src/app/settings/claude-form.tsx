"use client";

import { Check, Eye, EyeOff, PlugZap } from "lucide-react";
import { useActionState, useState } from "react";
import { Banner, Button, inputClass, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import type { SettingsState } from "./actions";

export interface ModelOption {
  id: string;
  label: string;
  hint: string;
}

export function ClaudeSettingsForm({
  models,
  currentModel,
  hasSavedKey,
  saveAction,
  testAction,
}: {
  models: readonly ModelOption[];
  currentModel: string;
  hasSavedKey: boolean;
  saveAction: (prev: SettingsState, form: FormData) => Promise<SettingsState>;
  testAction: (prev: SettingsState) => Promise<SettingsState>;
}) {
  const [saveState, save] = useActionState(saveAction, {});
  const [testState, test] = useActionState(testAction, {});
  const [show, setShow] = useState(false);
  const state = testState.ok || testState.error ? testState : saveState;

  return (
    <div className="flex flex-col gap-5">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {state.ok ? <Banner tone="ok">{state.ok}</Banner> : null}
      <form action={save} className="flex flex-col gap-5">
        <div>
          <label htmlFor="apiKey" className="text-sm font-bold text-ink">
            API key
          </label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input
              id="apiKey"
              name="apiKey"
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder={hasSavedKey ? "Saved. Paste a new key to replace it." : "sk-ant-…"}
              className={`${inputClass} min-w-0 flex-1 font-mono`}
              aria-describedby="apiKey-hint"
            />
            <Button title={show ? "Hide the key" : "Show the key you typed"} type="button" variant="secondary" onClick={() => setShow((s) => !s)} icon={show ? <EyeOff /> : <Eye />} aria-pressed={show}>
              {show ? "Hide" : "Show"}
            </Button>
          </div>
          <p id="apiKey-hint" className="mt-1.5 text-[13px] text-muted">
            Stored encrypted in your vault. It is only ever sent to api.anthropic.com.
          </p>
        </div>
        <div className="max-w-md">
          <label htmlFor="model" className="text-sm font-bold text-ink">
            Model
          </label>
          <select id="model" name="model" defaultValue={currentModel} className={`${selectClass} mt-1.5 w-full`}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} · {m.hint}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <SubmitButton title="Save the key, encrypted, and check that it works" icon={<Check />} pending="Checking the key…">
            Save and test connection
          </SubmitButton>
        </div>
      </form>
      <form action={test}>
        <SubmitButton title="Check that the saved key reaches Claude" variant="secondary" icon={<PlugZap />} pending="Testing…" disabled={false}>
          Test connection
        </SubmitButton>
      </form>
    </div>
  );
}
