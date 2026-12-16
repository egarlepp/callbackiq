"use client";

import { User, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { inputClass } from "@/components/ui";

/** Someone at the company who can be picked. */
export interface PickablePerson {
  id: string;
  name: string;
  /** Their part in the hiring process, such as "Hiring manager". */
  role: string | null;
}

/**
 * Picks several people at the company, such as everyone on a panel a case
 * study is for. Type to narrow the list; each pick becomes a chip. Sends one
 * `name` field per person picked, holding their id; none when nobody is.
 */
export function PeoplePicker({
  people,
  initial,
  name,
  label,
  max,
  emptyText,
}: {
  people: readonly PickablePerson[];
  /** Ids of the people already picked. */
  initial: readonly string[];
  /** Form field name, sent once per person. */
  name: string;
  /** Accessible name of the text box. */
  label: string;
  /** Most people that can be picked. */
  max: number;
  /** Shown, disabled, when the company has nobody to pick. */
  emptyText: string;
}) {
  const id = useId();
  const [picked, setPicked] = useState<string[]>(() => initial.filter((pid) => people.some((p) => p.id === pid)));
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const options = useMemo(() => {
    const n = text.trim().replace(/\s+/g, " ").toLowerCase();
    const free = people.filter((p) => !picked.includes(p.id));
    if (!n) return free;
    const starts = free.filter((p) => p.name.toLowerCase().startsWith(n) || p.name.toLowerCase().includes(` ${n}`));
    const rest = free.filter((p) => !starts.includes(p) && `${p.name} ${p.role ?? ""}`.toLowerCase().includes(n));
    return [...starts, ...rest];
  }, [text, people, picked]);

  const full = picked.length >= max;
  const showList = open && options.length > 0 && !full;
  const listId = `${id}-list`;

  function pick(person: PickablePerson) {
    if (full) return;
    setPicked((ps) => (ps.includes(person.id) ? ps : [...ps, person.id]));
    setText("");
    setHi(0);
    inputRef.current?.focus();
  }

  function remove(personId: string) {
    setPicked((ps) => ps.filter((p) => p !== personId));
    inputRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHi((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      // Enter picks in the box; it never submits the form half filled in.
      if (showList && options[hi]) {
        e.preventDefault();
        pick(options[hi]);
      } else if (text.trim()) {
        e.preventDefault();
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Backspace" && !text && picked.length) {
      setPicked((ps) => ps.slice(0, -1));
    }
  }

  if (!people.length) {
    return <div className={`${inputClass} flex min-h-11 items-center text-muted`}>{emptyText}</div>;
  }

  return (
    <div className="relative">
      {picked.map((pid) => (
        <input key={pid} type="hidden" name={name} value={pid} />
      ))}
      <div
        className={`${inputClass} flex min-h-11 flex-wrap items-center gap-1.5 py-1.5 focus-within:border-accent`}
        onClick={() => inputRef.current?.focus()}
      >
        {picked.map((pid) => {
          const p = byId.get(pid);
          if (!p) return null;
          return (
            <span
              key={pid}
              title={p.role ? `${p.name} · ${p.role}` : p.name}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-people-soft py-0.5 pr-1 pl-2 text-xs font-semibold text-people"
            >
              <User className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{p.name}</span>
              <button
                title={`Remove ${p.name}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(pid);
                }}
                aria-label={`Remove ${p.name}`}
                className="grid size-5 place-items-center rounded-full hover:bg-surface"
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={label}
          aria-activedescendant={showList && options[hi] ? `${id}-o${hi}` : undefined}
          value={text}
          disabled={full}
          maxLength={120}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setHi(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder={picked.length ? (full ? "" : "Add someone else") : "Nobody in particular: pick one or more people"}
          className="min-w-[10rem] flex-1 bg-transparent py-1 outline-none"
        />
      </div>

      {showList ? (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-lg">
          {options.map((p, i) => (
            <li
              key={p.id}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === hi}
              // mousedown, not click, so the box keeps focus and the list stays open for the next pick.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              onMouseEnter={() => setHi(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm ${i === hi ? "bg-surface-2" : ""}`}
            >
              <User className="size-4 shrink-0 text-accent-text" aria-hidden />
              <span className="font-semibold text-ink">{p.name}</span>
              {p.role ? <span className="truncate text-xs text-muted">{p.role}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
