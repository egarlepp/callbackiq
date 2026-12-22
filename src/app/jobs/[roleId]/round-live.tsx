"use client";

import {
  ChevronDown,
  CircleHelp,
  Clock,
  Coffee,
  Cpu,
  FileText,
  Filter,
  Flag,
  Handshake,
  MessageSquareWarning,
  MessagesSquare,
  MonitorPlay,
  Presentation,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  currentLineDrag,
  endLineDrag,
  LINE_TO_LIST,
  type LineToList,
} from "./drag-list";
import {
  agendaIcon,
  agendaShades,
  type AgendaIconKey,
} from "@/lib/jobs/agenda-look";

/*
 * The parts of a round's structure that react to a click without a trip to
 * the server: the agenda bar that filters the round's lines to one part, the
 * small section cards that open the drawer at a section, and the drawer's
 * pills and folding sections. The content itself is rendered on the server.
 *
 * A line that belongs to an agenda part carries data-part="<index>"; a line
 * for the whole round carries none and always shows.
 */

/** The window event that opens a round's drawer, optionally at one section. */
export const roundDrawerEvent = (stepId: string) => `round-drawer:${stepId}`;

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "");

export interface AgendaBarPart {
  name: string;
  minutes: number | null;
  note: string;
  /** The importance you gave it: 1 is the main part. */
  rank?: number;
  /** Lines and questions tagged with this part. */
  count: number;
}

const AGENDA_ICON: Record<AgendaIconKey, LucideIcon> = {
  ask: CircleHelp,
  present: Presentation,
  objection: MessageSquareWarning,
  questions: MessagesSquare,
  intro: Handshake,
  live: MonitorPlay,
  technical: Cpu,
  break: Coffee,
  wrap: Flag,
  read: FileText,
  other: Clock,
};

/** The icon of an agenda part, picked from its name. */
export function AgendaIcon({
  name,
  note,
  className,
}: {
  name: string;
  note?: string;
  className?: string;
}) {
  const Icon = AGENDA_ICON[agendaIcon(name, note)];
  return <Icon className={className} aria-hidden />;
}

/**
 * Sets how much an agenda part matters. Saves as soon as you pick: it sits in
 * a form whose action stores the number.
 */
export function RankSelect({
  name,
  rank,
  count,
}: {
  name: string;
  rank: number | null;
  count: number;
}) {
  return (
    <select
      name="rank"
      defaultValue={rank ?? ""}
      aria-label={`Importance of ${name}`}
      title={`How much ${name} matters in this round. 1 is the main part and gets the darkest color. "By length" lets its minutes decide.`}
      onChange={(e) => e.currentTarget.form?.requestSubmit()}
      className="h-7 shrink-0 rounded-md border border-line-2 bg-surface px-1.5 text-xs font-bold text-ink"
    >
      <option value="">By length</option>
      {Array.from({ length: count }, (_, i) => (
        <option key={i + 1} value={i + 1}>
          {i + 1}
          {i === 0 ? " · main" : ""}
        </option>
      ))}
    </select>
  );
}

