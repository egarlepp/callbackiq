"use client";

import { Check, ChevronDown, CircleDashed } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { JobOutcome, JobStage } from "@/lib/db/schema";
import { outcomeLook, stageLook, TONE_ICON, type PillLook } from "./status-pill";
import { selectClass } from "./ui";

/** The outcome before there is one. */
const NOT_YET: PillLook = { label: "Not yet", icon: CircleDashed, tone: "neutral" };

type Props = (
  | { kind: "stage"; name: string; values: readonly JobStage[]; defaultValue: JobStage; label: string }
  | { kind: "outcome"; name: string; values: readonly JobOutcome[]; defaultValue: JobOutcome | null; label: string }
) & {
  /** Called with the new value when the user picks one ("" for no outcome). */
  onChange?: (value: string) => void;
  /** Tighter padding, for two dropdowns side by side in a narrow card. */
  compact?: boolean;
};

function lookFor(kind: Props["kind"], value: string): PillLook {
  if (!value) return NOT_YET;
  return kind === "stage" ? stageLook(value as JobStage) : outcomeLook(value as JobOutcome);
}

/**
 * A job's stage or outcome as a dropdown whose choices carry the same icon and
 * color as the pills in the job header: green for good news, red for bad,
 * muted for neither. A native select cannot show icons, so this is a listbox:
 * Enter, Space or the arrow keys open it, arrows move, Enter picks, Escape
 * closes, and typing a letter jumps to the choice that starts with it. The
 * value goes with the form in a hidden input named `name`.
 */
export function StatusSelect(props: Props) {
  const id = useId();
  const choices: string[] = props.kind === "outcome" ? ["", ...props.values] : [...props.values];
  const [value, setValue] = useState<string>(props.defaultValue ?? "");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    listRef.current?.focus();
    const away = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function show() {
    setHi(Math.max(choices.indexOf(value), 0));
    setOpen(true);
  }

  function pick(v: string) {
    setValue(v);
    if (v !== value) props.onChange?.(v);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function jump(letter: string): number {
    const start = (hi + 1) % choices.length;
    for (let n = 0; n < choices.length; n++) {
      const i = (start + n) % choices.length;
      if (lookFor(props.kind, choices[i] ?? "").label.toLowerCase().startsWith(letter)) return i;
    }
    return -1;
  }

  function onButtonKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      show();
    }
  }

  function onListKey(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key === "ArrowDown") setHi((h) => Math.min(h + 1, choices.length - 1));
    else if (e.key === "ArrowUp") setHi((h) => Math.max(h - 1, 0));
    else if (e.key === "Home") setHi(0);
    else if (e.key === "End") setHi(choices.length - 1);
    else if (e.key === "Enter" || e.key === " ") pick(choices[hi] ?? "");
    else if (e.key === "Escape") {
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
      return;
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const i = jump(e.key.toLowerCase());
      if (i >= 0) setHi(i);
    } else return;
    e.preventDefault();
  }

  const current = lookFor(props.kind, value);
  const Icon = current.icon;
  const listId = `${id}-list`;

  return (
    <div ref={wrapRef} className="relative">
      <input type="hidden" name={props.name} value={value} />
      <button title="Change the status"
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${props.label}: ${current.label}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onButtonKey}
        className={`${selectClass} flex min-h-11 w-full items-center text-left ${props.compact ? "gap-1.5 !px-2.5" : "gap-2"}`}
      >
        <Icon className={`size-4 shrink-0 ${TONE_ICON[current.tone]}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{current.label}</span>
        <ChevronDown className={`shrink-0 text-muted ${props.compact ? "size-3.5" : "size-4"}`} aria-hidden />
      </button>
      {open ? (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={props.label}
          aria-activedescendant={`${id}-o${hi}`}
          onKeyDown={onListKey}
          className="absolute z-20 mt-1 w-full min-w-[11rem] rounded-lg border border-line bg-surface py-1 shadow-lg outline-none"
        >
          {choices.map((v, i) => {
            const look = lookFor(props.kind, v);
            const OptionIcon = look.icon;
            return (
              <li
                key={v || "none"}
                id={`${id}-o${i}`}
                role="option"
                aria-selected={v === value}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(v)}
                onMouseEnter={() => setHi(i)}
                className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-ink ${i === hi ? "bg-surface-2" : ""}`}
              >
                <OptionIcon className={`size-4 shrink-0 ${TONE_ICON[look.tone]}`} aria-hidden />
                <span className={`flex-1 ${v === value ? "font-bold" : ""}`}>{look.label}</span>
                {v === value ? <Check className="size-4 text-accent-text" aria-hidden /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
