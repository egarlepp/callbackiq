import Link from "next/link";
import { ChevronDown, Info } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Breadcrumbs, type Crumb } from "./breadcrumbs";

/*
 * Shared building blocks for the D3 design: token-based colors (see
 * globals.css), Plus Jakarta Sans, icons on the left of every button.
 */

export { Breadcrumbs, type Crumb } from "./breadcrumbs";

export function PageHeader({
  title,
  eyebrow,
  crumbs,
  actions,
  children,
  icon,
  meta,
}: {
  title: string;
  /**
   * Where you are inside the page, shown as the last step of the breadcrumb strip (question 3 of 8,
   * Feedback). Never the menu name: the strip works that out from the address.
   */
  eyebrow?: string;
  /** Steps back up from a nested page (company, job...), after the menu trail. */
  crumbs?: Crumb[];
  /** Shown left of the title, such as a company badge. */
  icon?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  /**
   * A row of details under the title (pills, links), shown below the description.
   */
  meta?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 flex-1 basis-80">
        {crumbs?.length || eyebrow ? <Breadcrumbs items={[...(crumbs ?? []), ...(eyebrow ? [{ label: eyebrow }] : [])]} /> : null}
        <h1 className={`text-3xl font-extrabold tracking-tight text-ink sm:text-[34px] ${icon ? "flex items-center gap-3" : ""}`}>
          {icon}
          {icon ? (
            <span className="min-w-0">
              {title}
              {/[.?!:]$/.test(title.trim()) ? null : <span className="text-accent">.</span>}
            </span>
          ) : (
            title
          )}
          {icon || /[.?!:]$/.test(title.trim()) ? null : <span className="text-accent">.</span>}
        </h1>
        {children ? <div className="mt-2 text-sm text-muted">{children}</div> : null}
        {meta ? <div className="mt-2 text-sm text-muted">{meta}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function SectionLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mb-2 text-xs font-bold uppercase tracking-[0.14em] text-accent-text ${className}`}>{children}</div>;
}

export function Banner({ tone, children }: { tone: "error" | "ok" | "info" | "warn"; children: ReactNode }) {
  const styles = {
    error: "border-danger/40 bg-danger-soft text-ink",
    ok: "border-people/40 bg-people-soft text-ink",
    info: "border-line bg-surface-2 text-text",
    warn: "border-product/40 bg-product-soft text-ink",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`mb-6 rounded-lg border px-4 py-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}

/**
 * The app's card. A titled card's title row is a dark bar in the theme color (Settings, Colors), unless the
 * person chose plain bars there or `tone="plain"` asks for a plain title (small helper cards). A card nested
 * in another card always keeps a plain title (globals.css, .card-bar).
 */
export function Card({
  children,
  className = "",
  title,
  icon,
  actions,
  padded = true,
  id,
  tone = "bar",
}: {
  children: ReactNode;
  className?: string;
  title?: ReactNode;
  /** Shown to the left of the title. */
  icon?: ReactNode;
  actions?: ReactNode;
  padded?: boolean;
  id?: string;
  tone?: CardTone;
}) {
  return (
    <section id={id} className={`card overflow-hidden rounded-xl border border-line bg-surface ${className}`}>
      {title ? (
        <div className={`${tone === "bar" ? "card-bar " : ""}flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4`}>
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            {icon ? <span className="text-accent-text [&_svg]:size-5" aria-hidden>{icon}</span> : null}
            {title}
          </h2>
          {actions}
        </div>
      ) : null}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  );
}

/** "bar": the title row is the theme-colored bar (when card bars are on). "plain": always a plain title. */
export type CardTone = "bar" | "plain";

/** Class for a hand-built card's title row, so it gets the same bar as Card; the card itself needs the "card" class. */
export const CARD_BAR = "card-bar";

/**
 * A card that starts collapsed: the title row opens and closes it. A short
 * summary can show beside the title while it is closed.
 */
export function CollapsibleCard({
  children,
  className = "",
  title,
  icon,
  summary,
  open = false,
  padded = true,
  id,
  tone = "bar",
}: {
  children: ReactNode;
  className?: string;
  title: ReactNode;
  icon?: ReactNode;
  summary?: ReactNode;
  open?: boolean;
  padded?: boolean;
  id?: string;
  tone?: CardTone;
}) {
  return (
    <details id={id} open={open} className={`card group overflow-hidden rounded-xl border border-line bg-surface ${className}`}>
      <summary className={`${tone === "bar" ? "card-bar " : ""}flex cursor-pointer list-none items-center gap-3 px-5 py-4 hover:bg-surface-2 [&::-webkit-details-marker]:hidden`}>
        <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
          {icon ? <span className="text-accent-text [&_svg]:size-5" aria-hidden>{icon}</span> : null}
          {title}
        </h2>
        {summary ? <span className="min-w-0 flex-1 truncate text-sm text-muted">{summary}</span> : <span className="flex-1" />}
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className={`border-t border-line ${padded ? "p-5" : ""}`}>{children}</div>
    </details>
  );
}

/**
 * The large faint copy of a card's icon in its lower-right corner, the default
 * on every metric card. It clips itself to the card, so the card only needs
 * `relative`, and its content `relative` so the icon sits under the text.
 * `onBrand` is for cards on the navy banner, `big` for tall cards, `color` a
 * text color class when the card has its own color (the 3Ps).
 */
export function CornerIcon({ icon, onBrand = false, big = false, color }: { icon: ReactNode; onBrand?: boolean; big?: boolean; color?: string }) {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      <span
        className={`absolute ${big ? "-right-3 -bottom-4 [&_svg]:size-24" : "-right-2 -bottom-3 [&_svg]:size-16"} ${onBrand ? "text-white opacity-[0.07]" : `${color ?? "text-accent-text"} opacity-[0.08]`}`}
      >
        {icon}
      </span>
    </span>
  );
}

/** A note short enough to sit on the value's row instead of under it. */
const INLINE_DETAIL_MAX = 30;

const VALUE_TONE = { danger: "text-danger", warn: "text-product" } as const;

/**
 * A small number tile: icon and label, then the value with its note beside it
 * (or under it when the note is long or not plain text), and the icon again,
 * large and faint, in the corner. Every metric card uses this, so the icon is
 * required.
 */
export function MetricCard({
  label,
  value,
  detail,
  icon,
  href,
  title,
  tone,
}: {
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  icon: ReactNode;
  href?: string;
  title?: string;
  tone?: keyof typeof VALUE_TONE;
}) {
  const inline = typeof detail === "string" && detail.length <= INLINE_DETAIL_MAX;
  const body = (
    <>
      <CornerIcon icon={icon} />
      <div className="relative flex items-center gap-1.5 text-xs font-semibold text-muted">
        <span className="shrink-0 text-accent-text [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        <span className="min-w-0">{label}</span>
      </div>
      <div className="relative mt-0.5 flex items-baseline justify-between gap-2">
        <div className={`min-w-0 text-lg font-bold ${tone ? VALUE_TONE[tone] : "text-ink"}`}>{value}</div>
        {inline ? (
          <span className="truncate text-xs text-muted" title={detail}>
            {detail}
          </span>
        ) : null}
      </div>
      {detail && !inline ? <div className="relative mt-0.5 text-xs text-muted">{detail}</div> : null}
    </>
  );
  const box = "relative block rounded-lg border border-line bg-surface px-3.5 py-2.5";
  return href ? (
    <Link href={href} title={title} className={`${box} transition-colors hover:border-accent hover:bg-surface-2`}>
      {body}
    </Link>
  ) : (
    <div className={box} title={title}>
      {body}
    </div>
  );
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-sm ${className}`}>
      <span className="font-bold text-ink">{label}</span>
      {hint ? <span className="ml-2 text-muted">{hint}</span> : null}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

export const inputClass =
  "w-full rounded-md border border-line-2 bg-field px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none";

export const selectClass =
  "rounded-md border border-line-2 bg-field px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "dark";

const BUTTON_BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

export const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent hover:brightness-110",
  secondary: "border border-line-2 bg-surface text-ink hover:bg-surface-2",
  ghost: "text-ink hover:bg-surface-2",
  danger: "border border-line-2 bg-surface text-danger hover:bg-danger-soft",
  dark: "bg-navy-2 text-white hover:bg-navy-line dark:border dark:border-navy-trace",
};

export function buttonClass(variant: ButtonVariant = "primary", extra = ""): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${extra}`;
}

/**
 * A button with an optional icon on the left. `title` is required: it is the hover text that says what the button
 * does (tests/button-hover-text.test.ts checks every button in the app has one). A trash icon on it shows red.
 */
export function Button({
  icon,
  variant = "primary",
  className = "",
  children,
  title,
  ...rest
}: ComponentPropsWithoutRef<"button"> & { icon?: ReactNode; variant?: ButtonVariant; title: string }) {
  return (
    <button {...rest} title={title} className={buttonClass(variant, className)}>
      {icon}
      {children}
    </button>
  );
}

/** A link styled as a button, with an optional icon on the left and required hover text (`title`). */
export function ButtonLink({
  href,
  icon,
  variant = "primary",
  className = "",
  title,
  children,
}: {
  href: string;
  icon?: ReactNode;
  variant?: ButtonVariant;
  className?: string;
  /** Hover text saying what the button does. */
  title: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} title={title} className={buttonClass(variant, className)}>
      {icon}
      {children}
    </Link>
  );
}

