"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Clock,
  ListTree,
  Pencil,
  Replace,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Users,
  X,
  Flag,
  Play,
  Scissors,
  UserRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { buttonClass, inputClass } from "@/components/ui";
import {
  countMatches,
  deletePart,
  editPartText,
  findPattern,
  highlightRuns,
  nameEverywhere,
  nameOnePart,
  partCounts,
  partsFingerprint,
  replaceAll,
  type SpeakerState,
  confirmPart,
  reviewCount,
  splitPart,
  type ReviewMark,
} from "@/lib/ingest/speaker-edits";
import { renderSpeakers } from "@/lib/ingest/transcript-speakers";
import {
  formatClock,
  timeWindows,
  transcriptTimes,
  windowIndex,
  windowLabel,
} from "@/lib/ingest/transcript-times";
import { saveSpeakersAction } from "./speaker-actions";
import { TranscriptExport } from "./transcript-export";
import { KeepDetail } from "./keep-detail";
import { CANDIDATE_NAME } from "@/lib/ingest/transcript-speakers";

/** How many earlier versions "Undo last edit" can step back through. */
const HISTORY_LIMIT = 50;

type Editing = { index: number; what: "name" | "text" | "split" } | null;

/**
 * The transcript with a name at each turn. Click a name to change it: for
 * that part only, or for every part that speaker said. Click the words to fix
 * them, or find and replace a word throughout. The speaker pills filter the
 * transcript to those people's parts. Names come from the interview's panel
 * and the company's people, or can be typed.
 */
