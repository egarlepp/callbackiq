"use client";

import { AlertTriangle, Clock, ExternalLink, MessageSquare, NotebookPen, Pause, Play, RotateCcw, Search, Star, StickyNote, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import type { ResolvedPanel } from "@/lib/jobs/live-layout";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RunOfShowSegment } from "@/lib/db/schema";
import { currentSegment, timeline, totalMinutes } from "@/lib/jobs/run-of-show";

export interface LiveLine {
  label: string;
  text: string;
}

export interface LiveStory {
  key: string;
  question: string;
  answer: string | null;
  sourceLabel: string;
}

export type SaveNotesResult = { ok: true; at: string } | { ok: false; error: string };

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

const isTyping = (el: Element | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement | null)?.isContentEditable;

/**
 * The view to keep open during the call: a timer that follows the run of
 * show, then three columns of panels in the layout the user built (or the
 * suggested one): blocks of what the app knows, a story lookup over the likely
 * questions, questions to ask to tick off, and notes that save as you type.
 */
export function LiveCockpit({
  segments,
  columns,
  stories,
  ask,
  notes,
  saveNotes,
  onFirstStart,
  popOutHref,
}: {
  segments: RunOfShowSegment[];
  /** The panels of each of the three columns, top to bottom. */
  columns: ResolvedPanel[][];
  stories: LiveStory[];
  ask: string[];
  notes: string;
  saveNotes: (text: string) => Promise<SaveNotesResult>;
  /** Told once, when the timer first starts, so the interview records that the Live view was used. */
  onFirstStart?: () => Promise<void>;
  /** Shown inside the interview page: a link to open the same view on its own. */
  popOutHref?: string;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const startRef = useRef<number | null>(null);
  const toldRef = useRef(false);
  const baseRef = useRef(0);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(stories[0]?.key ?? null);
  const [asked, setAsked] = useState<Set<number>>(new Set());
  const [text, setText] = useState(notes);
  const [status, setStatus] = useState<string>(notes ? "Saved" : "");
  const searchRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      if (startRef.current !== null) setElapsed(baseRef.current + (Date.now() - startRef.current) / 1000);
    }, 500);
    return () => clearInterval(t);
  }, [running]);

  const toggle = useCallback(() => {
    if (running) {
      baseRef.current += startRef.current !== null ? (Date.now() - startRef.current) / 1000 : 0;
      startRef.current = null;
      setRunning(false);
    } else {
      startRef.current = Date.now();
      setRunning(true);
      if (!toldRef.current) {
        toldRef.current = true;
        onFirstStart?.().catch(() => {});
      }
    }
  }, [running, onFirstStart]);

  const reset = () => {
    startRef.current = running ? Date.now() : null;
    baseRef.current = 0;
    setElapsed(0);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(document.activeElement)) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        notesRef.current?.focus();
      } else if (e.key === " ") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const persist = useCallback(
    (value: string) => {
      setStatus("Saving…");
      saveNotes(value)
        .then((r) => setStatus(r.ok ? `Saved ${r.at}` : r.error))
        .catch(() => setStatus("Not saved. Check that the app is unlocked."));
    },
    [saveNotes],
  );

  const onNotes = (value: string) => {
    setText(value);
    setStatus("Unsaved");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => persist(value), 1200);
  };

  const stamp = () => {
    const prefix = text && !text.endsWith("\n") ? "\n" : "";
    onNotes(`${text}${prefix}${clock(elapsed)} `);
    notesRef.current?.focus();
  };

  const timed = useMemo(() => timeline(segments), [segments]);
  const total = totalMinutes(segments);
  const now = currentSegment(segments, elapsed);
  const over = elapsed / 60 > total;

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return stories;
    return stories.filter((s) => {
      const hay = `${s.question} ${s.answer ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [query, stories]);
  const story = matches.find((s) => s.key === picked) ?? matches[0] ?? null;

  const panel = "rounded-xl border border-navy-line bg-navy-2 p-4";
  const head = "flex items-center gap-2 text-xs font-extrabold tracking-widest text-teal uppercase [&_svg]:size-4";

  const tools: Record<"stories" | "ask" | "notes", ReactNode> = {
    stories: (
        <section key="tool:stories" className={`${panel} flex min-h-80 flex-col`}>
          <h2 className={head}>
            <Search aria-hidden />
            If they ask…
          </h2>
          <label htmlFor="story-search" className="sr-only">
            Find a story
          </label>
          <input
            id="story-search"
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a word: lost, conflict, hiring…  ( / )"
            className="mt-2 min-h-11 rounded-md border border-navy-trace bg-navy px-3 text-base text-white placeholder:text-[#8292A6] focus:border-teal focus:outline-none"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {matches.slice(0, 8).map((s) => (
              <button title="Show this question's notes"
                key={s.key}
                type="button"
                onClick={() => setPicked(s.key)}
                className={`max-w-full truncate rounded-full px-2.5 py-1 text-xs font-bold ${story?.key === s.key ? "bg-teal text-navy" : "border border-navy-trace text-on-brand"}`}
              >
                {s.question.length > 48 ? `${s.question.slice(0, 46)}…` : s.question}
              </button>
            ))}
          </div>
          {story ? (
            <div className="mt-3 border-t border-navy-line pt-3">
              <div className="text-base font-bold text-white">{story.question}</div>
              <div className="mt-0.5 text-xs">{story.sourceLabel}</div>
              <p className="mt-2 text-base leading-relaxed text-[#E6EEF5]">{story.answer ?? "No best answer saved for this one yet."}</p>
            </div>
          ) : (
            <p className="mt-3 text-sm">{stories.length ? "Nothing matches. Try another word." : "No likely questions yet for this interview."}</p>
          )}
        </section>
    ),
    ask: (
          <section key="tool:ask" className={panel}>
            <h2 className={head}>
              <MessageSquare aria-hidden />
              Questions to ask
            </h2>
            {ask.length ? (
              <ul className="mt-2 space-y-1.5 text-sm text-white">
                {ask.map((q, i) => (
                  <li key={i}>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={asked.has(i)}
                        onChange={() =>
                          setAsked((prev) => {
                            const next = new Set(prev);
                            if (next.has(i)) next.delete(i);
                            else next.add(i);
                            return next;
                          })
                        }
                        className="mt-0.5 size-4 accent-[var(--brand-accent)]"
                      />
                      <span className={asked.has(i) ? "text-[#8292A6] line-through" : ""}>{q}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm">Add questions to ask on the Before tab.</p>
            )}
          </section>
    ),
    notes: (
          <section key="tool:notes" className={`${panel} flex flex-col`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={head}>
                <NotebookPen aria-hidden />
                Notes
              </h2>
              <button title="Stamp the current time into your notes" type="button" onClick={stamp} className="rounded-md border border-navy-trace px-2 py-1 text-xs font-bold text-white">
                + Time
              </button>
            </div>
            <label htmlFor="live-notes" className="mt-1 text-xs">
              Saved to this interview as you type; shown with your debrief.
            </label>
            <textarea
              id="live-notes"
              ref={notesRef}
              value={text}
              onChange={(e) => onNotes(e.target.value)}
              onBlur={() => {
                if (saveTimer.current) {
                  clearTimeout(saveTimer.current);
                  saveTimer.current = null;
                  persist(text);
                }
              }}
              rows={9}
              maxLength={20000}
              className="mt-2 min-h-48 rounded-md border border-navy-trace bg-navy p-2.5 text-sm text-white focus:border-teal focus:outline-none"
            />
            <div className="mt-1 text-xs" role="status">
              {status}
            </div>
          </section>
    ),
  };

  const renderPanel = (p: ResolvedPanel): ReactNode => {
    if (p.kind === "tool") return tools[p.key];
    if (p.kind === "custom") {
      return (
        <section key={p.id} className={panel}>
          <h2 className={head}>
            <StickyNote aria-hidden />
            {p.title}
          </h2>
          <p className="mt-2 text-sm whitespace-pre-wrap text-[#E6EEF5]">{p.text}</p>
        </section>
      );
    }
    if (p.style === "lead") {
      return (
        <section key={p.id} className={panel}>
          <h2 className={head}>
            <UserRound aria-hidden />
            {p.title}
          </h2>
          <p className="mt-2 text-lg leading-snug font-semibold text-white">{p.lines.map((l) => l.text).join(" ") || "Add your 20-second intro on the cheat sheet, and it shows here."}</p>
        </section>
      );
    }
    if (!p.lines.length) return null;
    const risk = p.style === "risk";
    return (
      <section key={p.id} className={`${panel} ${risk ? "border-[#6B3A3A]" : ""}`}>
        <h2 className={`${head} ${risk ? "text-[#F0A0A0]" : ""}`}>
          {risk ? <AlertTriangle aria-hidden /> : <Star aria-hidden />}
          {p.title}
        </h2>
        <ul className="mt-2 space-y-2 text-sm">
          {p.lines.map((l, i) => (
            <li key={i}>
              {l.label ? <strong className="text-white">{l.label}. </strong> : null}
              {l.text}
            </li>
          ))}
        </ul>
      </section>
    );
  };

  return (
    <div className="space-y-3 rounded-2xl bg-navy p-4 text-on-brand sm:p-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-3">
          <Clock className="size-6 text-teal" aria-hidden />
          <div>
            <div className={`text-4xl leading-none font-extrabold ${over ? "text-[#F2C27A]" : "text-white"}`} aria-live="off">
              {clock(elapsed)}
            </div>
            <div className="text-xs">of {total}:00 · {timed[now]?.title}</div>
          </div>
        </div>
        <button title={running ? "Pause the timer" : elapsed ? "Resume the timer" : "Start the call timer"} type="button" onClick={toggle} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-teal px-4 text-sm font-bold text-navy">
          {running ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          {running ? "Pause" : elapsed ? "Resume" : "Start the call"}
        </button>
        <button title="Set the timer back to zero" type="button" onClick={reset} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-navy-trace px-3 text-sm font-semibold text-white">
          <RotateCcw className="size-4" aria-hidden />
          Reset
        </button>
        {popOutHref ? (
          <a href={popOutHref} target="_blank" rel="noopener" className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-md border border-navy-trace px-3 text-sm font-semibold text-white">
            <ExternalLink className="size-4" aria-hidden />
            Open in its own window
          </a>
        ) : null}
      </div>

      <ol className="flex gap-1 text-[11px] font-bold tracking-wide uppercase" aria-label="Run of show">
        {timed.map((s, i) => (
          <li
            key={i}
            style={{ flexGrow: s.minutes, flexBasis: 0 }}
            className={`min-w-0 truncate px-2 py-1.5 first:rounded-l-md last:rounded-r-md ${
              i === now ? "bg-teal text-navy" : i < now ? "bg-steel text-white" : "bg-navy-line"
            }`}
            title={`${s.title}, ${s.start} to ${s.end} min${s.land ? `: ${s.land}` : ""}`}
            aria-current={i === now ? "step" : undefined}
          >
            {s.title} {s.start}–{s.end}
          </li>
        ))}
      </ol>
      {timed[now]?.land ? (
        <p className="text-sm">
          <strong className="text-[#F2C27A]">Land now:</strong> <span className="text-white">{timed[now]?.land}</span>
        </p>
      ) : null}

      <div className="grid items-start gap-3 lg:grid-cols-[1.1fr_1.3fr_1fr]">
        {columns.map((col, c) => (
          <div key={c} className="space-y-3">
            {col.map((p) => renderPanel(p))}
          </div>
        ))}
      </div>
      <p className="text-xs">
        Keys: <kbd className="rounded border border-navy-trace px-1 text-white">Space</kbd> start or pause ·{" "}
        <kbd className="rounded border border-navy-trace px-1 text-white">/</kbd> find a story · <kbd className="rounded border border-navy-trace px-1 text-white">N</kbd> notes
      </p>
    </div>
  );
}
