"use client";

import { ChevronDown, ChevronsDownUp, ChevronsUpDown, Eye, FileText, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition, type MouseEvent } from "react";
import { PlainMarkdown } from "./plain-markdown";
import { sectionKeys } from "@/lib/research/brief-picks";
import { briefSections, matchSections, type BriefSection } from "@/lib/research/brief-sections";

/** Research added to a brief later, shown as more sections with a note of when. */
export interface BriefAddition {
  id: string;
  markdown: string;
  /** Such as "Added 17 Dec". */
  note: string;
}

/** Where one job uses each section: the keys it leaves out, and the action that saves a switch. */
export interface BriefUses {
  claudeOff: readonly string[];
  sheetOff: readonly string[];
  set: (use: "claude" | "sheet", key: string, on: boolean) => Promise<void>;
}

const HIGHLIGHT = "brief-search";

/** One switch on a section's title row. It saves as it is flipped. */
function UseSwitch({ label, hint, icon, on, onChange }: { label: string; hint: string; icon: React.ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label
      title={hint}
      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold transition-colors ${
        on ? "border-accent bg-accent/10 text-accent-text" : "border-line-2 text-muted line-through decoration-muted/60"
      }`}
    >
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.currentTarget.checked)} className="sr-only" />
      <span className="[&_svg]:size-3" aria-hidden>
        {icon}
      </span>
      {label}
    </label>
  );
}

/** The two switches of one section, shown at once and saved in the background. */
function UseSwitches({ uses, sectionKey, title }: { uses: BriefUses; sectionKey: string; title: string }) {
  const [claude, setClaude] = useState(!uses.claudeOff.includes(sectionKey));
  const [sheet, setSheet] = useState(!uses.sheetOff.includes(sectionKey));
  const [, start] = useTransition();
  return (
    <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      <UseSwitch
        label="The AI sees"
        hint={claude ? `"${title}" is sent to the AI with this job. Click to leave it out.` : `"${title}" is left out of what the AI sees for this job. Click to send it.`}
        icon={<Eye />}
        on={claude}
        onChange={(on) => {
          setClaude(on);
          start(() => uses.set("claude", sectionKey, on));
        }}
      />
      <UseSwitch
        label="Cheat sheets"
        hint={sheet ? `Cheat sheets for this job may draw on "${title}". Click to keep it out of them.` : `Cheat sheets for this job leave "${title}" alone. Click to let them use it.`}
        icon={<FileText />}
        on={sheet}
        onChange={(on) => {
          setSheet(on);
          start(() => uses.set("sheet", sectionKey, on));
        }}
      />
    </span>
  );
}

/** Marks every match of `needle` inside `root` with the CSS Custom Highlight API, where the browser has it. */
function highlight(root: HTMLElement | null, needle: string): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  CSS.highlights.delete(HIGHLIGHT);
  if (!root || !needle) return;
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lower = needle.toLowerCase();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? "").toLowerCase();
    for (let at = text.indexOf(lower); at >= 0; at = text.indexOf(lower, at + lower.length)) {
      const range = new Range();
      range.setStart(node, at);
      range.setEnd(node, at + lower.length);
      ranges.push(range);
    }
  }
  if (ranges.length) CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
}

/**
 * A research brief as folding sections: links to every section on top, the
 * first section open and the rest folded. Following a link opens its section.
 * Research added later follows as more sections. With `searchable`, a search
 * box keeps only the sections that mention the words, open, with the words
 * marked.
 */
export function BriefSections({
  markdown,
  prefix = "brief",
  additions = [],
  searchable = false,
  uses,
}: {
  markdown: string;
  prefix?: string;
  additions?: readonly BriefAddition[];
  searchable?: boolean;
  /** With this, every section carries two switches for one job: sent to Claude, and used by its cheat sheets. */
  uses?: BriefUses;
}) {
  const { intro, sections } = useMemo(() => {
    const own = briefSections(markdown, prefix);
    const added = additions.flatMap((a, i): (BriefSection & { note?: string })[] =>
      briefSections(a.markdown, `${prefix}-added-${i + 1}`).sections.map((s) => ({ ...s, note: a.note })),
    );
    const all = [...own.sections, ...added] as (BriefSection & { note?: string })[];
    // The same keys the job's settings use (see research/brief-picks.ts).
    const keys = sectionKeys(all.map((s) => s.title));
    return { intro: own.intro, sections: all.map((s, i) => ({ ...s, key: keys[i] as string })) };
  }, [markdown, prefix, additions]);
  const first = sections[0]?.id;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(first ? [first] : []));
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const needle = query.trim();
  const searching = needle.length >= 2;
  const matches = useMemo(() => (searching ? matchSections(sections, needle) : null), [sections, needle, searching]);

  // A link from elsewhere (…#brief-recent-news) opens that section.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (sections.some((s) => s.id === id)) {
      setOpen((prev) => new Set(prev).add(id));
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
    }
    // Only on first load: later hash changes come from the links below.
  }, []);

  useEffect(() => {
    highlight(listRef.current, searching ? needle : "");
    return () => highlight(null, "");
  }, [needle, searching, open]);

  if (sections.length === 0) return <PlainMarkdown markdown={markdown} />;

  const toggle = (id: string, isOpen: boolean) =>
    setOpen((prev) => {
      if (prev.has(id) === isOpen) return prev;
      const next = new Set(prev);
      if (isOpen) next.add(id);
      else next.delete(id);
      return next;
    });

  const jump = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    toggle(id, true);
    history.replaceState(null, "", `#${id}`);
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const allOpen = open.size === sections.length;
  const shown = matches ? sections.filter((s) => matches.has(s.id)) : sections;
  const hits = matches ? [...matches.values()].reduce((a, b) => a + b, 0) : 0;

  return (
    <div>
      {searchable ? (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <label className="relative block w-full max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search this brief, such as layoffs or Salesforce"
              aria-label="Search this brief"
              title="Shows only the sections that mention what you type, with the words marked"
              className="h-9 w-full rounded-lg border border-line bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </label>
          {searching ? (
            <>
              <span className="text-sm text-muted" role="status">
                {hits === 0 ? "No matches" : `${hits} ${hits === 1 ? "match" : "matches"} in ${shown.length} ${shown.length === 1 ? "section" : "sections"}`}
              </span>
              <button
                type="button"
                title="Clear the search and show every section"
                onClick={() => setQuery("")}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-accent-text hover:underline"
              >
                <X className="size-3.5" aria-hidden />
                Clear
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      <nav aria-label="Sections of the research brief" className="mb-4 flex flex-wrap items-center gap-2">
        {shown.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            title={`Open and go to ${s.title}`}
            onClick={(e) => jump(e, s.id)}
            className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
              matches || open.has(s.id) ? "border-accent bg-accent/10 text-accent-text" : "border-line text-text hover:border-accent hover:text-accent-text"
            } ${s.note ? "border-dashed" : ""}`}
          >
            {s.title}
          </a>
        ))}
        {matches ? null : (
          <button
            type="button"
            title={allOpen ? "Fold every section" : "Open every section"}
            onClick={() => setOpen(allOpen ? new Set() : new Set(sections.map((s) => s.id)))}
            className="ml-auto inline-flex items-center gap-1.5 text-xs font-bold text-accent-text hover:underline"
          >
            {allOpen ? <ChevronsDownUp className="size-3.5" aria-hidden /> : <ChevronsUpDown className="size-3.5" aria-hidden />}
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        )}
      </nav>
      {intro && !matches ? (
        <div className="mb-3">
          <PlainMarkdown markdown={intro} />
        </div>
      ) : null}
      {matches && shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-2 p-6 text-center text-sm text-muted">
          Nothing in this brief mentions &ldquo;{needle}&rdquo;. Use Dig deeper below to research it.
        </p>
      ) : (
        <div ref={listRef} className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {shown.map((s) => (
            <details
              key={s.id}
              id={s.id}
              open={matches ? true : open.has(s.id)}
              onToggle={(e) => {
                if (!matches) toggle(s.id, e.currentTarget.open);
              }}
              className="group/brief"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 bg-surface-2/60 px-4 py-3 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted transition-transform group-open/brief:rotate-0" aria-hidden />
                <h3 className="text-base font-bold text-ink">{s.title}</h3>
                {s.note ? <span className="rounded-full border border-dashed border-accent px-2 py-0.5 text-[11px] font-bold text-accent-text">{s.note}</span> : null}
                {uses && !/^sources?$/i.test(s.title.trim()) ? <UseSwitches uses={uses} sectionKey={s.key} title={s.title} /> : null}
              </summary>
              <div className="px-4 pt-1 pb-4">{s.body ? <PlainMarkdown markdown={s.body} /> : <p className="text-sm text-muted">Nothing in this section.</p>}</div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
