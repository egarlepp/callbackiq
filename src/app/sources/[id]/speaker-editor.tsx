"use client";

import { Check, Pencil, Save, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { buttonClass, inputClass } from "@/components/ui";
import {
  nameEverywhere,
  nameOnePart,
  partCounts,
  type SpeakerState,
} from "@/lib/ingest/speaker-edits";
import { saveSpeakersAction } from "./speaker-actions";

/**
 * The transcript with a name at each turn. Click a name to change it: for
 * that part only, or for every part that speaker said. Names come from the
 * interview's panel and the company's people, or can be typed.
 */
export function SpeakerEditor({
  docId,
  speakers,
  parts,
  names,
}: {
  docId: string;
  speakers: readonly { id: string; name: string }[];
  parts: readonly { speaker: string; text: string }[];
  /** Names offered in the box: you, the panel, then the company's people. */
  names: readonly string[];
}) {
  const router = useRouter();
  const listId = useId();
  const [state, setState] = useState<SpeakerState>(() => ({
    speakers: [...speakers],
    assign: parts.map((p) => p.speaker),
  }));
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const nameOf = (id: string) =>
    state.speakers.find((s) => s.id === id)?.name ?? "Unknown speaker";
  const counts = partCounts(state);
  const apply = (next: SpeakerState) => {
    setState(next);
    setDirty(true);
    setEditing(null);
    setError(null);
  };
  const open = (index: number) => {
    setEditing(index);
    setDraft(nameOf(state.assign[index] ?? ""));
  };
  const save = () =>
    startSaving(async () => {
      const result = await saveSpeakersAction(docId, state);
      if (result.error) {
        setError(result.error);
        return;
      }
      setDirty(false);
      router.refresh();
    });

  return (
    <div>
      <datalist id={listId}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <ul className="mb-4 flex flex-wrap gap-2 text-sm" aria-label="Speakers">
        {state.speakers.map((s) => (
          <li
            key={s.id}
            className="rounded-full border border-line bg-surface-2 px-3 py-1"
          >
            <span className="font-semibold text-ink">{s.name}</span>{" "}
            <span className="text-muted">
              {counts.get(s.id) ?? 0}{" "}
              {(counts.get(s.id) ?? 0) === 1 ? "part" : "parts"}
            </span>
          </li>
        ))}
      </ul>
      <ol className="max-h-[36rem] space-y-3 overflow-auto rounded-xl border border-line bg-surface p-4 text-sm">
        {parts.map((part, i) => {
          const id = state.assign[i] ?? part.speaker;
          const continues = i > 0 && state.assign[i - 1] === id;
          const name = nameOf(id);
          return (
            <li key={i}>
              {editing === i ? (
                <div className="mb-2 rounded-lg border border-accent bg-surface-2 p-3">
                  <label
                    className="text-xs font-semibold text-muted"
                    htmlFor={`${listId}-${i}`}
                  >
                    Who is speaking?
                  </label>
                  <input
                    id={`${listId}-${i}`}
                    list={listId}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={120}
                    autoFocus
                    className={`${inputClass} mt-1`}
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      title={`Use this name for every part ${name} said`}
                      disabled={!draft.trim()}
                      onClick={() => apply(nameEverywhere(state, id, draft))}
                      className={buttonClass("primary")}
                    >
                      <Users aria-hidden />
                      All {counts.get(id) ?? 0} parts by {name}
                    </button>
                    <button
                      type="button"
                      title="Use this name for this part only"
                      disabled={!draft.trim()}
                      onClick={() => apply(nameOnePart(state, i, draft))}
                      className={buttonClass("secondary")}
                    >
                      <Check aria-hidden />
                      This part only
                    </button>
                    <button
                      type="button"
                      title="Close without changing the name"
                      onClick={() => setEditing(null)}
                      className={buttonClass("ghost")}
                    >
                      <X aria-hidden />
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  title={`Change who said this part (now ${name})`}
                  onClick={() => open(i)}
                  className={
                    continues
                      ? "mb-0.5 inline-flex items-center gap-1 text-xs text-muted hover:text-accent-text"
                      : "mb-1 inline-flex items-center gap-1.5 font-bold text-ink hover:text-accent-text"
                  }
                >
                  {continues ? `↳ ${name}` : name}
                  <Pencil className="size-3" aria-hidden />
                </button>
              )}
              <p className="whitespace-pre-wrap text-ink">{part.text}</p>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          title="Save the speaker names to this transcript"
          disabled={!dirty || saving}
          onClick={save}
          className={buttonClass("primary")}
        >
          {saving ? (
            <span
              aria-hidden
              className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
          ) : (
            <Save aria-hidden />
          )}
          {saving ? "Saving…" : "Save speakers"}
        </button>
        {dirty ? (
          <span className="text-sm text-muted">Unsaved changes.</span>
        ) : null}
        {error ? (
          <span role="alert" className="text-sm font-semibold text-danger">
            {error}
          </span>
        ) : null}
      </div>
    </div>
  );
}
