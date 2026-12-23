"use client";

import { ChevronDown, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DocumentReader, type ReaderDocument } from "@/components/document-reader";
import { FOLD_OPEN_EVENT } from "@/components/fold";
import { buttonClass } from "@/components/ui";
import { hashTarget, usePageLink } from "@/components/use-page-link";
import { defaultItem, itemFromParams } from "@/lib/jobs/artifact-item";
import type { FileType, FileTypeTone } from "@/lib/jobs/file-type";

export interface ArtifactChip {
  label: string;
  tone: "company" | "round" | "people";
  /** The full wording, such as "Round 3: Panel". */
  title?: string;
  /** Where it leads from the open item. */
  href?: string;
  /** Said only on the open item, to keep the list short. */
  openOnly?: boolean;
}

/** One line of the list and what opens beside it. */
export interface ArtifactRow {
  key: string;
  /** An id other pages link to, such as "job-cv". */
  anchor?: string;
  title: string;
  meta: string;
  icon: ReactNode;
  type: FileType | null;
  chips: readonly ArtifactChip[];
  /** Nothing here yet: a CV not picked, a sheet not built. */
  missing?: boolean;
  /** Links at the end of the row, such as Build and Attach. */
  links?: readonly { href: string; label: string; title: string; icon: ReactNode }[];
  /** Opened in the shared reader, once the row is picked. */
  doc?: ReaderDocument;
  /** Buttons beside the reader's own. */
  actions?: ReactNode;
  /** Shown above the document, such as your note on a link. */
  lead?: ReactNode;
  /** Shown instead of the reader when there is no `doc`. */
  body?: ReactNode;
  /** Forms under the document. */
  forms?: ReactNode;
  /** Changes when its content does, so a replaced document is loaded afresh and its panel closes. */
  version?: string;
  /** What the Replace (or Edit, for a link) and Delete buttons open above the document. */
  change?: { label: "Replace" | "Edit"; title: string; panel: ReactNode };
  remove?: { label?: string; title: string; panel: ReactNode };
}

export interface ArtifactGroup {
  key: string;
  anchor: string;
  title: string;
  icon: ReactNode;
  rows: readonly ArtifactRow[];
  /** Said when there are no rows. */
  empty: string;
  add: { label: string; title: string } & ({ href: string } | { key: string; heading: string; form: ReactNode });
}

const TYPE_TONE: Record<FileTypeTone, string> = {
  pdf: "bg-danger-soft text-danger",
  page: "bg-process-soft text-process",
  image: "bg-process-soft text-process",
  audio: "bg-product-soft text-product",
  link: "bg-people-soft text-people",
  text: "bg-chip text-text",
  other: "bg-chip text-text",
};

const CHIP_TONE: Record<ArtifactChip["tone"], string> = {
  company: "bg-product-soft text-product",
  round: "bg-process-soft text-process",
  people: "bg-people-soft text-people",
};

/**
 * The Artifacts tab: everything kept with the job in one list on the left,
 * and the item you pick open on the right. Every item's forms stay in the
 * page while another is open, so what you typed is kept; its document loads
 * only once it is picked and in view.
 */
