"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FOLD_OPEN_EVENT } from "./fold";

const STORAGE_PREFIX = "callbackiq-fold:";


function readStored(key: string): boolean | null {
  try {
    const value = window.localStorage.getItem(STORAGE_PREFIX + key);
    return value === "1" ? true : value === "0" ? false : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, open: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, open ? "1" : "0");
  } catch {
    // Storage can be off (private window); the card still opens and closes.
  }
}

/**
 * A card whose title row opens and closes it. It starts open unless told
 * otherwise, and remembers the choice in this browser under `storageKey`
 * (the same key on every interview, so a card closed once stays closed).
 * A link to the card's `id` (such as #debrief), or to anything inside it, opens it. The content stays in
 * the page while closed, so forms keep what was typed.
 */
export function FoldCard({
  children,
  storageKey,
  title,
  icon,
  actions,
  summary,
  defaultOpen = true,
  peek = false,
  padded = true,
  id,
  className = "",
  tone = "plain",
}: {
  children: ReactNode;
  storageKey: string;
  title: ReactNode;
  /** Shown to the left of the title. */
  icon?: ReactNode;
  /** Buttons, links or a status line beside the title, shown open or closed; they do not open or close the card. */
  actions?: ReactNode;
  /** A short line shown beside the title while the card is closed. */
  summary?: ReactNode;
  defaultOpen?: boolean;
  /** Keep the body in view while closed; parts marked FOLD_OPEN_ONLY hide instead. */
  peek?: boolean;
  padded?: boolean;
  id?: string;
  className?: string;
  /** "navy" gives the title row the dark bar the Settings cards use. */
  tone?: "plain" | "navy";
}) {
  const [open, setOpen] = useState(defaultOpen);
  const navy = tone === "navy";
  const bodyId = useId();

  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    // A link to this card, or to something inside it (such as #thanks-…), opens it.
    const targetsMe = () => {
      const hash = window.location.hash.slice(1);
      if (!hash || !sectionRef.current) return false;
      try {
        const target = document.getElementById(decodeURIComponent(hash));
        return target !== null && sectionRef.current.contains(target);
      } catch {
        return false;
      }
    };
    const stored = readStored(storageKey);
    if (targetsMe()) setOpen(true);
    else if (stored !== null) setOpen(stored);

    const onHash = () => {
      if (targetsMe()) setOpen(true);
    };
    const onOpen = () => setOpen(true);
    const section = sectionRef.current;
    window.addEventListener("hashchange", onHash);
    section?.addEventListener(FOLD_OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("hashchange", onHash);
      section?.removeEventListener(FOLD_OPEN_EVENT, onOpen);
    };
  }, [storageKey]);

  const toggle = () => {
    setOpen((was) => {
      writeStored(storageKey, !was);
      return !was;
    });
  };

  return (
    <section ref={sectionRef} id={id} data-open={open} className={`group/fold overflow-hidden rounded-xl border border-line bg-surface ${className}`}>
      <div className={`flex flex-wrap items-center gap-3 px-5 py-4 ${navy ? "bg-navy-2 text-white" : open || peek ? "border-b border-line" : ""}`}>
        <button title={open ? "Collapse this card" : "Expand this card"}
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className={`-m-1 flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 text-left ${navy ? "hover:bg-white/10" : "hover:bg-surface-2"}`}
        >
          <ChevronDown
            className={`size-5 shrink-0 transition-transform ${navy ? "text-[#C9D6E3]" : "text-muted"} ${open ? "" : "-rotate-90"}`}
            aria-hidden
          />
          <h2 className={`flex items-center gap-2 text-lg font-bold ${navy ? "text-white" : "text-ink"}`}>
            {icon ? <span className={`${navy ? "text-white" : "text-accent-text"} [&_svg]:size-5`} aria-hidden>{icon}</span> : null}
            {title}
          </h2>
          {!open && summary ? <span className={`min-w-0 flex-1 truncate text-sm ${navy ? "text-[#C9D6E3]" : "text-muted"}`}>{summary}</span> : null}
          <span className="sr-only">{open ? "(click to collapse)" : "(click to expand)"}</span>
        </button>
        {actions}
      </div>
      <div id={bodyId} hidden={!open && !peek} className={padded ? (open ? "p-5" : "px-5 py-4") : ""}>
        {children}
      </div>
    </section>
  );
}