export function Chip({ children, tone }: { children: ReactNode; tone?: "people" | "process" | "product" | "danger" }) {
  const toneClass = tone
    ? { people: "bg-people-soft text-people", process: "bg-process-soft text-process", product: "bg-product-soft text-product", danger: "bg-danger-soft text-danger" }[tone]
    : "bg-chip text-text";
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${toneClass}`}>{children}</span>;
}

/**
 * A table cell's value that opens its own page (a company, job, interview,
 * person…). One look everywhere: a dotted underline that turns solid and
 * accent-colored on hover, so it is clear what can be clicked.
 */
export const cellLinkClass =
  "font-semibold text-ink underline decoration-line-2 decoration-dotted underline-offset-4 hover:text-accent-text hover:decoration-accent-text hover:decoration-solid";

export function CellLink({ href, children, className = "", title }: { href: string; children: ReactNode; className?: string; title?: string }) {
  return (
    <Link href={href} title={title} className={`${cellLinkClass} ${className}`}>
      {children}
    </Link>
  );
}

/**
 * Table styling: header row in the theme color, zebra rows. A table on its own is a rounded box; inside a card it is
 * square (globals.css `.card .table-wrap`), so its header row meets the card's title bar with no corners showing.
 */
export const tableWrapClass = "table-wrap relative overflow-x-auto rounded-xl border border-line bg-surface";
/** A table that runs edge to edge in a card body with no padding: no border or rounding of its own. */
export const tableBleedClass = "table-wrap relative overflow-x-auto";
export const tableClass = "w-full border-collapse text-sm [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_tbody_tr:nth-child(even)]:bg-surface-2";
export const thClass = "bg-thead px-4 py-3 text-left text-[13px] font-bold whitespace-nowrap text-white";
export const tdClass = "px-4 py-3 align-top";

export const CATEGORY_LABELS: Record<string, string> = {
  behavioral: "Behavioral",
  technical: "Technical",
  situational: "Situational",
  motivation: "Motivation",
  curveball: "Curveball",
  closing: "Closing",
};

/** The three brand tints, assigned to question categories. */
export const CATEGORY_TONES: Record<string, "people" | "process" | "product"> = {
  behavioral: "people",
  situational: "people",
  technical: "process",
  curveball: "process",
  motivation: "product",
  closing: "product",
};

export const METHODOLOGY_LABELS: Record<string, string> = {
  classic: "Classic (STAR)",
  demo: "Outcome first",
};

export const METHODOLOGY_HINTS: Record<string, string> = {
  classic: "Situation, Task, Action, Result.",
  demo: "Result and a number first, then how, one proof point, at most one check-in, and a close.",
};

/** What each methodology asks for, in full: shown in the hover box beside the switch. */
export const METHODOLOGY_DESCRIPTIONS: Record<string, string> = {
  classic:
    "Situation, Task, Action, Result, with the Action carrying most of it. The result comes last. Answers from imported interviews are scored this way.",
  demo:
    "Start with the result and a number, then back it up: (1) headline, what you achieved in one sentence with a figure; (2) how, the two or three moves you made; (3) proof, one concrete example or number; (4) at most one short check-in; (5) a close tied to their role. It treats the interview as a demo of what working with you is like. Only answers you practiced in this mode have an Outcome first score.",
};

/** Hover text on a word or icon: a dark box that opens on hover or keyboard focus. */
export function HoverInfo({
  children,
  text,
  align = "left",
  className = "",
  focusable = true,
}: {
  children: ReactNode;
  text: ReactNode;
  align?: "left" | "right";
  className?: string;
  /** Set false when the trigger already sits inside a button or link, which gives it focus. */
  focusable?: boolean;
}) {
  return (
    <span className={`group/info relative inline-flex ${className}`} tabIndex={focusable ? 0 : undefined}>
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none invisible absolute top-full z-30 mt-2 w-80 rounded-lg bg-navy px-3 py-2.5 text-left text-xs leading-relaxed font-normal whitespace-pre-line normal-case text-on-brand opacity-0 shadow-lg transition-opacity group-hover/info:visible group-hover/info:opacity-100 group-focus-within/info:visible group-focus-within/info:opacity-100 [button:focus-visible_&]:visible [button:focus-visible_&]:opacity-100 ${align === "right" ? "right-0" : "left-0"}`}
      >
        {text}
      </span>
    </span>
  );
}

