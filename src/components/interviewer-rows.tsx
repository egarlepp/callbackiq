"use client";

import { Plus, Trash2, User, UserPlus } from "lucide-react";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { inputClass } from "@/components/ui";

export interface InterviewerRow {
  name: string;
  role: string | null;
}

/** Someone already at the company, offered by name. */
export interface KnownPerson {
  name: string;
  role: string | null;
  title: string | null;
}

const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();
const detail = (p: KnownPerson) => [p.role, p.title].filter(Boolean).join(" · ");

type NameOption = { type: "person"; person: KnownPerson } | { type: "new"; name: string };

/**
 * An interviewer's name box: a dropdown of the company's people (type to
 * narrow them), plus "Add as a new person" for a name that is not there yet.
 * Every interviewer saved on an interview becomes one of the company's people,
 * so a new name is added to the company when the form is saved.
 */
function NameBox({
  value,
  people,
  taken,
  company,
  label,
  onType,
  onPick,
}: {
  value: string;
  people: readonly KnownPerson[];
  /** Names already in other rows, left out of the list. */
  taken: ReadonlySet<string>;
  company: string | null;
  label: string;
  onType: (name: string) => void;
  onPick: (person: KnownPerson | null, name: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);

  const options = useMemo<NameOption[]>(() => {
    const q = value.trim().replace(/\s+/g, " ");
    const n = q.toLowerCase();
    const free = people.filter((p) => !taken.has(nameKey(p.name)));
    const exact = q ? people.find((p) => nameKey(p.name) === nameKey(q)) : undefined;
    // An exact match shows everyone again, so the list still works as a dropdown after a pick.
    const shown = !n || exact ? free : free.filter((p) => `${p.name} ${detail(p)}`.toLowerCase().includes(n));
    const out: NameOption[] = shown.map((person) => ({ type: "person", person }));
    if (q && !exact) out.push({ type: "new", name: q });
    return out;
  }, [value, people, taken]);

  function pick(o: NameOption) {
    if (o.type === "person") onPick(o.person, o.person.name);
    else onPick(null, o.name);
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHi((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter" && open && options[hi]) {
      // Enter picks in the list; it never submits the form half filled in.
      e.preventDefault();
      pick(options[hi]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    }
  }

  const listId = `${id}-list`;
  const showList = open && options.length > 0;
  return (
    <div className="relative">
      <input
        name="interviewerName"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={label}
        aria-activedescendant={showList && options[hi] ? `${id}-o${hi}` : undefined}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        maxLength={120}
        placeholder={`Pick someone at ${company ?? "the company"} or type a name`}
        className={inputClass}
      />
      {showList ? (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full min-w-64 overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-lg">
          {options.map((o, i) => (
            <li
              key={o.type === "person" ? `p-${o.person.name}` : `n-${o.name}`}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === hi}
              // mousedown, not click, so the pick lands before the box loses focus.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setHi(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm ${i === hi ? "bg-surface-2" : ""} ${o.type === "new" && i > 0 ? "border-t border-line" : ""}`}
            >
              {o.type === "person" ? (
                <>
                  <User className="size-4 shrink-0 text-accent-text" aria-hidden />
                  <span className="shrink-0 font-semibold whitespace-nowrap text-ink">{o.person.name}</span>
                  {detail(o.person) ? <span className="truncate text-xs text-muted">{detail(o.person)}</span> : null}
                </>
              ) : (
                <>
                  <UserPlus className="size-4 shrink-0 text-accent-text" aria-hidden />
                  <span>
                    Add <span className="font-semibold text-ink">“{o.name}”</span> as a new person{company ? ` at ${company}` : ""}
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

/**
 * One row per interviewer: their name and their part in the process. With the
 * company's people known, the name box is a dropdown of them, and picking one
 * fills in their role. The role box suggests the shared list (built-in roles
 * plus every role used before); typing a new role adds it to that list.
 */
export function InterviewerRows({
  initial,
  roles,
  people = [],
  company = null,
}: {
  initial: readonly InterviewerRow[];
  roles: readonly string[];
  /** The company's people: offered in each name box, and picking one fills in their role. */
  people?: readonly KnownPerson[];
  /** The company's name, for "Add as a new person at …". */
  company?: string | null;
}) {
  const listId = useId();
  const [rows, setRows] = useState<{ key: number; name: string; role: string }[]>(() =>
    (initial.length ? initial : [{ name: "", role: null }]).map((r, key) => ({ key, name: r.name, role: r.role ?? "" })),
  );
  const [next, setNext] = useState(rows.length);

  const update = (key: number, patch: Partial<{ name: string; role: string }>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <fieldset className="text-sm">
      <legend className="font-bold text-ink">
        Interviewers <span className="ml-1 font-normal text-muted">{people.length
            ? `pick someone at ${company ?? "the company"} (their role fills in) or add a new person`
            : "name and their role; type a new role to add it to the list"}</span>
      </legend>
      <datalist id={listId}>
        {roles.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <ul className="mt-1.5 space-y-2">
        {rows.map((r, i) => (
          <li key={r.key} className="grid grid-cols-[1fr_1fr_auto] gap-2">
            {people.length ? (
              <NameBox
                value={r.name}
                people={people}
                taken={new Set(rows.filter((x) => x.key !== r.key && x.name.trim()).map((x) => nameKey(x.name)))}
                company={company}
                label={`Interviewer ${i + 1} name`}
                onType={(name) => update(r.key, { name })}
                onPick={(person, name) => update(r.key, person?.role ? { name, role: person.role } : { name })}
              />
            ) : (
              <input
                name="interviewerName"
                value={r.name}
                onChange={(e) => update(r.key, { name: e.target.value })}
                maxLength={120}
                aria-label={`Interviewer ${i + 1} name`}
                placeholder="Ana Ruiz"
                className={inputClass}
              />
            )}
            <input
              name="interviewerRole"
              list={listId}
              value={r.role}
              onChange={(e) => update(r.key, { role: e.target.value })}
              maxLength={60}
              aria-label={`Interviewer ${i + 1} role`}
              placeholder="Role, such as Recruiter"
              className={inputClass}
            />
            <button title={`Remove interviewer ${i + 1}`}
              type="button"
              onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [{ key: r.key, name: "", role: "" }]))}
              aria-label={`Remove interviewer ${i + 1}`}
              className="grid size-11 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-danger"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {rows.length < 12 ? (
        <button title="Add another interviewer row"
          type="button"
          onClick={() => {
            setRows((rs) => [...rs, { key: next, name: "", role: "" }]);
            setNext((n) => n + 1);
          }}
          className="mt-2 inline-flex items-center gap-1.5 font-bold text-accent-text"
        >
          <Plus className="size-4" aria-hidden />
          Add another interviewer
        </button>
      ) : null}
    </fieldset>
  );
}