export function ArtifactBrowser({ groups, initial }: { groups: readonly ArtifactGroup[]; initial: string | null }) {
  const rows = groups.flatMap((g) => g.rows);
  const forms = groups.flatMap((g) => ("form" in g.add ? [g.add] : []));
  const [picked, setPicked] = useState(initial);
  const known = (key: string | null) => key !== null && (rows.some((r) => r.key === key) || forms.some((f) => f.key === key));
  const open = known(picked) ? picked : defaultItem(rows);
  const [seen, setSeen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);

  usePageLink((url) => {
    const id = hashTarget(url)?.id;
    const byHash = id && (rows.find((r) => r.anchor === id) ?? forms.find((f) => f.key === id))?.key;
    const p = url.searchParams;
    const group = p.get("attach") === "1" ? undefined : groups.find((g) => g.anchor === id);
    // The address may still name the item open before, so a "#…" that names one wins.
    const key = byHash || (group && defaultItem(group.rows)) || itemFromParams({ item: p.get("item"), attach: p.get("attach"), docs: p.get("docs"), organized: p.get("organized") });
    if (key) setPicked(key);
  });

  // A PDF or web page starts loading only when the tab is really looked at.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || seen) return;
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    });
    watch.observe(root);
    return () => watch.disconnect();
  }, [seen]);

  function pick(key: string) {
    setPicked(key);
    const url = new URL(window.location.href);
    for (const name of ["attach", "tie", "docs", "organized", "saved", "ok", "error"]) url.searchParams.delete(name);
    url.searchParams.set("tab", "artifacts");
    url.searchParams.set("item", key);
    url.hash = "";
    history.replaceState(null, "", url);
    // On a narrow window the reader sits under the list.
    if (!window.matchMedia("(min-width: 64rem)").matches) requestAnimationFrame(() => readerRef.current?.scrollIntoView({ block: "start" }));
  }

  return (
    <div ref={rootRef} className="lg:grid lg:grid-cols-[minmax(22rem,30%)_minmax(0,1fr)]">
      <div className="relative border-b border-line lg:max-h-[calc(80vh+9rem)] lg:overflow-y-auto lg:border-r lg:border-b-0">
        {groups.map((g) => (
          <section key={g.key} aria-label={g.title} className="border-b border-line last:border-b-0">
            <div id={g.anchor} className="flex scroll-mt-4 items-center gap-2 border-b border-line bg-surface-2 py-2 pr-2.5 pl-4">
              <span className="text-accent-text [&_svg]:size-4" aria-hidden>
                {g.icon}
              </span>
              <h3 className="text-xs font-bold tracking-wider text-ink uppercase">{g.title}</h3>
              <span className="text-xs font-bold text-muted tabular-nums">{g.rows.filter((r) => !r.missing).length}</span>
              <span className="ml-auto">
                <AddButton add={g.add} on={"form" in g.add && g.add.key === open} onPick={pick} />
              </span>
            </div>
            {g.rows.length ? (
              <ul className="divide-y divide-line">
                {g.rows.map((r) => (
                  <Row key={r.key} row={r} on={r.key === open} onPick={pick} />
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-muted">{g.empty}</p>
            )}
          </section>
        ))}
      </div>
      <div ref={readerRef} className="min-w-0 scroll-mt-4 p-5">
        {rows.map((r) => (
          <div key={r.key} hidden={r.key !== open} className="space-y-4">
            <Reader key={r.version} row={r} show={seen && r.key === open} />
          </div>
        ))}
        {forms.map((f) => (
          <section key={f.key} id={f.key} hidden={f.key !== open} aria-label={f.heading} className="scroll-mt-4">
            <h4 className="mb-4 text-base font-bold text-ink">{f.heading}</h4>
            {f.form}
          </section>
        ))}
        {open === null ? <p className="text-sm text-muted">Nothing here yet. Add a file or a link on the left.</p> : null}
      </div>
    </div>
  );
}

const addClass = "grid size-7 place-items-center rounded-md border border-line-2 bg-surface text-accent-text hover:border-accent [&_svg]:size-4";

function AddButton({ add, on, onPick }: { add: ArtifactGroup["add"]; on: boolean; onPick: (key: string) => void }) {
  return "href" in add ? (
    <Link href={add.href} title={add.title} aria-label={add.label} className={addClass}>
      <Plus aria-hidden />
    </Link>
  ) : (
    <button type="button" title={add.title} aria-label={add.label} aria-pressed={on} onClick={() => onPick(add.key)} className={`${addClass} ${on ? "border-accent" : ""}`}>
      <Plus aria-hidden />
    </button>
  );
}

function Row({ row, on, onPick }: { row: ArtifactRow; on: boolean; onPick: (key: string) => void }) {
  return (
    <li id={row.anchor} className={`flex scroll-mt-4 items-center gap-2 border-l-4 pr-3 ${on ? "border-l-accent bg-accent/10" : "border-l-transparent hover:bg-surface-2"}`}>
      <button type="button" title={`Open ${row.title} beside the list`} aria-current={on} onClick={() => onPick(row.key)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left">
        <span className={`grid size-8 shrink-0 place-items-center rounded-md border border-line bg-surface [&_svg]:size-4 ${row.missing ? "text-muted" : "text-accent-text"}`} aria-hidden>
          {row.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm font-bold ${row.missing ? "text-muted" : "text-ink"}`}>{row.title}</span>
          <span className="block truncate text-xs text-muted">{row.meta}</span>
        </span>
        {row.chips.filter((c) => !c.openOnly).map((c) => (
          <span key={c.label} title={c.title} className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${CHIP_TONE[c.tone]}`}>
            {c.label}
          </span>
        ))}
        {row.type ? (
          <span className={`w-13 shrink-0 rounded px-1 py-0.5 text-center text-[11px] font-extrabold tracking-wide ${TYPE_TONE[row.type.tone]}`}>{row.type.label}</span>
        ) : null}
      </button>
      {row.links?.map((l) => (
        <Link key={l.label} href={l.href} title={l.title} className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-accent-text hover:underline [&_svg]:size-3.5">
          {l.icon}
          {l.label}
        </Link>
      ))}
    </li>
  );
}