export function SpeakerEditor({
  docId,
  speakers,
  parts,
  names,
  actions,
  title,
  importedText,
  timesAction,
  sections,
  initialSection,
  initialPart,
  slotEndMs,
  clipUrl,
  people,
}: {
  docId: string;
  /** The source's title, for export file names. */
  title: string;
  /** The text exactly as imported, offered as an export. */
  importedText: string;
  speakers: readonly { id: string; name: string }[];
  parts: readonly { speaker: string; text: string; startMs?: number; review?: ReviewMark }[];
  /** Names offered in the box: you, the panel, then the company's people. */
  names: readonly string[];
  /** Buttons shown on the save row, after Save speakers (label again, undo labels). */
  actions?: ReactNode;
  /** Shown beside the note on estimated times: the button that reads the recording for real ones. */
  timesAction?: ReactNode;
  /** The sections the call was split into, in order, each with the part it starts at. */
  sections?: readonly { title: string; startPart: number }[];
  /** A section to show on its own when the page opens (a link from the run of show). */
  initialSection?: number;
  /** A part to bring into view and outline (a link from Search everywhere). */
  initialPart?: number;
  /** When the call was planned to end (the run of show's total), in ms. Parts after it are marked over time. */
  slotEndMs?: number | null;
  /** Where to fetch a few seconds of the recording (add ?at=ms), when there is one and the parts have real times. */
  clipUrl?: string | null;
  /** The company's people, for keeping what someone said about themselves on their card. */
  people?: readonly { id: string; name: string }[];
}) {
  const router = useRouter();
  const listId = useId();
  const [loaded] = useState(() => partsFingerprint(parts));
  const [timing] = useState(() => transcriptTimes(parts));
  const [state, setState] = useState<SpeakerState>(() => ({
    speakers: [...speakers],
    assign: parts.map((p) => p.speaker),
    texts: parts.map((p) => p.text),
    times: timing.startMs,
    ...(parts.some((p) => p.review) ? { reviews: parts.map((p) => p.review ?? null) } : {}),
    ...(sections?.length
      ? {
          sections: parts.map((_, i) =>
            sections.reduce((at, s, k) => (s.startPart <= i ? k : at), 0),
          ),
        }
      : {}),
  }));
  /** Sections picked; empty shows the whole call. */
  const [inSection, setInSection] = useState<ReadonlySet<number>>(
    () =>
      new Set(
        initialSection !== undefined &&
          sections &&
          initialSection >= 0 &&
          initialSection < sections.length
          ? [initialSection]
          : [],
      ),
  );
  const sectionFiltering = inSection.size > 0;
  /** Headings folded shut, by group (time window and section). */
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const sectionOf = (i: number) => state.sections?.[i] ?? 0;
  /** Time windows picked; empty shows every time. */
  const [when, setWhen] = useState<ReadonlySet<number>>(() => new Set());
  /** Show only the parts marked to check. */
  const [onlyCheck, setOnlyCheck] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const [history, setHistory] = useState<SpeakerState[]>([]);
  const [editing, setEditing] = useState<Editing>(null);
  const [draft, setDraft] = useState("");
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const [find, setFind] = useState("");
  const [replaceWith, setReplaceWith] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [onlyMatches, setOnlyMatches] = useState(true);
  /** Which matching part the previous/next buttons are on. */
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  /** Names offered when changing a speaker: the transcript's own speakers, you, the panel and the company's people. */
  const choices = useMemo(() => {
    const seen = new Set<string>();
    return [...names, ...state.speakers.map((sp) => sp.name)].filter((n) => {
      const key = n.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [names, state.speakers]);
  const nameOf = (id: string) =>
    state.speakers.find((s) => s.id === id)?.name ?? "Unknown speaker";
  const counts = partCounts(state);
  const total = state.assign.length;
  const dirty = history.length > 0;
  const filtering = shown.size > 0;

  const times = state.times ?? [];
  const windows = useMemo(
    () => timeWindows(Math.max(0, ...(state.times ?? [0]))),
    [state.times],
  );
  const windowOf = (i: number) => windowIndex(times[i] ?? 0, windows);
  const overtime = (ms: number) =>
    typeof slotEndMs === "number" && slotEndMs > 0 && ms >= slotEndMs;
  const overtimeWindows = windows.some((w) => overtime(w.toMs - 1));
  const windowCounts = new Map<number, number>();
  state.assign.forEach((id, i) => {
    if (filtering && !shown.has(id)) return;
    const w = windowOf(i);
    windowCounts.set(w, (windowCounts.get(w) ?? 0) + 1);
  });
  const timeFiltering = when.size > 0;
  const about = timing.exact ? "" : "about ";
  const toggleSection = (k: number) =>
    setInSection((s) => {
      const next = new Set(s);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const toggleWindow = (w: number) =>
    setWhen((s) => {
      const next = new Set(s);
      if (next.has(w)) next.delete(w);
      else next.add(w);
      return next;
    });

  const pattern = useMemo(
    () => findPattern(find, { matchCase, wholeWord }),
    [find, matchCase, wholeWord],
  );
  /** Parts the speaker filter lets through. */
  const inFilter = useMemo(() => {
    const out = new Set<number>();
    state.assign.forEach((id, i) => {
      if (
        (!filtering || shown.has(id)) &&
        (!timeFiltering ||
          when.has(windowIndex(state.times?.[i] ?? 0, windows))) &&
        (!sectionFiltering || inSection.has(state.sections?.[i] ?? 0)) &&
        (!onlyCheck || Boolean(state.reviews?.[i]))
      )
        out.add(i);
    });
    return out;
  }, [
    onlyCheck,
    state.reviews,
    state.assign,
    state.times,
    shown,
    filtering,
    when,
    timeFiltering,
    windows,
    state.sections,
    inSection,
    sectionFiltering,
  ]);
  const found = countMatches(state.texts, pattern, inFilter);
  const visible = state.assign
    .map((_, i) => i)
    .filter(
      (i) =>
        inFilter.has(i) &&
        (!onlyMatches ||
          !pattern ||
          (state.texts[i]?.match(pattern)?.length ?? 0) > 0),
    );
  const visibleSet = new Set(visible);
  /** Parts shown that hold a match, in order: what previous/next step through. */
  const matchParts = pattern
    ? visible.filter((i) => (state.texts[i]?.match(pattern)?.length ?? 0) > 0)
    : [];
  const current = matchParts.length
    ? matchParts[Math.min(at, matchParts.length - 1)]
    : undefined;
  /** The group a part sits under: its time window and, once split, its section. Headings fold by group. */
  const groupOf = (i: number) => `${windowOf(i)}:${sectionOf(i)}`;
  const groupCounts = new Map<string, number>();
  for (const i of visible)
    groupCounts.set(groupOf(i), (groupCounts.get(groupOf(i)) ?? 0) + 1);
  /** Every heading in view is folded shut, so the one toggle opens them all. */
  const allFolded =
    groupCounts.size > 0 &&
    [...groupCounts.keys()].every((k) => folded.has(k));
  const toggleFold = (key: string) =>
    setFolded((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const goTo = (n: number) => {
    if (!matchParts.length) return;
    const next = (n + matchParts.length) % matchParts.length;
    setAt(next);
    const index = matchParts[next];
    if (index !== undefined && folded.has(groupOf(index))) {
      const key = groupOf(index);
      setFolded((s) => new Set([...s].filter((k) => k !== key)));
    }
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-part="${index}"]`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  };

  // A search result opens the page on the part that matched.
  useEffect(() => {
    if (initialPart === undefined) return;
    const frame = requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-part="${initialPart}"]`)
        ?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [initialPart]);

  const apply = (next: SpeakerState) => {
    if (next === state) {
      setEditing(null);
      return;
    }
    setHistory((h) => [...h.slice(-(HISTORY_LIMIT - 1)), state]);
    setState(next);
    setEditing(null);
    setError(null);
    setNotice(null);
    // Pills of speakers merged away stop filtering.
    setShown((s) => {
      const ids = new Set(next.speakers.map((sp) => sp.id));
      const kept = new Set([...s].filter((id) => ids.has(id)));
      return kept.size === s.size ? s : kept;
    });
  };
  const undoLast = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((h) => h.slice(0, -1));
    setState(previous);
    setEditing(null);
    setNotice(null);
  };
  const openName = (index: number) => {
    setEditing({ index, what: "name" });
    setDraft(nameOf(state.assign[index] ?? ""));
  };
  const openText = (index: number) => {
    setEditing({ index, what: "text" });
    setDraft(state.texts[index] ?? "");
  };
  const toCheck = reviewCount(state);
  /** Plays a few seconds of the recording from just before a part starts. */
  const play = (index: number) => {
    if (!clipUrl) return;
    player.current?.pause();
    const audio = new Audio(`${clipUrl}?at=${Math.round(times[index] ?? 0)}`);
    player.current = audio;
    audio.play().catch(() => setError("The clip could not be played. Check that ffmpeg is installed (Settings, Speech)."));
  };
  const toggleSpeaker = (id: string) =>
    setShown((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const runReplace = () => {
    const { state: next, count } = replaceAll(
      state,
      pattern,
      replaceWith,
      inFilter,
    );
    if (!count) return;
    apply(next);
    setNotice(
      `Replaced ${count} ${count === 1 ? "match" : "matches"}. Save speakers to keep the change.`,
    );
  };
  /** One line per turn: its start time, the speaker, then what they said. */
  const withTimes = () => {
    const turns: string[] = [];
    state.assign.forEach((id, i) => {
      const text = state.texts[i] ?? "";
      if (i > 0 && state.assign[i - 1] === id) {
        turns[turns.length - 1] += ` ${text}`;
        return;
      }
      turns.push(
        `[${about}${formatClock(times[i] ?? 0)}] ${nameOf(id)}: ${text}`,
      );
    });
    return turns.join("\n\n");
  };
  const save = () =>
    startSaving(async () => {
      const result = await saveSpeakersAction(docId, {
        speakers: state.speakers,
        assign: state.assign,
        texts: state.texts,
        loaded,
        ...(state.reviews ? { reviews: state.reviews.map((r) => r ?? null) } : {}),
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setHistory([]);
      setNotice(null);
      // The page says how many words went on the word-fix list; the editor starts over with the saved parts.
      if (result.learned) router.replace(`/sources/${docId}?learned=${result.learned}#speakers`);
      else router.refresh();
    });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <ul
          className="flex flex-wrap gap-2 text-sm"
          aria-label="Show parts by speaker"
        >
          <li>
            <SpeakerPill
              active={!filtering}
              title="Show every part"
              onClick={() => setShown(new Set())}
            >
              <span className="font-semibold">Everyone</span>{" "}
              <span className="opacity-80">
                {total} {total === 1 ? "part" : "parts"}
              </span>
            </SpeakerPill>
          </li>
          {toCheck > 0 || onlyCheck ? (
            <li>
              <SpeakerPill
                active={onlyCheck}
                title={
                  onlyCheck
                    ? "Show every part again"
                    : "Show only the parts the recording couldn't settle, to check them one by one"
                }
                onClick={() => setOnlyCheck((on) => !on)}
              >
                <Flag className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
                <span className="font-semibold">To check</span>{" "}
                <span className="opacity-80">{toCheck}</span>
              </SpeakerPill>
            </li>
          ) : null}
          {state.speakers.map((s) => {
            const on = shown.has(s.id);
            const n = counts.get(s.id) ?? 0;
            return (
              <li key={s.id}>
                <SpeakerPill
                  active={on}
                  title={
                    on
                      ? `Stop showing only ${s.name}'s parts`
                      : `Show only ${s.name}'s parts (click more names to add them)`
                  }
                  onClick={() => toggleSpeaker(s.id)}
                >
                  <span className="font-semibold">{s.name}</span>{" "}
                  <span className="opacity-80">
                    {n} {n === 1 ? "part" : "parts"}
                  </span>
                </SpeakerPill>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={allFolded}
            aria-label={allFolded ? "Expand all" : "Collapse all"}
            title={
              allFolded
                ? "Expand all: open every heading in the transcript"
                : "Collapse all: fold every heading shut, so you see only the times and sections"
            }
            disabled={groupCounts.size === 0}
            onClick={() =>
              setFolded(allFolded ? new Set() : new Set(groupCounts.keys()))
            }
            className={buttonClass("secondary", "size-10 !px-0")}
          >
            {allFolded ? (
              <ChevronsUpDown aria-hidden />
            ) : (
              <ChevronsDownUp aria-hidden />
            )}
          </button>
          <TranscriptExport
          title={title}
          versions={[
            {
              label: dirty
                ? "With speaker names (as shown, unsaved edits included)"
                : "With speaker names",
              suffix: "speakers",
              text: renderSpeakers({
                speakers: state.speakers,
                parts: state.assign.map((speaker, i) => ({
                  speaker,
                  text: state.texts[i] ?? "",
                })),
                labeledBy: "manual",
              }),
            },
            {
              label: timing.exact
                ? "With times and speaker names"
                : "With estimated times and speaker names",
              suffix: "times",
              text: withTimes(),
            },
            {
              label: "Text only, no names",
              suffix: "text",
              text: state.texts.join("\n\n"),
            },
            {
              label: "As imported (original)",
              suffix: "original",
              text: importedText,
            },
          ]}
        />
        </div>
      </div>

      <div
        className="mb-3 rounded-xl border border-line bg-surface-2 p-3 text-sm"
        aria-label="Show parts by time or section"
        role="group"
      >
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Clock className="size-4" aria-hidden />
            When it was said
          </span>
          <span className="text-xs text-muted">
            {timing.exact
              ? `Times from the recording, in ${windows[0] && windows[0].toMs - windows[0].fromMs > 5 * 60_000 ? "10" : "5"}-minute steps. Pick one or more to narrow the transcript.`
              : "Times are estimated from the word count (about 150 words a minute), so they drift as the interview goes on."}
          </span>
          {timesAction}
          {overtimeWindows ? (
            <span className="rounded bg-product-soft px-1.5 py-0.5 text-xs font-bold text-product">
              Amber: past the end of the call's slot (
              {Math.round((slotEndMs ?? 0) / 60_000)} min)
            </span>
          ) : null}
        </div>
        <ul className="flex flex-wrap gap-1.5">
          <li>
            <SpeakerPill
              active={!timeFiltering}
              title="Show parts from any time"
              onClick={() => setWhen(new Set())}
            >
              <span className="text-xs font-semibold">Any time</span>
            </SpeakerPill>
          </li>
          {windows.map((w, k) => {
            const n = windowCounts.get(k) ?? 0;
            const on = when.has(k);
            const late = overtime(w.toMs - 1);
            return (
              <li key={k}>
                <SpeakerPill
                  active={on}
                  title={
                    on
                      ? `Stop narrowing to ${about}${windowLabel(w)}`
                      : `Show only parts from ${about}${windowLabel(w)} in (click more to add them)`
                  }
                  onClick={() => toggleWindow(k)}
                  disabled={!n && !on}
                  late={late}
                >
                  <span className="text-xs font-semibold tabular-nums">
                    {windowLabel(w)}
                  </span>{" "}
                  <span className="text-xs opacity-80">{n}</span>
                </SpeakerPill>
              </li>
            );
          })}
        </ul>
        {sections?.length ? (
          <>
            <div className="mt-3 mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
                <ListTree className="size-4" aria-hidden />
                Part of the call
              </span>
              <span className="text-xs text-muted">
                The sections the AI found, as in How the call went below.
              </span>
            </div>
            <ul
              className="flex flex-wrap gap-1.5"
              aria-label="Show parts by section of the call"
            >
              <li>
                <SpeakerPill
                  active={!sectionFiltering}
                  title="Show every section of the call"
                  onClick={() => setInSection(new Set())}
                >
                  <span className="text-xs font-semibold">Whole call</span>
                </SpeakerPill>
              </li>
              {sections.map((sec, k) => {
                const on = inSection.has(k);
                const n = (state.sections ?? []).filter((x) => x === k).length;
                return (
                  <li key={k}>
                    <SpeakerPill
                      active={on}
                      title={
                        on
                          ? `Stop narrowing to "${sec.title}"`
                          : `Show only the "${sec.title}" section (click more to add them)`
                      }
                      onClick={() => toggleSection(k)}
                      disabled={!n && !on}
                    >
                      <span className="text-xs font-semibold">
                        {k + 1}. {sec.title}
                      </span>{" "}
                      <span className="text-xs opacity-80">{n}</span>
                    </SpeakerPill>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </div>

      <div
        role="search"
        aria-label="Find and replace in the transcript"
        className="mb-3 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-2 p-3 text-sm"
      >
        <label className="flex min-w-56 flex-1 flex-col gap-1">
          <span className="text-xs font-semibold text-muted">Find</span>
          <span className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            />
            <input
              type="search"
              value={find}
              onChange={(e) => {
                setFind(e.target.value);
                setNotice(null);
                setAt(0);
                listRef.current?.scrollTo({ top: 0 });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  goTo(e.shiftKey ? at - 1 : at + 1);
                }
              }}
              placeholder="A word the transcript got wrong"
              maxLength={200}
              className={`${inputClass} pl-9`}
            />
          </span>
        </label>
        <label className="flex min-w-56 flex-1 flex-col gap-1">
          <span className="text-xs font-semibold text-muted">Replace with</span>
          <input
            value={replaceWith}
            onChange={(e) => setReplaceWith(e.target.value)}
            placeholder="The right word (leave empty to delete it)"
            maxLength={200}
            className={inputClass}
          />
        </label>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2">
          <label
            className="inline-flex items-center gap-1.5"
            title="Only match the same capital letters"
          >
            <input
              type="checkbox"
              checked={matchCase}
              onChange={(e) => setMatchCase(e.target.checked)}
            />
            Match case
          </label>
          <label
            className="inline-flex items-center gap-1.5"
            title="Only match whole words, not part of a longer word"
          >
            <input
              type="checkbox"
              checked={wholeWord}
              onChange={(e) => setWholeWord(e.target.checked)}
            />
            Whole words
          </label>
          <label
            className="inline-flex items-center gap-1.5"
            title="While finding, show only the parts that contain it. Untick to see the whole transcript with matches highlighted."
          >
            <input
              type="checkbox"
              checked={onlyMatches}
              onChange={(e) => {
                setOnlyMatches(e.target.checked);
                if (current !== undefined)
                  window.requestAnimationFrame(() =>
                    listRef.current
                      ?.querySelector(`[data-part="${current}"]`)
                      ?.scrollIntoView({ block: "center" }),
                  );
              }}
            />
            Only parts with matches
          </label>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Go to the previous part with a match (Shift+Enter in Find)"
            aria-label="Previous match"
            disabled={!matchParts.length}
            onClick={() => goTo(at - 1)}
            className={buttonClass("ghost")}
          >
            <ChevronUp aria-hidden />
          </button>
          <span
            className="min-w-16 text-center text-xs text-muted tabular-nums"
            aria-live="polite"
          >
            {matchParts.length
              ? `${Math.min(at, matchParts.length - 1) + 1} of ${matchParts.length}`
              : "0 of 0"}
          </span>
          <button
            type="button"
            title="Go to the next part with a match (Enter in Find)"
            aria-label="Next match"
            disabled={!matchParts.length}
            onClick={() => goTo(at + 1)}
            className={buttonClass("ghost")}
          >
            <ChevronDown aria-hidden />
          </button>
        </div>
        <button
          type="button"
          title={
            filtering
              ? "Replace every match in the parts shown (the speakers you picked) with the new text"
              : "Replace every match in the whole transcript with the new text"
          }
          disabled={!found.matches}
          onClick={runReplace}
          className={buttonClass("secondary")}
        >
          <Replace aria-hidden />
          {filtering ? "Replace in shown parts" : "Replace all"}
        </button>
        <p className="basis-full text-xs text-muted" aria-live="polite">
          {notice ??
            (pattern
              ? found.matches
                ? `${found.matches} ${found.matches === 1 ? "match" : "matches"} in ${found.parts} ${found.parts === 1 ? "part" : "parts"}${filtering ? " shown" : ""}.`
                : "No matches."
              : "Find a word or phrase to highlight it everywhere, then replace it in one go.")}
        </p>
      </div>

      {filtering ||
      timeFiltering ||
      sectionFiltering ||
      (onlyMatches && pattern) ? (
        <p className="mb-2 text-xs text-muted">
          Showing {visible.length} of {total} parts.
        </p>
      ) : null}
      <ol
        ref={listRef}
        className="max-h-[36rem] space-y-3 overflow-auto rounded-xl border border-line bg-surface p-4 text-sm"
      >
        {visible.length === 0 ? (
          <li className="text-muted">
            No parts to show. Change the filter above.
          </li>
        ) : null}
        {visible.map((i, v) => {
          const w = windowOf(i);
          const prev = visible[v - 1];
          const sec = sectionOf(i);
          const heading =
            prev === undefined ||
            windowOf(prev) !== w ||
            sectionOf(prev) !== sec
              ? windows[w]
              : null;
          const group = groupOf(i);
          const shut = folded.has(group);
          const id = state.assign[i] ?? "";
          const text = state.texts[i] ?? "";
          const continues =
            i > 0 && state.assign[i - 1] === id && visibleSet.has(i - 1);
          const name = nameOf(id);
          const isEditing = editing?.index === i;
          return (
            <Fragment key={i}>
              {heading ? (
                <li
                  className={`sticky -top-4 z-10 -mx-4 border-y border-line ${overtime(times[i] ?? 0) ? "bg-product-soft" : "bg-surface-2"}`}
                >
                  <button
                    type="button"
                    aria-expanded={!shut}
                    title={
                      shut
                        ? "Open this part of the transcript"
                        : "Fold this part of the transcript shut"
                    }
                    onClick={() => toggleFold(group)}
                    className="flex w-full items-center gap-2 px-4 py-1 text-left text-xs font-bold text-muted hover:text-ink"
                  >
                    {shut ? (
                      <ChevronRight className="size-3.5" aria-hidden />
                    ) : (
                      <ChevronDown className="size-3.5" aria-hidden />
                    )}
                    <Clock className="size-3.5" aria-hidden />
                    {about ? "About " : null}
                    {windowLabel(heading)}
                    {sections?.[sec] ? (
                      <span className="font-extrabold text-ink">
                        · {sec + 1}. {sections[sec]?.title}
                      </span>
                    ) : null}
                    {overtime(times[i] ?? 0) ? (
                      <span className="font-extrabold text-product">
                        · Over time
                      </span>
                    ) : null}
                    <span className="ml-auto font-semibold">
                      {groupCounts.get(group) ?? 0}{" "}
                      {groupCounts.get(group) === 1 ? "part" : "parts"}
                    </span>
                  </button>
                </li>
              ) : null}
              {shut ? null : (
                <li
                  data-part={i}
                  className={
                    i === (current ?? initialPart)
                      ? "-mx-2 rounded-lg px-2 py-1 ring-2 ring-accent"
                      : undefined
                  }
                >
                  {isEditing && editing.what === "name" ? (
                    <div className="mb-2 rounded-lg border border-accent bg-surface-2 p-3">
                      <label
                        className="text-xs font-semibold text-muted"
                        htmlFor={`${listId}-${i}`}
                      >
                        Who is speaking?
                      </label>
                      <input
                        id={`${listId}-${i}`}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        maxLength={120}
                        autoFocus
                        placeholder="Pick a name below or type one"
                        className={`${inputClass} mt-1`}
                      />
                      <ul
                        className="mt-2 flex flex-wrap gap-1.5"
                        aria-label="Names to pick from"
                      >
                        {choices.map((n) => {
                          const picked =
                            n.trim().toLowerCase() ===
                            draft.trim().toLowerCase();
                          return (
                            <li key={n}>
                              <button
                                type="button"
                                title={`Put ${n} in the box`}
                                aria-pressed={picked}
                                onClick={() => setDraft(n)}
                                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${picked ? "bg-accent text-on-accent" : "border border-line bg-surface text-ink hover:border-accent"}`}
                              >
                                {n}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          title={`Use this name for every part ${name} said`}
                          disabled={!draft.trim()}
                          onClick={() =>
                            apply(nameEverywhere(state, id, draft))
                          }
                          className={buttonClass("primary")}
                        >
                          <Users aria-hidden />
                          All {counts.get(id) ?? 0} parts by {name}
                        </button>
                        <button
                          type="button"
                          title="Use this name for this part only"
                          disabled={!draft.trim()}
                          onClick={() => apply(nameOnePart(state, i, draft))}
                          className={buttonClass("secondary")}
                        >
                          <Check aria-hidden />
                          This part only
                        </button>
                        <button
                          type="button"
                          title="Close without changing the name"
                          onClick={() => setEditing(null)}
                          className={buttonClass("ghost")}
                        >
                          <X aria-hidden />
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title={`Change who said this part (now ${name})`}
                      onClick={() => openName(i)}
                      className={
                        continues
                          ? "mb-0.5 inline-flex items-center gap-1 text-xs text-muted hover:text-accent-text"
                          : "mb-1 inline-flex items-center gap-1.5 font-bold text-ink hover:text-accent-text"
                      }
                    >
                      {continues ? `↳ ${name}` : name}
                      <Pencil className="size-3" aria-hidden />
                    </button>
                  )}
                  {isEditing && editing.what === "name" ? null : (
                    <span
                      className={`ml-2 text-xs tabular-nums ${overtime(times[i] ?? 0) ? "font-bold text-product" : "text-muted"}`}
                      title={
                        timing.exact
                          ? "When this part starts in the recording"
                          : "About when this part starts, estimated from the word count"
                      }
                    >
                      {about ? "~" : null}
                      {formatClock(times[i] ?? 0)}
                    </span>
                  )}
                  {isEditing || !state.reviews?.[i] ? null : (
                    <span className="ml-2 inline-flex flex-wrap items-center gap-1.5 align-middle">
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-product-soft px-2 py-0.5 text-xs font-semibold text-product"
                        title={
                          state.reviews[i] === "disagree"
                            ? "The recording and the AI disagree on who said this. Pick who said it, or keep it as it is."
                            : state.reviews[i] === "voice"
                              ? "The voice sounds like one person but the loudness says the other (often a quiet reply). Play it, then pick who said it."
                              : "The recording couldn't tell who said this. Pick who said it, or keep it as it is."
                        }
                      >
                        <Flag className="size-3" aria-hidden />
                        Check
                      </span>
                      {clipUrl ? (
                        <button
                          type="button"
                          title="Play a few seconds of the recording from just before this part"
                          onClick={() => play(i)}
                          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink hover:border-accent"
                        >
                          <Play className="size-3" aria-hidden />
                          Play
                        </button>
                      ) : null}
                      <button
                        type="button"
                        title={`${name} said this: take the mark off and keep it as it is`}
                        onClick={() => apply(confirmPart(state, i))}
                        className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink hover:border-accent"
                      >
                        <Check className="size-3" aria-hidden />
                        Keep {name}
                      </button>
                      {state.speakers
                        .filter((sp) => sp.id !== id)
                        .slice(0, 3)
                        .map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            title={`${sp.name} said this: move the part to them and take the mark off`}
                            onClick={() => apply(nameOnePart(state, i, sp.name))}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink hover:border-accent"
                          >
                            <UserRound className="size-3" aria-hidden />
                            {sp.name}
                          </button>
                        ))}
                      {text.split(/\s+/).filter(Boolean).length > 1 ? (
                        <button
                          type="button"
                          title="Both people speak in this part: cut it in two at a word, then give each half its speaker"
                          onClick={() => setEditing({ index: i, what: "split" })}
                          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink hover:border-accent"
                        >
                          <Scissors className="size-3" aria-hidden />
                          Split
                        </button>
                      ) : null}
                    </span>
                  )}
                  {isEditing ? null : (
                    <button
                      type="button"
                      title={
                        total <= 1
                          ? "The last part can't be deleted"
                          : "Delete this part from the transcript (Undo last edit brings it back until you save)"
                      }
                      aria-label="Delete this part"
                      disabled={total <= 1}
                      onClick={() => apply(deletePart(state, i))}
                      className="ml-2 inline-flex items-center rounded p-0.5 align-middle text-muted hover:bg-danger-soft disabled:opacity-40"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  )}
                  {isEditing || !people?.length || name.trim().toLowerCase() === CANDIDATE_NAME.toLowerCase() ? null : (
                    <KeepDetail
                      key={`${i}:${text.length}`}
                      docId={docId}
                      text={text}
                      atMs={times[i] ?? null}
                      people={people}
                      defaultPersonId={people.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())?.id ?? null}
                    />
                  )}
                  {isEditing && editing.what === "split" ? (
                    <div className="mt-1 rounded-lg border border-accent bg-surface-2 p-3">
                      <p className="text-xs font-semibold text-muted">
                        Click the word where the other person starts speaking.
                      </p>
                      <p className="mt-2 flex flex-wrap gap-1 leading-relaxed">
                        {text
                          .split(/\s+/)
                          .filter(Boolean)
                          .map((word, k) => (
                            <button
                              key={k}
                              type="button"
                              disabled={k === 0}
                              title={k === 0 ? "A part can't be cut before its first word" : `Cut the part before “${word}”`}
                              onClick={() => apply(splitPart(state, i, k))}
                              className="rounded px-1 text-ink hover:bg-accent hover:text-on-accent disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ink"
                            >
                              {word}
                            </button>
                          ))}
                      </p>
                      <div className="mt-2">
                        <button
                          type="button"
                          title="Close without cutting the part"
                          onClick={() => setEditing(null)}
                          className={buttonClass("ghost")}
                        >
                          <X aria-hidden />
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : isEditing && editing.what === "text" ? (
                    <div className="rounded-lg border border-accent bg-surface-2 p-3">
                      <label
                        className="text-xs font-semibold text-muted"
                        htmlFor={`${listId}-text-${i}`}
                      >
                        What was said
                      </label>
                      <textarea
                        id={`${listId}-text-${i}`}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditing(null);
                          if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
                            apply(editPartText(state, i, draft));
                        }}
                        rows={Math.min(
                          10,
                          Math.max(2, Math.ceil(draft.length / 110)),
                        )}
                        maxLength={20_000}
                        autoFocus
                        className={`${inputClass} mt-1 h-auto leading-relaxed`}
                      />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          title="Keep this text for this part (Ctrl+Enter)"
                          onClick={() => apply(editPartText(state, i, draft))}
                          className={buttonClass("primary")}
                        >
                          <Check aria-hidden />
                          Done
                        </button>
                        <button
                          type="button"
                          title="Close without changing the text (Esc)"
                          onClick={() => setEditing(null)}
                          className={buttonClass("ghost")}
                        >
                          <X aria-hidden />
                          Cancel
                        </button>
                        <button
                          type="button"
                          title={
                            total <= 1
                              ? "The last part can't be deleted"
                              : "Delete this part from the transcript"
                          }
                          disabled={total <= 1}
                          onClick={() => apply(deletePart(state, i))}
                          className={buttonClass("danger")}
                        >
                          <Trash2 aria-hidden />
                          Delete part
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title="Click to fix what was said in this part"
                      onClick={() => openText(i)}
                      className="block w-full cursor-text rounded-md text-left whitespace-pre-wrap text-ink hover:bg-surface-2"
                    >
                      {highlightRuns(text, pattern).map((run, k) =>
                        run.match ? (
                          <mark
                            key={k}
                            className="rounded-sm bg-product/30 font-semibold text-ink"
                          >
                            {run.text}
                          </mark>
                        ) : (
                          <span key={k}>{run.text}</span>
                        ),
                      )}
                    </button>
                  )}
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          title="Save the speaker names and text changes to this transcript"
          disabled={!dirty || saving}
          onClick={save}
          className={buttonClass("primary")}
        >
          {saving ? (
            <span
              aria-hidden
              className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
          ) : (
            <Save aria-hidden />
          )}
          {saving ? "Saving…" : "Save speakers"}
        </button>
        {dirty ? (
          <button
            type="button"
            title="Step back one change (a name, a text fix or a replace) you haven't saved yet"
            onClick={undoLast}
            className={buttonClass("ghost")}
          >
            <RotateCcw aria-hidden />
            Undo last edit
          </button>
        ) : null}
        {dirty ? (
          <span className="text-sm text-muted">Unsaved changes.</span>
        ) : null}
        {error ? (
          <span role="alert" className="text-sm font-semibold text-danger">
            {error}
          </span>
        ) : null}
        {actions ? (
          <div className="flex flex-wrap items-center gap-3">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}

function SpeakerPill({
  active,
  title,
  onClick,
  disabled,
  late,
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  /** Past the planned end of the call: shown in amber. */
  late?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-full px-3 py-1 disabled:opacity-40 ${active ? (late ? "bg-product text-white" : "bg-accent text-on-accent") : late ? "border border-product/50 bg-product-soft text-product hover:border-product" : "border border-line bg-surface-2 text-ink hover:border-accent"}`}
    >
      {children}
    </button>
  );
}
