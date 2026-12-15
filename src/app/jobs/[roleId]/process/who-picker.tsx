"use client";

import { Type, User, UserPlus, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { inputClass } from "@/components/ui";
import { personDetail, personNamed, splitWho, WHO_MAX_ENTRIES, type CompanyPerson } from "@/lib/jobs/step-who";
import { normalizeText } from "@/lib/services/similar";

/** A name on the round: someone at the company, someone to add to it, or just a name. */
interface Chip {
  name: string;
  kind: "person" | "new" | "name";
  person: CompanyPerson | null;
}

type Option = { type: "person"; person: CompanyPerson } | { type: "new"; name: string } | { type: "name"; name: string };

const chipKey = (name: string) => normalizeText(name);

function chipsFrom(who: string | null, people: readonly CompanyPerson[]): Chip[] {
  return splitWho(who).map((name) => {
    const person = personNamed(name, people);
    return person ? { name: person.name, kind: "person", person } : { name, kind: "name", person: null };
  });
}

/**
 * Who a round is with. The box lists the people at the job's company (type to
 * narrow them); a name that is not there can be added to the company as a new
 * person, or kept as just a name on this round. Several people can be picked,
 * for panels. Sends whoName for every name in order, whoNew for the ones to
 * add as people, and whoPicker so the server knows the picker was on the form.
 */
export function WhoPicker({ initial, people, company }: { initial: string | null; people: readonly CompanyPerson[]; company: string | null }) {
  const id = useId();
  const [chips, setChips] = useState<Chip[]>(() => chipsFrom(initial, people));
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const taken = useMemo(() => new Set(chips.map((c) => chipKey(c.name))), [chips]);
  const options = useMemo<Option[]>(() => {
    const q = text.trim().replace(/\s+/g, " ");
    const n = q.toLowerCase();
    const free = people.filter((p) => !taken.has(chipKey(p.name)));
    const starts = free.filter((p) => p.name.toLowerCase().startsWith(n) || p.name.toLowerCase().includes(` ${n}`));
    const rest = free.filter((p) => !starts.includes(p) && `${p.name} ${personDetail(p)}`.toLowerCase().includes(n));
    const out: Option[] = [...starts, ...rest].map((person) => ({ type: "person", person }));
    if (q && !personNamed(q, people) && !taken.has(chipKey(q))) {
      if (company) out.push({ type: "new", name: q });
      out.push({ type: "name", name: q });
    }
    return out;
  }, [text, people, taken, company]);

  const full = chips.length >= WHO_MAX_ENTRIES;

  function pick(o: Option) {
    if (full) return;
    const chip: Chip =
      o.type === "person" ? { name: o.person.name, kind: "person", person: o.person } : { name: o.name.slice(0, 120), kind: o.type, person: null };
    setChips((cs) => (cs.some((c) => chipKey(c.name) === chipKey(chip.name)) ? cs : [...cs, chip]));
    setText("");
    setHi(0);
    inputRef.current?.focus();
  }

  function remove(name: string) {
    setChips((cs) => cs.filter((c) => c.name !== name));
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
      // Enter picks in the box; it never submits the round half filled in.
      if (open && options[hi]) {
        e.preventDefault();
        pick(options[hi]);
      } else if (text.trim()) {
        e.preventDefault();
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Backspace" && !text && chips.length) {
      setChips((cs) => cs.slice(0, -1));
    }
  }

  const listId = `${id}-list`;
  const showList = open && options.length > 0 && !full;
  const pending = text.trim();

  return (
    <div className="relative">
      {chips.map((c) => (
        <input key={`n-${c.name}`} type="hidden" name="whoName" value={c.name} />
      ))}
      {chips
        .filter((c) => c.kind === "new")
        .map((c) => (
          <input key={`x-${c.name}`} type="hidden" name="whoNew" value={c.name} />
        ))}
      {/* A name typed but not picked is kept as just a name, so nothing typed is lost on save. */}
      {pending && !full ? <input type="hidden" name="whoName" value={pending} /> : null}
      <input type="hidden" name="whoPicker" value="1" />

      <div
        className={`${inputClass} flex min-h-11 flex-wrap items-center gap-1.5 py-1.5 focus-within:border-accent`}
        onClick={() => inputRef.current?.focus()}
      >
        {chips.map((c) => (
          <span
            key={c.name}
            title={c.kind === "person" && c.person ? personDetail(c.person) || `At ${company ?? "the company"}` : c.kind === "new" ? `Added to ${company} when you save` : "Just a name on this round"}
            className={`inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-xs font-semibold ${
              c.kind === "name" ? "border border-dashed border-line-2 text-ink" : "bg-process-soft text-process"
            }`}
          >
            {c.kind === "person" ? <User className="size-3.5 shrink-0" aria-hidden /> : c.kind === "new" ? <UserPlus className="size-3.5 shrink-0" aria-hidden /> : <Type className="size-3.5 shrink-0" aria-hidden />}
            <span className="truncate">{c.name}</span>
            {c.kind === "person" && c.person && personDetail(c.person) ? <span className="hidden truncate font-normal opacity-80 sm:inline">· {personDetail(c.person)}</span> : null}
            {c.kind === "new" ? <span className="font-normal opacity-80">· new</span> : null}
            <button title={`Remove ${c.name}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                remove(c.name);
              }}
              aria-label={`Remove ${c.name}`}
              className="grid size-5 place-items-center rounded-full hover:bg-surface"
            >
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label="Who"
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
          placeholder={chips.length ? "" : people.length ? `Pick someone at ${company ?? "the company"} or type a name` : "Type a name"}
          className="min-w-[10rem] flex-1 bg-transparent py-1 outline-none"
        />
      </div>

      {showList ? (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-lg">
          {options.map((o, i) => (
            <li
              key={o.type === "person" ? o.person.id : `${o.type}-${o.name}`}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === hi}
              // mousedown, not click, so the box keeps focus and the list stays open for the next pick.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setHi(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm ${i === hi ? "bg-surface-2" : ""} ${
                o.type !== "person" && (i === 0 || options[i - 1]?.type === "person") ? "border-t border-line" : ""
              }`}
            >
              {o.type === "person" ? (
                <>
                  <User className="size-4 shrink-0 text-accent-text" aria-hidden />
                  <span className="font-semibold text-ink">{o.person.name}</span>
                  {personDetail(o.person) ? <span className="truncate text-xs text-muted">{personDetail(o.person)}</span> : null}
                </>
              ) : o.type === "new" ? (
                <>
                  <UserPlus className="size-4 shrink-0 text-accent-text" aria-hidden />
                  <span>
                    Add <span className="font-semibold text-ink">“{o.name}”</span> as a new person at {company}
                  </span>
                </>
              ) : (
                <>
                  <Type className="size-4 shrink-0 text-accent-text" aria-hidden />
                  <span>
                    Use just the name <span className="font-semibold text-ink">“{o.name}”</span>
                    <span className="ml-1 text-xs text-muted">on this round only</span>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
