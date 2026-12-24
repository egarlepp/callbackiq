"use client";

import {
  BookOpen,
  Briefcase,
  Building2,
  CalendarDays,
  FileText,
  Lightbulb,
  Link2,
  MessageCircleQuestion,
  MessageSquare,
  MessagesSquare,
  Mic,
  Newspaper,
  NotebookPen,
  Route,
  ScrollText,
  Search,
  BadgeCheck,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { SEARCH_GROUP_LABELS, SEARCH_KINDS, type SearchGroup, type SearchHit, type SearchKind, type SearchResults } from "@/lib/search/groups";
import { SEARCH_MAX, splitMarks } from "@/lib/search/query";

const KIND_ICON: Record<SearchKind, LucideIcon> = {
  person: UserRound,
  company: Building2,
  job: Briefcase,
  question: MessageCircleQuestion,
  ask: MessageSquare,
  story: BookOpen,
  fact: BadgeCheck,
  lesson: Lightbulb,
  interview: CalendarDays,
  round: Route,
  notes: NotebookPen,
  transcript: MessagesSquare,
  practice: Mic,
  sheet: ScrollText,
  file: FileText,
  link: Link2,
  research: Newspaper,
};

/** Wait this long after a key before searching. */
const TYPING_PAUSE_MS = 120;

type State = { status: "idle" } | { status: "error"; message: string } | { status: "done"; q: string; group: SearchGroup | null; results: SearchResults };

/** Marked text as elements, so nothing in a transcript or note is ever read as markup. */
function Marked({ text }: { text: string }) {
  return splitMarks(text).map((p, i) =>
    p.hit ? (
      <mark key={i} className="rounded-sm bg-accent/20 px-0.5 font-semibold text-ink">
        {p.text}
      </mark>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

const optionId = (index: number) => `search-hit-${index}`;

/**
 * One box that searches everything in the vault: the header's button and
 * Ctrl+K (Cmd+K on a Mac) open it. The words stay in memory until the vault
 * locks; they are never put in an address or stored in the browser.
 */
export function SearchEverywhere() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Enter was pressed before the results for these words arrived: open the best one when they do. */
  const openFirst = useRef<"here" | "tab" | null>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<SearchGroup | null>(null);
  const [state, setState] = useState<State>({ status: "idle" });
  const [active, setActive] = useState(0);
  const [shortcut, setShortcut] = useState("Ctrl K");

  const show = useCallback(() => {
    setOpen(true);
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    input.current?.focus();
    input.current?.select();
  }, []);
  const close = useCallback(() => dialog.current?.close(), []);
  const go = useCallback(
    (hit: SearchHit, where: "here" | "tab") => {
      if (where === "tab") {
        window.open(hit.href, "_blank", "noopener");
        return;
      }
      close();
      router.push(hit.href);
    },
    [close, router],
  );

  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut("⌘ K");
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [show]);

  // Searches a moment after the last key. Opening the box again repeats the search, so results are never from before an edit.
  useEffect(() => {
    if (!open) return;
    const text = q.trim();
    if (!text) {
      setState({ status: "idle" });
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q: text, ...(group ? { group } : {}) }),
          signal: abort.signal,
          cache: "no-store",
        });
        if (res.status === 401) {
          // The vault locked itself: the page's own check leads to the unlock screen.
          window.location.reload();
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const results = (await res.json()) as SearchResults;
        if (abort.signal.aborted) return;
        setState({ status: "done", q: text, group, results });
        setActive(0);
        const first = results.groups.find((g) => g.hits.length)?.hits[0];
        if (openFirst.current && first) go(first, openFirst.current);
        openFirst.current = null;
      } catch {
        if (!abort.signal.aborted) setState({ status: "error", message: "The search didn't go through. Check that the app is still running, then try again." });
      }
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [open, q, group, go]);

  const results = state.status === "done" ? state.results : null;
  const groups = results?.groups.filter((g) => g.hits.length) ?? [];
  const hits = groups.flatMap((g) => g.hits);

  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onInputKey = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const where = e.ctrlKey || e.metaKey ? "tab" : "here";
      const hit = hits[active];
      // Results still on screen for earlier words are not what Enter was meant for: wait for the new ones.
      if (state.status !== "done" || state.q !== q.trim() || state.group !== group) openFirst.current = q.trim() ? where : null;
      else if (hit) go(hit, where);
    }
  };

  const pick = (g: SearchGroup | null) => {
    setGroup(g);
    input.current?.focus();
  };

  const tab = (g: SearchGroup | null, label: string, count: number) => (
    <button
      key={g ?? "all"}
      type="button"
      aria-pressed={group === g}
      title={g ? `Show only ${label.toLowerCase()}` : "Show the best matches of every kind"}
      onClick={() => pick(g)}
      className={`rounded-full border px-2.5 py-1 text-xs font-bold whitespace-nowrap ${
        group === g ? "border-accent bg-accent/15 text-accent-text" : "border-line text-text hover:border-accent"
      }`}
    >
      {label} <span className="font-semibold text-muted">{count}</span>
    </button>
  );

  let index = -1;
  const row = (hit: SearchHit) => {
    index += 1;
    const i = index;
    const Icon = KIND_ICON[hit.kind];
    return (
      <Link
        key={hit.key}
        id={optionId(i)}
        role="option"
        aria-selected={i === active}
        tabIndex={-1}
        href={hit.href}
        prefetch={false}
        onClick={(e) => {
          if (!e.ctrlKey && !e.metaKey && !e.shiftKey) close();
        }}
        onMouseMove={() => {
          if (i !== active) setActive(i);
        }}
        className={`flex items-start gap-3 rounded-lg px-3 py-2 ${i === active ? "bg-surface-2 ring-1 ring-accent" : ""}`}
      >
        <Icon className="mt-0.5 size-[18px] shrink-0 text-accent-text" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-bold break-words text-ink">
            <Marked text={hit.title} />
          </span>
          <span className="block truncate text-xs text-muted">{[SEARCH_KINDS[hit.kind].label, hit.context].filter(Boolean).join(" · ")}</span>
          {hit.excerpt ? (
            <span className="mt-1 line-clamp-2 text-sm break-words text-text">
              {hit.label ? <span className="font-semibold text-ink">{hit.label}: </span> : null}
              <Marked text={hit.excerpt} />
            </span>
          ) : null}
        </span>
      </Link>
    );
  };

  return (
    <>
      <button
        type="button"
        title={`Search everything in the vault (${shortcut})`}
        aria-label="Search everything"
        aria-haspopup="dialog"
        onClick={show}
        className="flex h-10 min-w-10 items-center justify-center gap-2 rounded-md text-sm font-semibold text-white hover:bg-navy-line focus-visible:bg-navy-line focus-visible:outline-2 focus-visible:outline-teal 2xl:w-52 2xl:justify-start 2xl:border 2xl:border-navy-trace 2xl:bg-navy-2 2xl:px-3 2xl:text-on-brand-muted"
      >
        <Search className="size-5 shrink-0 2xl:size-4" aria-hidden />
        <span className="hidden 2xl:inline">Search</span>
        <kbd className="ml-auto hidden rounded border border-navy-trace px-1.5 font-sans text-[11px] 2xl:inline">{shortcut}</kbd>
      </button>
      <dialog
        ref={dialog}
        aria-label="Search everything"
        onClose={() => {
          openFirst.current = null;
          setOpen(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="fixed inset-x-0 top-[8vh] mx-auto mt-0 mb-0 max-h-[84vh] w-[min(94vw,46rem)] max-w-none flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/40 open:flex"
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Search className="size-5 shrink-0 text-muted" aria-hidden />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="search-results"
            aria-activedescendant={hits.length ? optionId(active) : undefined}
            aria-autocomplete="list"
            aria-label="Search everything"
            placeholder="Search people, questions, stories, notes and transcripts"
            value={q}
            maxLength={SEARCH_MAX}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              openFirst.current = null;
              setQ(e.target.value);
            }}
            onKeyDown={onInputKey}
            className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted"
          />
          <button type="button" title="Close the search (Esc)" aria-label="Close the search" onClick={close} className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {results && (results.total > 0 || group) ? (
          <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-2" role="group" aria-label="Kinds of result">
            {tab(null, "All", results.total)}
            {(Object.keys(SEARCH_GROUP_LABELS) as SearchGroup[]).flatMap((g) => {
              const total = results.groups.find((x) => x.group === g)?.total ?? 0;
              return total || group === g ? [tab(g, SEARCH_GROUP_LABELS[g], total)] : [];
            })}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {state.status === "idle" ? (
            <p className="px-3 py-6 text-sm text-muted">
              Type a name, a topic or a few words someone said. Every word has to match; other forms of a word count too.
            </p>
          ) : null}
          {state.status === "error" ? (
            <p role="alert" className="px-3 py-6 text-sm font-semibold text-ink">
              {state.message}
            </p>
          ) : null}
          {results && !hits.length ? (
            <p className="px-3 py-6 text-sm text-muted">
              {group && results.total ? `Nothing in ${SEARCH_GROUP_LABELS[group]}. All shows the other matches.` : "Nothing found. Try fewer words, or part of a word."}
            </p>
          ) : null}
          <div id="search-results" role="listbox" aria-label="Search results">
            {groups.map((g) => (
              <div key={g.group} role="group" aria-label={SEARCH_GROUP_LABELS[g.group]} className="mb-2 last:mb-0">
                <div className="flex items-center justify-between px-3 pt-1 pb-0.5">
                  <span className="text-[11px] font-bold tracking-[0.12em] text-muted uppercase">{SEARCH_GROUP_LABELS[g.group]}</span>
                  {!group && g.total > g.hits.length ? (
                    <button type="button" title={`Show only ${SEARCH_GROUP_LABELS[g.group].toLowerCase()}`} onClick={() => pick(g.group)} className="text-xs font-semibold text-accent-text hover:underline">
                      Show all {g.total}
                    </button>
                  ) : null}
                  {group && g.total > g.hits.length ? <span className="text-xs text-muted">First {g.hits.length} of {g.total}</span> : null}
                </div>
                {g.hits.map(row)}
              </div>
            ))}
          </div>
        </div>
        <p className="hidden border-t border-line px-4 py-2 text-xs text-muted sm:block">↑ ↓ to move, Enter to open, Ctrl Enter for a new tab, Esc to close</p>
        <span className="sr-only" role="status">
          {results ? `${results.total} ${results.total === 1 ? "result" : "results"}` : ""}
        </span>
      </dialog>
    </>
  );
}
