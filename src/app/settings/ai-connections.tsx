"use client";

import { Check, ChevronDown, Eye, EyeOff, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { useActionState, useId, useMemo, useState } from "react";
import { Banner, Button, Chip, inputClass, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import type { AiPreset } from "@/lib/ai/providers";
import type { PublicAiConnection } from "@/lib/settings/claude-settings";
import type { AiFormState } from "./ai-actions";

type FormAction = (prev: AiFormState, form: FormData) => Promise<AiFormState>;

function StateBanner({ state }: { state: AiFormState }) {
  if (state.error) return <Banner tone="error">{state.error}</Banner>;
  if (state.ok) return <Banner tone="ok">{state.ok}</Banner>;
  return null;
}

/**
 * The add-a-connection form, folded away once there are connections. It keeps
 * its own open state, so it stays open to show the result after adding one.
 */
export function AddConnectionForm({ presets, action, startOpen }: { presets: readonly AiPreset[]; action: FormAction; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <details className="rounded-xl border border-line p-4" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-bold text-ink">Add a connection</summary>
      <div className="mt-4">
        <AddConnectionFields presets={presets} action={action} />
      </div>
    </details>
  );
}

/** Picking a service fills in its name and address. */
function AddConnectionFields({ presets, action }: { presets: readonly AiPreset[]; action: FormAction }) {
  const [state, submit] = useActionState(action, {});
  const [presetId, setPresetId] = useState(presets[0]?.id ?? "custom");
  const preset = presets.find((p) => p.id === presetId);
  const [name, setName] = useState(preset?.label.replace(/ \(this computer\)$/, "") ?? "");
  const [baseUrl, setBaseUrl] = useState(preset?.baseUrl ?? "");
  const [local, setLocal] = useState(preset?.local ?? false);
  const [show, setShow] = useState(false);

  function pick(id: string) {
    const p = presets.find((x) => x.id === id);
    setPresetId(id);
    if (!p) return;
    setName(p.id === "custom" ? "" : p.label.replace(/ \(this computer\)$/, ""));
    setBaseUrl(p.baseUrl);
    setLocal(p.local);
  }

  return (
    <form action={submit} className="flex flex-col gap-4">
      <StateBanner state={state} />
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label htmlFor="conn-preset" className="text-sm font-bold text-ink">
            Service
          </label>
          <select id="conn-preset" name="preset" value={presetId} onChange={(e) => pick(e.target.value)} className={`${selectClass} mt-1.5 w-full`}>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {preset ? <p className="mt-1.5 text-[13px] text-muted">{preset.help}</p> : null}
        </div>
        <div>
          <label htmlFor="conn-name" className="text-sm font-bold text-ink">
            Name
          </label>
          <input id="conn-name" name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={`${inputClass} mt-1.5`} placeholder="e.g. Ollama" />
        </div>
        <div>
          <label htmlFor="conn-url" className="text-sm font-bold text-ink">
            Address
          </label>
          <input
            id="conn-url"
            name="baseUrl"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            spellCheck={false}
            className={`${inputClass} mt-1.5 font-mono`}
            placeholder="http://127.0.0.1:11434/v1"
          />
          <p className="mt-1.5 text-[13px] text-muted">The part before /chat/completions.</p>
        </div>
        <div>
          <label htmlFor="conn-key" className="text-sm font-bold text-ink">
            API key {preset && !preset.needsKey ? <span className="font-normal text-muted">(optional)</span> : null}
          </label>
          <div className="mt-1.5 flex gap-2">
            <input id="conn-key" name="apiKey" type={show ? "text" : "password"} autoComplete="off" spellCheck={false} className={`${inputClass} min-w-0 flex-1 font-mono`} />
            <Button title={show ? "Hide the key" : "Show the key you typed"} type="button" variant="secondary" onClick={() => setShow((s) => !s)} icon={show ? <EyeOff /> : <Eye />} aria-pressed={show}>
              {show ? "Hide" : "Show"}
            </Button>
          </div>
          <p className="mt-1.5 text-[13px] text-muted">Stored encrypted in your vault, and only ever sent to the address above.</p>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="local" checked={local} onChange={(e) => setLocal(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
        Runs on this computer (its runs cost $0 on the Usage tab)
      </label>
      <div>
        <SubmitButton title="Check that the service answers with this address and key, then save the connection" icon={<Plus />} pending="Checking the connection…">
          Add connection
        </SubmitButton>
      </div>
    </form>
  );
}

/**
 * One connection, folded by default to its name and the models it offers;
 * opening it shows the address, the buttons and the model picker.
 */
export function ConnectionCard({
  connection,
  saveModelsAction,
  refreshAction,
  removeAction,
}: {
  connection: PublicAiConnection;
  saveModelsAction: FormAction;
  refreshAction: FormAction;
  removeAction: (form: FormData) => Promise<void>;
}) {
  const [saveState, save] = useActionState(saveModelsAction, {});
  const [refreshState, refresh] = useActionState(refreshAction, {});
  const [filter, setFilter] = useState("");
  const state = refreshState.ok || refreshState.error ? refreshState : saveState;
  const choices = useMemo(() => [...new Set([...connection.models, ...connection.available])], [connection.models, connection.available]);
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? choices.filter((m) => m.toLowerCase().includes(f) || connection.models.includes(m)) : choices;
  }, [choices, filter, connection.models]);
  const typedOnly = connection.models.filter((m) => !connection.available.includes(m));

  const [open, setOpen] = useState(false);
  const bodyId = useId();

  return (
    <div className="rounded-xl border border-line bg-surface-2">
      <button
        type="button"
        title={open ? `Hide ${connection.name}'s details` : `Show ${connection.name}'s address, buttons and model picker`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full items-start gap-3 rounded-xl p-4 text-left hover:bg-surface"
      >
        <ChevronDown className={`mt-0.5 size-5 shrink-0 text-muted transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-base font-bold text-ink">{connection.name}</span>
            {connection.local ? <Chip tone="process">This computer</Chip> : <Chip>Online service</Chip>}
            <Chip>{connection.models.length} offered</Chip>
          </span>
          <span className="mt-1 block truncate font-mono text-[13px] text-text">
            {connection.models.length ? connection.models.join(" · ") : "No models offered yet: open to pick some"}
          </span>
        </span>
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-line px-4 pt-3 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="font-mono text-[13px] text-muted">
            {connection.baseUrl}
            {connection.maskedKey ? ` · key ${connection.maskedKey}` : " · no key"}
          </div>
          <div className="flex flex-wrap gap-2">
            <form action={refresh}>
              <input type="hidden" name="id" value={connection.id} />
              <SubmitButton title={`Ask ${connection.name} for its model list again`} variant="secondary" icon={<RefreshCw />} pending="Checking…">
                Refresh models
              </SubmitButton>
            </form>
            <form action={removeAction}>
              <input type="hidden" name="id" value={connection.id} />
              <SubmitButton title={`Remove ${connection.name} and its key; tasks that used it go back to the default model`} variant="danger" icon={<Trash2 />} pending="Removing…">
                Remove
              </SubmitButton>
            </form>
          </div>
        </div>
        <div className="mt-3">
          <StateBanner state={state} />
        </div>
        <form action={save} className="mt-3 flex flex-col gap-3">
          <input type="hidden" name="id" value={connection.id} />
          {choices.length > 8 ? (
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`Filter ${choices.length} models`}
                aria-label="Filter models"
                className={`${inputClass} pl-9`}
              />
            </div>
          ) : null}
          {choices.length ? (
            <fieldset>
              <legend className="text-sm font-bold text-ink">Models to offer in the task pickers</legend>
              <div className="mt-2 grid max-h-64 gap-x-4 gap-y-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {choices.map((m) => (
                  <label key={m} className={`flex items-center gap-2 text-sm ${shown.includes(m) ? "" : "hidden"}`}>
                    <input type="checkbox" name="model" value={m} defaultChecked={connection.models.includes(m)} className="size-4 accent-[var(--color-accent)]" />
                    <span className="font-mono text-[13px] break-all">{m}</span>
                    {typedOnly.includes(m) ? <span className="text-[12px] text-muted">(typed)</span> : null}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className="text-sm text-muted">The service listed no models. Type the model names it serves below.</p>
          )}
          <div className="max-w-md">
            <label htmlFor={`typed-${connection.id}`} className="text-sm font-bold text-ink">
              Add a model by name <span className="font-normal text-muted">(optional)</span>
            </label>
            <input id={`typed-${connection.id}`} name="typed" spellCheck={false} placeholder="e.g. qwen3:14b" className={`${inputClass} mt-1.5 font-mono`} />
          </div>
          <div>
            <SubmitButton title="Save which models the Model for each task pickers offer" icon={<Check />} pending="Saving…">
              Save models
            </SubmitButton>
          </div>
        </form>
      </div>
    </div>
  );
}
