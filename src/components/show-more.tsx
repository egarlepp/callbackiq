"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Height a long card stops at before Show more, in pixels. */
export const SHOW_MORE_MAX = 700;

/**
 * Caps its content at `max` pixels with a fade and a Show more button, and
 * only when the content is actually taller; shorter content shows in full
 * with no button. The height is measured live, so ticking a line or the
 * window getting narrower moves the button in or out.
 */
export function ShowMore({ label, max = SHOW_MORE_MAX, children }: { label: string; max?: number; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setTall(el.scrollHeight > max + 40);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [max]);

  const clamped = tall && !open;
  return (
    <div className="relative">
      <div ref={inner} style={clamped ? { maxHeight: max } : undefined} className={clamped ? "overflow-hidden" : ""}>
        {children}
      </div>
      {clamped ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-surface via-surface/90 to-transparent" aria-hidden /> : null}
      {tall ? (
        <div className={`flex justify-center ${clamped ? "absolute inset-x-0 bottom-1" : "mt-3"}`}>
          <button
            type="button"
            title={open ? `Shorten ${label} again` : `Show all of ${label}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm font-bold text-accent-text shadow-sm hover:bg-surface-2"
          >
            {open ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
            {open ? "Show less" : "Show more"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