/** Links that switch a page between methodologies, keeping the current one highlighted, with an i that explains both. */
export function MethodologyToggle({ current, hrefFor, className = "mb-6" }: { current: string; hrefFor: (m: string) => string; className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <nav aria-label="Answer methodology" className="inline-flex rounded-full border border-line bg-surface p-1 text-sm">
        {Object.entries(METHODOLOGY_LABELS).map(([key, label]) => (
          <Link
            key={key}
            href={hrefFor(key)}
            aria-current={key === current ? "page" : undefined}
            className={
              key === current
                ? "rounded-full bg-navy-2 px-4 py-1.5 font-bold text-white dark:bg-accent dark:text-on-accent"
                : "rounded-full px-4 py-1.5 font-semibold text-muted hover:text-ink"
            }
          >
            {label}
          </Link>
        ))}
      </nav>
      <HoverInfo
        text={
          <>
            <strong className="text-teal">Two ways to shape and score an answer.</strong>
            {Object.entries(METHODOLOGY_LABELS).map(([key, label]) => (
              <span key={key} className="mt-1.5 block">
                <strong className="text-teal">{label}:</strong> {METHODOLOGY_DESCRIPTIONS[key]}
              </span>
            ))}
          </>
        }
      >
        <Info className="size-4 text-muted" aria-label="What the two methodologies mean" />
      </HoverInfo>
    </div>
  );
}
