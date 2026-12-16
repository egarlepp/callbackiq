"use client";

import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Replace,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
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
} from "@/lib/ingest/speaker-edits";
import { renderSpeakers } from "@/lib/ingest/transcript-speakers";
import { saveSpeakersAction } from "./speaker-actions";
import { TranscriptExport } from "./transcript-export";

/** How many earlier versions "Undo last edit" can step back through. */
const HISTORY_LIMIT = 50;

type Editing = { index: number; what: "name" | "text" } | null;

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
}: {
  docId: string;
  /** The source's title, for export file names. */
  title: string;
  /** The text exactly as imported, offered as an export. */
  importedText: string;
  speakers: readonly { id: string; name: string }[];
  parts: readonly { speaker: string; text: string }[];
  /** Names offered in the box: you, the panel, then the company's people. */
  names: readonly string[];
  /** Buttons shown on the save row, after Save speakers (label again, undo labels). */
  actions?: ReactNode;
}) {
  const router = useRouter();
  const listId = useId();
  const [loaded] = useState(() => partsFingerprint(parts));
  const [state, setState] = useState<SpeakerState>(() => ({
    speakers: [...speakers],
    assign: parts.map((p) => p.speaker),
    texts: parts.map((p) => p.text),
  }));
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

  const pattern = useMemo(
    () => findPattern(find, { matchCase, wholeWord }),
    [find, matchCase, wholeWord],
  );
  /** Parts the speaker filter lets through. */
  const inFilter = useMemo(() => {
    const out = new Set<number>();
    state.assign.forEach((id, i) => {
      if (!filtering || shown.has(id)) out.add(i);
    });
    return out;
  }, [state.assign, shown, filtering]);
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
  const goTo = (n: number) => {
    if (!matchParts.length) return;
    const next = (n + matchParts.length) % matchParts.length;
    setAt(next);
    const index = matchParts[next];
    listRef.current
      ?.querySelector(`[data-part="${index}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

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
  const save = () =>
    startSaving(async () => {
      const result = await saveSpeakersAction(docId, {
        speakers: state.speakers,
        assign: state.assign,
        texts: state.texts,
        loaded,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setHistory([]);
      setNotice(null);
      router.refresh();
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

      {filtering || (onlyMatches && pattern) ? (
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
        {visible.map((i) => {
          const id = state.assign[i] ?? "";
          const text = state.texts[i] ?? "";
          const continues =
            i > 0 && state.assign[i - 1] === id && visibleSet.has(i - 1);
          const name = nameOf(id);
          const isEditing = editing?.index === i;
          return (
            <li
              key={i}
              data-part={i}
              className={
                i === current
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
                        n.trim().toLowerCase() === draft.trim().toLowerCase();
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
                      onClick={() => apply(nameEverywhere(state, id, draft))}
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
              {isEditing && editing.what === "text" ? (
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
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full px-3 py-1 ${active ? "bg-accent text-on-accent" : "border border-line bg-surface-2 text-ink hover:border-accent"}`}
    >
      {children}
    </button>
  );
}