/** The round's parts as one bar, sized by minutes. Clicking a part shows only its lines below and in the drawer. */
export function AgendaBar({
  stepId,
  parts,
  total,
}: {
  stepId: string;
  parts: readonly AgendaBarPart[];
  total: number | null;
}) {
  const [on, setOn] = useState<number | null>(null);
  const picked = on === null ? null : (parts[on] ?? null);
  const scope = `[data-round="${safe(stepId)}"]`;
  const shades = agendaShades(parts);
  return (
    <section aria-label="Agenda" className="overflow-hidden rounded-lg border border-line">
      {on !== null ? (
        <style>{`${scope} [data-part]:not([data-part="${on}"]){display:none}`}</style>
      ) : null}
      <div className="sub-bar flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2">
        <span className="text-xs font-bold tracking-wider text-ink uppercase">
          Agenda
        </span>
        <span className="text-xs text-muted">
          {total ? `${total} min · ` : ""}
          {picked
            ? `showing ${picked.name} and what covers the whole round`
            : "click a part to show only its lines · darker means it matters more"}
        </span>
        {picked ? (
          <button
            type="button"
            title="Show the lines of every part again"
            onClick={() => setOn(null)}
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-line-2 bg-surface px-2 py-0.5 text-xs font-bold text-ink hover:bg-surface-2"
          >
            <X className="size-3" aria-hidden />
            Show all
          </button>
        ) : null}
      </div>
      <div className="relative flex gap-1 overflow-x-auto p-2">
        {parts.map((a, i) => {
          const shade = shades[i] ?? 5;
          return (
            <button
              key={a.name}
              type="button"
              aria-pressed={on === i}
              title={`${a.name}${a.minutes ? `, ${a.minutes} min` : ""}${a.note ? `: ${a.note}` : ""}. ${a.rank ? `Importance ${a.rank}${a.rank === 1 ? ", the main part" : ""}. ` : ""}${on === i ? "Click to show every part again." : `Click to show only the ${a.count} ${a.count === 1 ? "line" : "lines"} for this part.`}`}
              onClick={() => setOn(on === i ? null : i)}
              style={{ flexGrow: Math.max(a.minutes ?? 10, 5), flexBasis: 0 }}
              className={`flex min-w-28 items-center gap-2 rounded-md border px-2.5 py-1.5 text-left transition agenda-shade agenda-shade-${shade} ${
                on === i
                  ? "ring-2 ring-accent ring-offset-2 ring-offset-surface"
                  : on !== null
                    ? "opacity-55 hover:opacity-100"
                    : ""
              }`}
            >
              <span className="agenda-chip grid size-7 shrink-0 place-items-center rounded-md">
                <AgendaIcon name={a.name} note={a.note} className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold">
                  {a.name}
                </span>
                <span className="agenda-sub block truncate text-xs">
                  {a.minutes ? `${a.minutes} min` : "no length"}
                  {a.count
                    ? ` · ${a.count} ${a.count === 1 ? "line" : "lines"}`
                    : ""}
                </span>
              </span>
              {a.rank ? (
                <span className="agenda-chip ml-auto grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold">
                  {a.rank}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** A small card for one section: its status and a fact or two. Clicking opens the drawer at that section. */
export function SectionCard({
  stepId,
  section,
  icon,
  label,
  status,
  facts,
}: {
  stepId: string;
  section: string;
  icon: ReactNode;
  label: string;
  status: string;
  facts: readonly string[];
}) {
  return (
    <button
      type="button"
      title={`Open ${label} in the round's structure`}
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent(roundDrawerEvent(stepId), { detail: { section } }),
        )
      }
      className="min-w-44 flex-1 basis-44 rounded-lg border border-line bg-surface px-3 py-2 text-left hover:border-accent hover:bg-surface-2"
    >
      <span className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-ink uppercase [&_svg]:size-3.5 [&_svg]:text-accent-text">
        {icon}
        {label}
      </span>
      <span className="mt-1 block text-sm font-bold text-ink">{status}</span>
      {facts.map((f) => (
        <span key={f} className="block truncate text-xs text-muted">
          {f}
        </span>
      ))}
    </button>
  );
}

/** A button on the round that opens the drawer at a section. */
export function OpenSection({
  stepId,
  section,
  title,
  className,
  children,
}: {
  stepId: string;
  section: string;
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent(roundDrawerEvent(stepId), { detail: { section } }),
        )
      }
      className={
        className ?? "text-xs font-bold text-accent-text hover:underline"
      }
    >
      {children}
    </button>
  );
}

export interface DrawerSection {
  key: string;
  label: string;
  icon: ReactNode;
  /** Shown on the section's bar when folded, such as "4 lines" or "2 of 6 done". */
  status: string;
  /** Has at least one line that came from a document. */
  fromDocument: boolean;
  body: ReactNode;
}

const PILL =
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold transition-colors";

/**
 * The drawer's sections, folded, under a row of pills. A pill shows only its
 * section; several can be on. "From the document only" hides every line that
 * did not come from a document or your notes.
 */
/** The list of requirements each drawer section holds, for a line dropped on its header. */
const SECTION_LIST: Record<string, string> = {
  how: "asks",
  judged: "judged",
  bring: "bring",
  prep: "prep",
};

export function DrawerSections({
  stepId,
  initial,
  sections,
}: {
  stepId: string;
  /** The section to open on load: the one a save was made in. */
  initial?: string;
  sections: readonly DrawerSection[];
}) {
  const first = sections[0]?.key;
  const [open, setOpen] = useState<readonly string[]>(
    initial ? [initial] : first ? [first] : [],
  );
  const [only, setOnly] = useState<readonly string[]>([]);
  const [docOnly, setDocOnly] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<string | null>(initial ?? null);
  /** The section whose header a dragged line is over. */
  const [dropOn, setDropOn] = useState<string | null>(null);
  /** The list a line dropped on this section's header joins, when it can. */
  const takes = (section: string): string | null => {
    const d = currentLineDrag();
    const to = SECTION_LIST[section];
    return d &&
      to &&
      d.stepId === stepId &&
      d.group === "requirements" &&
      d.list !== to
      ? to
      : null;
  };

  useEffect(() => {
    const name = roundDrawerEvent(stepId);
    const onOpen = (e: Event) => {
      const section = (e as CustomEvent<{ section?: string }>).detail?.section;
      if (!section) return;
      setOnly([]);
      setOpen((o) => (o.includes(section) ? o : [...o, section]));
      setJump(section);
    };
    window.addEventListener(name, onOpen);
    return () => window.removeEventListener(name, onOpen);
  }, [stepId]);

  useEffect(() => {
    if (!jump) return;
    // After the dialog is shown and the section has unfolded.
    const t = setTimeout(() => {
      root.current
        ?.querySelector(`[data-section="${safe(jump)}"]`)
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
      setJump(null);
    }, 80);
    return () => clearTimeout(t);
  }, [jump]);

  const toggle = (list: readonly string[], k: string) =>
    list.includes(k) ? list.filter((x) => x !== k) : [...list, k];
  const shown = sections.filter((s) => !only.length || only.includes(s.key));
  const scope = `[data-drawer="${safe(stepId)}"]`;
  return (
    <div ref={root} data-drawer={safe(stepId)} className="space-y-3">
      {docOnly ? (
        <style>{`${scope} [data-origin]:not([data-origin="document"]){display:none}`}</style>
      ) : null}
      <div
        role="group"
        aria-label="Sections to show"
        className="flex flex-wrap items-center gap-1.5"
      >
        <Filter className="size-3.5 text-muted" aria-hidden />
        <button
          type="button"
          aria-pressed={!only.length}
          title="Show every section"
          onClick={() => setOnly([])}
          className={`${PILL} ${!only.length ? "border-accent bg-accent text-on-accent" : "border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
        >
          All
        </button>
        {sections.map((s) => {
          const on = only.includes(s.key);
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={on}
              title={
                on
                  ? `Stop showing only ${s.label}`
                  : `Show only ${s.label}. Click more pills to show several sections.`
              }
              onClick={() => {
                setOnly(toggle(only, s.key));
                if (!on)
                  setOpen((o) => (o.includes(s.key) ? o : [...o, s.key]));
              }}
              className={`${PILL} [&_svg]:size-3 ${on ? "border-accent bg-accent text-on-accent" : "border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
            >
              {s.icon}
              {s.label}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={docOnly}
          title={
            docOnly
              ? "Show the typical lines and your own lines again"
              : "Hide the typical lines and your own: show only what came from a document or your notes"
          }
          onClick={() => setDocOnly(!docOnly)}
          className={`${PILL} ml-auto ${docOnly ? "border-accent bg-accent text-on-accent" : "border-dashed border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
        >
          From the document only
        </button>
      </div>
      {sections.map((s) => {
        const visible = shown.includes(s);
        const isOpen = open.includes(s.key);
        return (
          <section
            key={s.key}
            data-section={s.key}
            aria-label={s.label}
            hidden={!visible}
            className="scroll-mt-20 overflow-hidden rounded-lg border border-line"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              title={isOpen ? `Fold ${s.label}` : `Open ${s.label}`}
              onClick={() => setOpen(toggle(open, s.key))}
              onDragOver={(e) => {
                if (!takes(s.key)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropOn !== s.key) setDropOn(s.key);
              }}
              onDragLeave={() => setDropOn(null)}
              onDrop={(e) => {
                const drag = currentLineDrag();
                const toList = takes(s.key);
                setDropOn(null);
                if (!drag || !toList) return;
                e.preventDefault();
                endLineDrag();
                window.dispatchEvent(
                  new CustomEvent<LineToList>(LINE_TO_LIST, {
                    detail: { drag, toList },
                  }),
                );
                setOpen((o) => (o.includes(s.key) ? o : [...o, s.key]));
              }}
              className={`flex w-full items-center gap-2 px-4 py-2 text-left [&_svg]:size-4 ${dropOn === s.key ? "bg-accent text-on-accent outline-2 outline-accent" : "bg-surface-2"}`}
            >
              <span className="text-accent-text" aria-hidden>
                {s.icon}
              </span>
              <span className="text-xs font-bold tracking-wider text-ink uppercase">
                {s.label}
              </span>
              {s.fromDocument ? (
                <span className="rounded-full border border-accent px-1.5 py-px text-[10px] font-bold tracking-wide text-accent-text uppercase">
                  Document
                </span>
              ) : null}
              <span className="ml-auto text-xs text-muted">{s.status}</span>
              <ChevronDown
                className={`text-muted transition-transform ${isOpen ? "rotate-180" : ""}`}
                aria-hidden
              />
            </button>
            {/* Folded bodies stay mounted so a half-typed line is not lost. */}
            <div
              hidden={!isOpen}
              className="border-t border-line px-4 py-3 text-sm"
            >
              {s.body}
            </div>
          </section>
        );
      })}
    </div>
  );
}
