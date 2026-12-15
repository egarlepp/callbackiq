"use client";

import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/*
 * The add-round tools in Rounds stay hidden until you ask for them with the
 * + button in the Rounds title bar. The button and the panel sit in different
 * parts of the card, so they talk through one window event that carries the
 * new state.
 */

const EVENT = "callbackiq:rounds-add";

function announce(open: boolean) {
  window.dispatchEvent(new CustomEvent<boolean>(EVENT, { detail: open }));
}

function useAddOpen(initial: boolean): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(initial);
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<boolean>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return [open, announce];
}

/** Icon-only button for the Rounds title bar: shows or hides the add-round tools. */
export function AddRoundsButton({ initialOpen = false }: { initialOpen?: boolean }) {
  const [open, set] = useAddOpen(initialOpen);
  const label = open ? "Close adding rounds" : "Add a round";
  return (
    <button
      type="button"
      onClick={() => set(!open)}
      aria-expanded={open}
      aria-controls="rounds-add"
      aria-label={label}
      title={label}
      className={`grid size-9 place-items-center rounded-full border transition-colors [&_svg]:size-4 ${
        open ? "border-accent bg-accent text-on-accent" : "border-line-2 text-accent-text hover:border-accent hover:bg-surface-2"
      }`}
    >
      {open ? <X aria-hidden /> : <Plus aria-hidden />}
    </button>
  );
}

/** The add-round tools: in the page always (so typed text survives), shown only when opened. */
export function AddRoundsPanel({ initialOpen = false, className = "", children }: { initialOpen?: boolean; className?: string; children: ReactNode }) {
  const [open] = useAddOpen(initialOpen);
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(initialOpen);
  useEffect(() => {
    // Opening it by the button puts the cursor in the name box, ready to type.
    if (open && !opened.current) ref.current?.querySelector<HTMLInputElement>("input[role=combobox]")?.focus();
    opened.current = open;
  }, [open]);
  return (
    <div ref={ref} id="rounds-add" hidden={!open} className={className}>
      {children}
    </div>
  );
}
