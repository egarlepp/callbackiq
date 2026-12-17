"use client";

import { ChevronDown, Search } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

/**
 * The research form's row of controls plus a Dig deeper button that opens the
 * topic and phrase picks under it. The picks stay in the form while folded,
 * so Write a fresh brief and Add to this brief both send them; the button
 * shows how many are picked so a folded pick is never forgotten.
 */
export function DigDeeper({ controls, children }: { controls: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const count = () => {
    const root = panel.current;
    if (!root) return;
    const topics = root.querySelectorAll<HTMLInputElement>('input[name="topic"]:checked').length;
    const phrase = root.querySelector<HTMLInputElement>('input[name="phrase"]')?.value.trim() ? 1 : 0;
    setPicked(topics + phrase);
  };
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        {controls}
        <button
          type="button"
          aria-expanded={open}
          aria-controls="dig-deeper"
          title={
            open
              ? "Fold the Dig deeper picks (they stay picked)"
              : "Pick topics or type a phrase to research on top of the brief, for Write a fresh brief or Add to this brief"
          }
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold transition-colors ${
            open || picked ? "border-accent bg-accent/10 text-accent-text" : "border-line-2 text-ink hover:border-accent hover:text-accent-text"
          }`}
        >
          <Search className="size-4" aria-hidden />
          Dig deeper
          {picked ? <span className="rounded-full bg-accent px-1.5 text-xs text-on-accent">{picked}</span> : null}
          <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      </div>
      <div id="dig-deeper" ref={panel} hidden={!open} onChange={count} onInput={count} className="rounded-lg border border-line p-4">
        {children}
      </div>
    </>
  );
}