function Reader({ row, show }: { row: ArtifactRow; show: boolean }) {
  const [panel, setPanel] = useState<"change" | "remove" | null>(null);
  const { change, remove } = row;
  const toggle = (which: "change" | "remove") => setPanel(panel === which ? null : which);
  const actions = (
    <>
      {row.actions}
      {change ? (
        <button type="button" title={change.title} aria-expanded={panel === "change"} onClick={() => toggle("change")} className={buttonClass("secondary")}>
          {change.label === "Edit" ? <Pencil /> : <RefreshCw />}
          {change.label}
        </button>
      ) : null}
      {remove ? (
        <button type="button" title={remove.title} aria-expanded={panel === "remove"} onClick={() => toggle("remove")} className={buttonClass("danger")}>
          <Trash2 />
          {remove.label ?? "Delete"}
        </button>
      ) : null}
    </>
  );
  // Both stay in the page while closed, so what you typed is kept.
  const panels = [
    { key: "change", content: change?.panel },
    { key: "remove", content: remove?.panel },
  ].map((x) =>
    x.content ? (
      <div key={x.key} hidden={panel !== x.key} className={`rounded-lg border bg-surface-2 p-4 ${x.key === "remove" ? "border-danger" : "border-accent"}`}>
        {x.content}
      </div>
    ) : null,
  );
  const details = (
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
      {row.meta}
      {row.chips.map((c) => {
        const look = `rounded-full px-2 py-0.5 text-[11px] font-bold ${CHIP_TONE[c.tone]}`;
        return c.href ? (
          <Link key={c.label} href={c.href} className={`${look} hover:underline`}>
            {c.title ?? c.label}
          </Link>
        ) : (
          <span key={c.label} className={look}>
            {c.title ?? c.label}
          </span>
        );
      })}
    </p>
  );
  return (
    <>
      {details}
      {row.lead}
      {row.doc ? (
        show ? (
          <DocumentReader doc={row.doc} actions={actions} below={panels} />
        ) : null
      ) : (
        <section aria-label={row.title}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h4 className="min-w-48 flex-1 text-sm font-bold text-ink">{row.title}</h4>
            {actions}
          </div>
          <div className="space-y-4">
            {panels}
            {row.body}
          </div>
        </section>
      )}
      {row.forms}
    </>
  );
}

/** The card bar's Add menu: each choice opens its form beside the list, or its own page. */
export function AddArtifactMenu({ choices }: { choices: readonly { href: string; label: string; title: string; icon: ReactNode }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => ref.current?.removeAttribute("open");
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  return (
    // The card clips what sticks out of it, so a folded card opens to show the menu.
    <details ref={ref} className="relative" onToggle={(e) => e.currentTarget.open && e.currentTarget.dispatchEvent(new Event(FOLD_OPEN_EVENT, { bubbles: true }))}>
      <summary
        title="Add a file, a link, a transcript or a cheat sheet to this job"
        className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-bold text-on-accent hover:brightness-110 [&_svg]:size-4 [&::-webkit-details-marker]:hidden"
      >
        <Plus aria-hidden />
        Add
        <ChevronDown aria-hidden />
      </summary>
      {/* The title bar's own surface color is see-through, so the menu takes the solid navy, which suits every bar style. */}
      <ul className="absolute right-0 z-20 mt-1.5 w-60 rounded-lg border border-navy-line bg-navy-2 p-1.5 text-sm shadow-lg">
        {choices.map((c) => (
          <li key={c.href}>
            <a href={c.href} title={c.title} onClick={close} className="flex items-center gap-2.5 rounded-md px-3 py-2 font-semibold text-on-brand hover:bg-white/10 [&_svg]:size-4 [&_svg]:text-teal">
              {c.icon}
              {c.label}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
