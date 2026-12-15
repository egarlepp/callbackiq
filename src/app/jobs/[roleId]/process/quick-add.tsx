"use client";

import { Check, ListPlus, Plus, Search, Star, X } from "lucide-react";
import { useActionState, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { RoundKindIcon } from "@/components/round-kind-icon";
import { SubmitButton } from "@/components/submit-button";
import { inputClass, selectClass } from "@/components/ui";
import { ROUND_GROUP_LABELS, ROUND_GROUPS, ROUND_KINDS, type RoundGroup, type RoundKind } from "@/lib/jobs/round-catalog";
import { quickAddStepsAction, type QuickAddState } from "../../process-actions";

/** One-click rounds most processes have, shown as chips under the box. */
const COMMON = ["recruiter-screen", "hiring-manager", "panel", "presentation", "case-study", "executive", "final"] as const;
const COMMON_KINDS: RoundKind[] = COMMON.flatMap((key) => ROUND_KINDS.filter((k) => k.key === key));

type Tab = RoundGroup | "se";

function matches(q: string): RoundKind[] {
  const n = q.trim().toLowerCase();
  if (!n) return [];
  const starts = ROUND_KINDS.filter((k) => k.label.toLowerCase().startsWith(n) || (k.aliases ?? []).some((a) => a.startsWith(n)));
  const rest = ROUND_KINDS.filter((k) => !starts.includes(k) && `${k.label} ${k.description} ${(k.aliases ?? []).join(" ")}`.toLowerCase().includes(n));
  return [...starts, ...rest].slice(0, 6);
}

/** A catalog kind as a button that adds it straight away. */
function KindButton({ k, compact = false }: { k: RoundKind; compact?: boolean }) {
  return (
    <button
      type="submit"
      name="pick"
      value={k.key}
      title={`Add ${k.label}: ${k.description}`}
      className={
        compact
          ? "inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-2 bg-surface px-3 text-xs font-semibold text-ink hover:border-accent hover:bg-surface-2"
          : "flex items-start gap-2 rounded-lg border border-line bg-surface p-2 text-left hover:border-accent hover:bg-surface-2"
      }
    >
      {compact ? (
        <>
          <Plus className="size-3.5 text-accent-text" aria-hidden />
          {k.label}
        </>
      ) : (
        <>
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-accent-text">
            <RoundKindIcon icon={k.icon} className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
              {k.label}
              {k.se ? <span className="rounded-full bg-product-soft px-1.5 text-[10px] font-extrabold text-product">SE</span> : null}
            </span>
            <span className="block text-xs text-muted">{k.description}</span>
          </span>
        </>
      )}
    </button>
  );
}

/**
 * Adds rounds with only a name, for sketching the process before any dates or
 * people are known: type a name (suggestions come from the 41-kind catalog),
 * press Enter, type the next. Or paste several, one per line, or click a
 * common round. Who, when, format and booking are filled in on each round
 * later. The page refreshes after every add and the box keeps focus.
 */
export function QuickAddRounds({ roleId, steps }: { roleId: string; steps: readonly { id: string; number: number; name: string }[] }) {
  const id = useId();
  const [state, action] = useActionState<QuickAddState, FormData>(quickAddStepsAction.bind(null, roleId), {});
  const [text, setText] = useState("");
  const [many, setMany] = useState(false);
  const [browse, setBrowse] = useState(false);
  const [tab, setTab] = useState<Tab>("screens");
  const [hi, setHi] = useState(-1);
  const [focused, setFocused] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const suggestions = useMemo(() => (many ? [] : matches(text)), [text, many]);
  const exact = suggestions.find((k) => k.label.toLowerCase() === text.trim().toLowerCase());
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;

  // After a save: clear the box and keep typing.
  useEffect(() => {
    if (!state.at || state.error) return;
    setText("");
    setHi(-1);
    (many ? areaRef.current : inputRef.current)?.focus();
  }, [state.at, state.error, many]);

  const submitPick = (key: string) => {
    const form = formRef.current;
    if (!form) return;
    const btn = form.querySelector<HTMLButtonElement>(`button[name="pick"][value="${key}"]`);
    if (btn) form.requestSubmit(btn);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && (hi < 0 || !suggestions.length)) {
      // Enter adds the name as typed; never let the browser pick the first suggestion button.
      e.preventDefault();
      if (text.trim()) formRef.current?.requestSubmit();
      return;
    }
    if (!suggestions.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((h) => (h + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => (h <= 0 ? suggestions.length - 1 : h - 1));
    } else if (e.key === "Escape") {
      setHi(-1);
      setText("");
    } else if (e.key === "Enter" && hi >= 0) {
      e.preventDefault();
      const k = suggestions[hi];
      if (k) submitPick(k.key);
    }
  };

  const tabs: { id: Tab; label: string }[] = [...ROUND_GROUPS.map((g) => ({ id: g as Tab, label: ROUND_GROUP_LABELS[g] })), { id: "se", label: "SE favorites" }];
  const shown = tab === "se" ? ROUND_KINDS.filter((k) => k.se) : ROUND_KINDS.filter((k) => k.group === tab);
  const showList = focused && !many && text.trim() !== "" && suggestions.length > 0;

  return (
    <form ref={formRef} action={action} className="space-y-2.5" aria-describedby={`${id}-help`}>
      {/* A typed name that matches a kind exactly keeps that kind. */}
      <input type="hidden" name="kind" value={exact?.key ?? ""} />
      <div className="flex flex-wrap items-start gap-2">
        <div className="relative min-w-[260px] flex-1">
          {many ? (
            <textarea
              ref={areaRef}
              name="names"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Rounds, one per line"
              placeholder={"Recruiter screen\nHiring manager\nPanel with the SE team\nPresentation\nCEO"}
              className={inputClass}
            />
          ) : (
            <label className="flex items-center gap-2 rounded-md border border-line-2 bg-field px-3 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
              <Search className="size-4 shrink-0 text-muted" aria-hidden />
              <input
                ref={inputRef}
                name="names"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setHi(-1);
                }}
                onKeyDown={onKey}
                onFocus={() => setFocused(true)}
                onBlur={() => setTimeout(() => setFocused(false), 150)}
                maxLength={80}
                autoComplete="off"
                role="combobox"
                aria-expanded={showList}
                aria-controls={`${id}-list`}
                aria-activedescendant={hi >= 0 ? `${id}-opt-${hi}` : undefined}
                aria-label="Name of the round"
                placeholder="Name a round, such as Panel or Case study, and press Enter"
                className="min-h-11 flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
              />
            </label>
          )}
          {showList ? (
            <ul id={`${id}-list`} role="listbox" className="absolute top-full right-0 left-0 z-20 mt-1 overflow-hidden rounded-lg border border-line bg-surface shadow-lg">
              {suggestions.map((k, i) => (
                <li key={k.key} id={`${id}-opt-${i}`} role="option" aria-selected={i === hi}>
                  <button title={`Add a ${k.label} round`}
                    type="submit"
                    name="pick"
                    value={k.key}
                    onMouseEnter={() => setHi(i)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm ${i === hi ? "bg-surface-2" : ""}`}
                  >
                    <RoundKindIcon icon={k.icon} className="size-4 shrink-0 text-accent-text" />
                    <span className="font-bold text-ink">{k.label}</span>
                    <span className="truncate text-xs text-muted">{ROUND_GROUP_LABELS[k.group]} · {k.description}</span>
                  </button>
                </li>
              ))}
              {!exact ? (
                <li className="border-t border-line px-3 py-2 text-xs text-muted">Press Enter to add “{text.trim()}” as you typed it.</li>
              ) : null}
            </ul>
          ) : null}
        </div>
        {steps.length ? (
          <label className="flex items-center">
            <span className="sr-only">Where in the process</span>
            <select name="placement" defaultValue="end" className={`${selectClass} min-h-11`}>
              <option value="end">At the end</option>
              <option value="start">At the start</option>
              {steps.map((s) => (
                <option key={s.id} value={s.id}>
                  After {s.number}: {s.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <SubmitButton title="Add the rounds you typed" icon={many ? <ListPlus /> : <Plus />} pending="Adding…" disabled={!text.trim()}>
          {many ? (lines > 1 ? `Add ${lines} rounds` : "Add rounds") : "Add round"}
        </SubmitButton>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-bold text-muted">Common:</span>
        {COMMON_KINDS.map((k) => (
          <KindButton key={k.key} k={k} compact />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <button title={many ? "Go back to adding one round" : "Type several rounds, one per line"}
          type="button"
          onClick={() => {
            setMany((m) => !m);
            setText("");
          }}
          className="inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline [&_svg]:size-4"
        >
          {many ? <X aria-hidden /> : <ListPlus aria-hidden />}
          {many ? "Add one at a time" : "Add several at once"}
        </button>
        <button title={browse ? "Close the list of round kinds" : "Browse every round kind by group"}
          type="button"
          onClick={() => setBrowse((b) => !b)}
          aria-expanded={browse}
          className="inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline [&_svg]:size-4"
        >
          {browse ? <X aria-hidden /> : <Search aria-hidden />}
          {browse ? "Close the catalog" : `Browse all ${ROUND_KINDS.length} kinds`}
        </button>
        <span id={`${id}-help`} className="text-xs text-muted">
          Only a name is needed. Add who, when and booking on each round as you learn them.
        </span>
      </div>

      {browse ? (
        <div className="rounded-lg border border-line p-3">
          <div role="tablist" aria-label="Groups of rounds" className="mb-2 flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button title={`Show ${t.label} kinds`}
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-bold ${tab === t.id ? "bg-surface-2 text-accent-text" : "text-ink hover:bg-surface-2"}`}
              >
                {t.id === "se" ? <Star className="size-3.5" aria-hidden /> : null}
                {t.label}
              </button>
            ))}
          </div>
          <p className="mb-2 text-xs text-muted">Click a kind to add it.</p>
          <div className="grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((k) => (
              <KindButton key={k.key} k={k} />
            ))}
          </div>
        </div>
      ) : null}

      <p aria-live="polite" className="min-h-5 text-sm">
        {state.error ? (
          <span className="font-semibold text-danger">{state.error}</span>
        ) : state.added?.length ? (
          <span className="inline-flex items-center gap-1.5 font-semibold text-people">
            <Check className="size-4" aria-hidden />
            Added {state.added.length === 1 ? state.added[0] : `${state.added.length} rounds: ${state.added.join(", ")}`}.
          </span>
        ) : null}
      </p>
    </form>
  );
}
