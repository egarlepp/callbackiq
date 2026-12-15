"use client";

import { ChevronDown, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import { PlainMarkdown } from "./plain-markdown";
import { briefSections } from "@/lib/research/brief-sections";

/**
 * A research brief as folding sections: links to every section on top, the
 * first section open and the rest folded. Following a link opens its section.
 */
export function BriefSections({ markdown, prefix = "brief" }: { markdown: string; prefix?: string }) {
  const { intro, sections } = briefSections(markdown, prefix);
  const first = sections[0]?.id;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(first ? [first] : []));

  // A link from elsewhere (…#brief-recent-news) opens that section.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (sections.some((s) => s.id === id)) {
      setOpen((prev) => new Set(prev).add(id));
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
    }
    // Only on first load: later hash changes come from the links below.
  }, []);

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

  return (
    <div>
      <nav aria-label="Sections of the research brief" className="mb-4 flex flex-wrap items-center gap-2">
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            title={`Open and go to ${s.title}`}
            onClick={(e) => jump(e, s.id)}
            className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
              open.has(s.id) ? "border-accent bg-accent/10 text-accent-text" : "border-line text-text hover:border-accent hover:text-accent-text"
            }`}
          >
            {s.title}
          </a>
        ))}
        <button
          type="button"
          title={allOpen ? "Fold every section" : "Open every section"}
          onClick={() => setOpen(allOpen ? new Set() : new Set(sections.map((s) => s.id)))}
          className="ml-auto inline-flex items-center gap-1.5 text-xs font-bold text-accent-text hover:underline"
        >
          {allOpen ? <ChevronsDownUp className="size-3.5" aria-hidden /> : <ChevronsUpDown className="size-3.5" aria-hidden />}
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
      </nav>
      {intro ? (
        <div className="mb-3">
          <PlainMarkdown markdown={intro} />
        </div>
      ) : null}
      <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
        {sections.map((s) => (
          <details
            key={s.id}
            id={s.id}
            open={open.has(s.id)}
            onToggle={(e) => toggle(s.id, e.currentTarget.open)}
            className="group/brief"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 bg-surface-2/60 px-4 py-3 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted transition-transform group-open/brief:rotate-0" aria-hidden />
              <h3 className="text-base font-bold text-ink">{s.title}</h3>
            </summary>
            <div className="px-4 pt-1 pb-4">{s.body ? <PlainMarkdown markdown={s.body} /> : <p className="text-sm text-muted">Nothing in this section.</p>}</div>
          </details>
        ))}
      </div>
    </div>
  );
}
