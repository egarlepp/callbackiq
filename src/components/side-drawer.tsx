"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { buttonClass, type ButtonVariant } from "./ui";

/**
 * A button that slides a panel in from the right, over the page. The panel's
 * content is rendered on the server and passed in. Esc, the close button or a
 * click outside closes it.
 */
export function SideDrawer({
  label,
  icon,
  title,
  heading,
  sub,
  variant = "secondary",
  defaultOpen = false,
  iconOnly = false,
  badge,
  openOn,
  children,
}: {
  /** The button's text. */
  label: ReactNode;
  icon?: ReactNode;
  /** Hover text for the button. */
  title: string;
  /** The panel's title. */
  heading: string;
  sub?: ReactNode;
  variant?: ButtonVariant;
  /** Open on load, such as after a save made inside the panel. */
  defaultOpen?: boolean;
  /** Show only the icon in a small square button; the label becomes its accessible name. */
  iconOnly?: boolean;
  /** A small count or mark on the button's corner. */
  badge?: ReactNode;
  /** A window event that opens the panel, for buttons elsewhere on the page. */
  openOn?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (defaultOpen && !el.open) el.showModal();
    if (!defaultOpen && el.open) el.close();
  }, [defaultOpen]);
  useEffect(() => {
    if (!openOn) return;
    const show = () => {
      if (ref.current && !ref.current.open) ref.current.showModal();
    };
    window.addEventListener(openOn, show);
    return () => window.removeEventListener(openOn, show);
  }, [openOn]);
  return (
    <>
      <button
        type="button"
        title={title}
        aria-label={iconOnly && typeof label === "string" ? label : undefined}
        className={
          iconOnly
            ? "relative grid size-9 place-items-center rounded-md border border-line-2 bg-surface text-ink hover:bg-surface-2 [&_svg]:size-4"
            : `relative ${buttonClass(variant)}`
        }
        onClick={() => ref.current?.showModal()}
      >
        {icon}
        {iconOnly ? null : label}
        {badge ? (
          <span className="absolute -top-1.5 -right-1.5 rounded-full bg-accent px-1.5 py-px text-[10px] leading-4 font-bold text-on-accent">
            {badge}
          </span>
        ) : null}
      </button>
      <dialog
        ref={ref}
        aria-label={heading}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="side-drawer fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[min(100vw,44rem)] max-w-none overflow-y-auto border-l border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/40"
      >
        <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-line bg-surface px-5 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-extrabold text-ink">{heading}</p>
            {sub ? <p className="text-xs text-muted">{sub}</p> : null}
          </div>
          <button
            type="button"
            title="Close this panel"
            aria-label="Close this panel"
            className={buttonClass("ghost")}
            onClick={() => ref.current?.close()}
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </dialog>
    </>
  );
}
