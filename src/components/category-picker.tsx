"use client";

import { Plus, Sparkles, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { BADGE_INK } from "@/lib/jobs/company-look";

/** A category as the pickers need it. */
export interface CategoryOption {
  id: string;
  name: string;
  hex: string;
}

const NEW_PREFIX = "new:";

/** A colored dot for a category, with a thin navy ring so pale colors read on white. */
export function CategoryDot({ hex }: { hex: string }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: hex, boxShadow: `0 0 0 1px ${BADGE_INK}55` }} />;
}

/** A category name with its dot, for tables and lists. */
export function CategoryChip({ name, hex }: { name: string; hex: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line-2 bg-surface px-2 py-0.5 text-xs font-semibold text-ink">
      <CategoryDot hex={hex} />
      {name}
    </span>
  );
}

/**
 * Picks any number of categories for a form. Each pick is sent as a hidden
 * input called `name`: an existing category's id, or "new:<name>" for one typed
 * here or a suggested name the user ticked, which the server adds to the list.
 * `preferred` ids are listed first under `preferredLabel` (such as a role's categories).
 */
export function CategoryPicker({
  name,
  options,
  selected = [],
  proposed = [],
  suggested = [],
  preferred = [],
  preferredLabel,
  label = "Categories",
  showLabel = true,
  onChange,
}: {
  name: string;
  options: CategoryOption[];
  /** Ids picked to start with. */
  selected?: string[];
  /** New names Claude proposed, shown dashed until ticked. */
  proposed?: string[];
  /** Ids Claude picked from the list, marked as its suggestion. */
  suggested?: string[];
  preferred?: string[];
  preferredLabel?: string;
  label?: string;
  showLabel?: boolean;
  /** Told the picks each time they change, as sent to the server (ids or "new:<name>"). */
  onChange?: (values: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>(selected);
  const [offered, setOffered] = useState<string[]>(proposed);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const listId = useId();
  const place = useListPlace(open, anchorRef);
  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    onChangeRef.current?.(picked);
  }, [picked]);
  const q = query.trim().toLowerCase();
  const matches = options.filter((o) => !picked.includes(o.id) && (!q || o.name.toLowerCase().includes(q)));
  const pref = matches.filter((o) => preferred.includes(o.id));
  const rest = matches.filter((o) => !preferred.includes(o.id));
  const exact = options.some((o) => o.name.toLowerCase() === q) || picked.some((p) => p.startsWith(NEW_PREFIX) && p.slice(NEW_PREFIX.length).toLowerCase() === q);

  const add = (value: string) => {
    setPicked((p) => (p.includes(value) ? p : [...p, value]));
    setQuery("");
    inputRef.current?.focus();
  };
  const remove = (value: string) => setPicked((p) => p.filter((x) => x !== value));
  const addTyped = () => {
    const text = query.trim().replace(/\s+/g, " ");
    if (!text) return;
    const hit = options.find((o) => o.name.toLowerCase() === text.toLowerCase());
    add(hit ? hit.id : `${NEW_PREFIX}${text.slice(0, 60)}`);
  };
  const acceptProposed = (n: string) => {
    setOffered((o) => o.filter((x) => x !== n));
    add(`${NEW_PREFIX}${n}`);
  };

  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5">
      {showLabel ? <span className="mt-1 text-xs font-bold uppercase tracking-wide text-muted">{label}</span> : null}
      {picked.map((value) => {
        const isNew = value.startsWith(NEW_PREFIX);
        const opt = isNew ? null : byId.get(value);
        if (!isNew && !opt) return null;
        const text = isNew ? value.slice(NEW_PREFIX.length) : (opt?.name ?? "");
        return (
          <span
            key={value}
            className={`inline-flex items-center gap-1.5 rounded-full border bg-surface px-2.5 py-0.5 text-xs font-semibold text-ink ${isNew ? "border-dashed border-process" : "border-line-2"}`}
          >
            {opt ? <CategoryDot hex={opt.hex} /> : <Plus className="size-3 text-process" aria-hidden />}
            {text}
            {isNew ? <span className="text-[10px] font-bold text-process">new</span> : null}
            {opt && suggested.includes(opt.id) ? <Sparkles className="size-3 text-accent-text" aria-label="Suggested by Claude" /> : null}
            <input type="hidden" name={name} value={value} />
            <button type="button" onClick={() => remove(value)} title={`Take "${text}" off`} className="text-muted hover:text-danger">
              <X className="size-3" aria-hidden />
            </button>
          </span>
        );
      })}
      {offered.map((n) => (
        <span key={`offer-${n}`} className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-2 bg-surface px-2.5 py-0.5 text-xs text-muted">
          <Sparkles className="size-3 text-accent-text" aria-hidden />
          {n}
          <span className="text-[10px] font-bold text-accent-text">Claude suggests, not on your list</span>
          <button
            type="button"
            onClick={() => acceptProposed(n)}
            title={`Add "${n}" to your categories and to this question`}
            className="ml-1 rounded-full bg-process px-2 text-[11px] font-bold text-white hover:opacity-90"
          >
            Add
          </button>
          <button type="button" onClick={() => setOffered((o) => o.filter((x) => x !== n))} title="Dismiss this suggestion" className="text-muted hover:text-danger">
            <X className="size-3" aria-hidden />
          </button>
        </span>
      ))}
      <span ref={anchorRef} className="relative">
        {open ? (
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const first = pref[0] ?? rest[0];
                if (first && q && first.name.toLowerCase().startsWith(q)) add(first.id);
                else addTyped();
              } else if (e.key === "Escape") {
                setOpen(false);
                setQuery("");
              }
            }}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            placeholder={`Search ${options.length} categories or type a new one`}
            aria-label="Search categories"
            aria-controls={listId}
            className="w-64 rounded-full border border-accent bg-field px-3 py-0.5 text-xs text-ink focus:outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            title="Pick a category for this question, or type a new one"
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-process px-2.5 py-0.5 text-xs font-semibold text-process hover:bg-process-soft"
          >
            <Plus className="size-3" aria-hidden />
            Category
          </button>
        )}
        {open && place
          ? createPortal(
          <div id={listId} style={place} className="fixed z-[60] w-72 overflow-auto rounded-lg border border-line-2 bg-surface py-1 text-sm shadow-lg">
            {pref.length ? <p className="px-3 pt-1 text-[11px] font-bold uppercase tracking-wide text-muted">{preferredLabel ?? "Suggested"}</p> : null}
            {pref.map((o) => (
              <Option key={o.id} option={o} onPick={() => add(o.id)} />
            ))}
            {pref.length && rest.length ? <p className="mt-1 border-t border-line px-3 pt-1 text-[11px] font-bold uppercase tracking-wide text-muted">All others</p> : null}
            {rest.map((o) => (
              <Option key={o.id} option={o} onPick={() => add(o.id)} />
            ))}
            {q && !exact ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={addTyped}
                title="Add this as a new category on your list"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-semibold text-process hover:bg-process-soft"
              >
                <Plus className="size-3.5" aria-hidden />
                Create &ldquo;{query.trim()}&rdquo;
              </button>
            ) : null}
            {!matches.length && (!q || exact) ? <p className="px-3 py-1.5 text-muted">Nothing left to pick.</p> : null}
          </div>,
          document.body,
        )
          : null}
      </span>
    </div>
  );
}

const LIST_WIDTH = 288;
const LIST_MAX = 288;
const GAP = 4;

/**
 * Where the open list sits on screen. It is drawn in a portal with fixed
 * position, so a card or table with overflow hidden can never clip it. It
 * opens below the search box, or above it when there is more room there, and
 * follows the box as the page or a table scrolls.
 */
function useListPlace(open: boolean, anchor: RefObject<HTMLElement | null>): CSSProperties | null {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const update = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - GAP * 2;
      const above = r.top - GAP * 2;
      const up = below < Math.min(LIST_MAX, 160) && above > below;
      const maxHeight = Math.max(120, Math.min(LIST_MAX, up ? above : below));
      const left = Math.max(GAP, Math.min(r.left, window.innerWidth - LIST_WIDTH - GAP));
      setPlace(up ? { left, bottom: window.innerHeight - r.top + GAP, maxHeight } : { left, top: r.bottom + GAP, maxHeight });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, anchor]);
  return place;
}

function Option({ option, onPick }: { option: CategoryOption; onPick: () => void }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      title={`Add "${option.name}"`}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-ink hover:bg-chip"
    >
      <CategoryDot hex={option.hex} />
      {option.name}
    </button>
  );
}
