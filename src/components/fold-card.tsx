"use client";

import { ChevronDown } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FOLD_OPEN_EVENT } from "./fold";
import type { CardTone } from "./ui";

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

/** Whether a "#…" points at this element or something in it. */
function pointsInside(el: HTMLElement | null, hash: string): boolean {
  if (!el || hash.length < 2) return false;
  try {
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    return target !== null && el.contains(target);
  } catch {
    return false;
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
  tone = "bar",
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
  /** "bar" (default): the title row is the theme-colored bar when card bars are on; "plain" keeps a plain title. */
  tone?: CardTone;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();

  const sectionRef = useRef<HTMLElement>(null);
  const search = useSearchParams();

  useEffect(() => {
    // A link to this card, or to something inside it (such as #thanks-…), opens it.
    const targetsMe = () => pointsInside(sectionRef.current, window.location.hash);
    const stored = readStored(storageKey);
    if (targetsMe()) setOpen(true);
    else if (stored !== null) setOpen(stored);

    const onHash = () => {
      if (targetsMe()) setOpen(true);
    };
    // Links within the page go through the router, which fires no hashchange.
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href*='#']") : null;
      if (link && link.pathname === window.location.pathname && pointsInside(sectionRef.current, link.hash)) setOpen(true);
    };
    const onOpen = () => setOpen(true);
    const section = sectionRef.current;
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    section?.addEventListener(FOLD_OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
      section?.removeEventListener(FOLD_OPEN_EVENT, onOpen);
    };
  }, [storageKey]);

  useEffect(() => {
    // A form or link inside the card that leads back to it (such as ?edit=about#about) shows its result.
    if (pointsInside(sectionRef.current, window.location.hash)) setOpen(true);
  }, [search]);

  const toggle = () => {
    setOpen((was) => {
      writeStored(storageKey, !was);
      return !was;
    });
  };

  return (
    <section ref={sectionRef} id={id} data-open={open} className={`card group/fold overflow-hidden rounded-xl border border-line bg-surface ${className}`}>
      <div className={`${tone === "bar" ? "card-bar " : ""}flex flex-wrap items-center gap-3 px-5 py-4 ${open || peek ? "border-b border-line" : ""}`}>
        <button title={open ? "Collapse this card" : "Expand this card"}
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className={`-m-1 flex min-w-0 ${!open && summary ? "flex-1" : "flex-auto"} items-center gap-3 rounded-md p-1 text-left hover:bg-surface-2`}
        >
          <ChevronDown
            className={`size-5 shrink-0 transition-transform text-muted ${open ? "" : "-rotate-90"}`}
            aria-hidden
          />
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            {icon ? <span className="text-accent-text [&_svg]:size-5" aria-hidden>{icon}</span> : null}
            {title}
          </h2>
          {!open && summary ? <span className={`min-w-0 flex-1 truncate text-sm text-muted`}>{summary}</span> : null}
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
