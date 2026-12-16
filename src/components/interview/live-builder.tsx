"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus, Save, Trash2, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, inputClass } from "@/components/ui";
import { LIVE_TOOLS, type LiveBlock, type LiveLayout, type LivePanel, type LiveTool, lineKey, MAX_CUSTOM_CHARS, MAX_LIVE_PANELS, panelId, suggestedLiveLayout } from "@/lib/jobs/live-layout";

const COLUMN_NAMES = ["Left", "Middle", "Right"] as const;
const TOOL_HINTS: Record<LiveTool, string> = {
  stories: "Type a word to pull up a likely question and your best answer",
  ask: "Your questions to ask, to tick off as you go",
  notes: "Notes that save as you type, with a time stamp button",
};

const icon = "grid size-8 place-items-center rounded-md border border-line-2 bg-surface text-ink hover:bg-surface-2 disabled:opacity-30 [&_svg]:size-4";

/**
 * Builds the Live view: take the suggested panels, add any block of what the
 * app knows about this interview, write panels of your own, pick the lines
 * each block shows, and move panels up, down and across the three columns.
 * Nothing changes until Save.
 */
export function LiveBuilder({
  blocks,
  layout,
  isSuggested,
  save,
  reset,
}: {
  blocks: LiveBlock[];
  layout: LiveLayout;
  isSuggested: boolean;
  /** Saves the layout sent as JSON in the form's `layout` field. */
  save: (form: FormData) => Promise<void>;
  reset: () => Promise<void>;
}) {
  const [columns, setColumns] = useState<LivePanel[][]>(layout.columns);
  const [dirty, setDirty] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const byKey = useMemo(() => new Map(blocks.map((b) => [b.key, b])), [blocks]);
  const placed = new Set(columns.flat().map(panelId));
  const count = columns.flat().length;
  const full = count >= MAX_LIVE_PANELS;

  const change = (next: LivePanel[][]) => {
    setColumns(next);
    setDirty(true);
  };
  const edit = (c: number, i: number, fn: (p: LivePanel) => LivePanel) => change(columns.map((col, ci) => (ci === c ? col.map((p, pi) => (pi === i ? fn(p) : p)) : col)));
  const remove = (c: number, i: number) => change(columns.map((col, ci) => (ci === c ? col.filter((_, pi) => pi !== i) : col)));
  const moveWithin = (c: number, i: number, by: number) =>
    change(
      columns.map((col, ci) => {
        if (ci !== c) return col;
        const next = [...col];
        const [p] = next.splice(i, 1);
        if (p) next.splice(i + by, 0, p);
        return next;
      }),
    );
  const moveAcross = (c: number, i: number, to: number) => {
    const p = columns[c]?.[i];
    if (!p) return;
    change(columns.map((col, ci) => (ci === c ? col.filter((_, pi) => pi !== i) : ci === to ? [...col, p] : col)));
  };
  const add = (p: LivePanel, to: number) => {
    if (full || placed.has(panelId(p))) return;
    change(columns.map((col, ci) => (ci === to ? [...col, p] : col)));
  };
  const addOwn = (to: number) => {
    if (!title.trim() || full) return;
    add({ kind: "custom", id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, title: title.trim().slice(0, 60), text: text.slice(0, MAX_CUSTOM_CHARS) }, to);
    setTitle("");
    setText("");
  };

  const nameOf = (p: LivePanel) => (p.kind === "tool" ? LIVE_TOOLS[p.key] : p.kind === "custom" ? p.title : (byKey.get(p.key)?.title ?? `Missing: ${p.key}`));
  const availableTools = (Object.keys(LIVE_TOOLS) as LiveTool[]).filter((k) => !placed.has(`tool:${k}`));
  const availableBlocks = blocks.filter((b) => !placed.has(`data:${b.key}`) && (b.lines.length > 0 || b.key === "intro"));

  const addButtons = (p: LivePanel, name: string) => (
    <span className="flex shrink-0 gap-1">
      {COLUMN_NAMES.map((col, to) => (
        <button key={col} type="button" disabled={full} onClick={() => add(p, to)} className={buttonClass("secondary", "!min-h-8 !px-2 !py-1 text-xs")} title={`Add "${name}" to the ${col.toLowerCase()} column`}>
          <Plus />
          {col}
        </button>
      ))}
    </span>
  );

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        {isSuggested && !dirty ? "This is the suggested view. " : ""}
        Keep what helps, add any block the app has for this interview, write your own panels, and move them where your eye goes during a call. The timer and the run of show bar always stay on top. Nothing changes until you save.
      </p>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {columns.map((col, c) => (
          <div key={c} className="rounded-lg border border-line bg-surface-2 p-3">
            <h3 className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{COLUMN_NAMES[c]} column</h3>
            {col.length === 0 ? <p className="text-sm text-muted">Empty. Add a panel from below, or move one here.</p> : null}
            <ol className="space-y-2">
              {col.map((p, i) => {
                const name = nameOf(p);
                const block = p.kind === "data" ? byKey.get(p.key) : undefined;
                const omit = p.kind === "data" ? new Set(p.omit) : null;
                return (
                  <li key={panelId(p)} className="rounded-lg border border-line bg-surface p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-ink">{name}</div>
                        <div className="text-xs text-muted">
                          {p.kind === "tool" ? "Live tool" : p.kind === "custom" ? "Your own panel" : block ? `${block.from} · ${block.lines.length - (omit?.size ?? 0)} of ${block.lines.length} lines` : "No longer available: remove it"}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" className={icon} disabled={i === 0} onClick={() => moveWithin(c, i, -1)} title={`Move "${name}" up`} aria-label={`Move ${name} up`}>
                          <ArrowUp aria-hidden />
                        </button>
                        <button type="button" className={icon} disabled={i === col.length - 1} onClick={() => moveWithin(c, i, 1)} title={`Move "${name}" down`} aria-label={`Move ${name} down`}>
                          <ArrowDown aria-hidden />
                        </button>
                        <button type="button" className={icon} disabled={c === 0} onClick={() => moveAcross(c, i, c - 1)} title={`Move "${name}" one column left`} aria-label={`Move ${name} left`}>
                          <ArrowLeft aria-hidden />
                        </button>
                        <button type="button" className={icon} disabled={c === columns.length - 1} onClick={() => moveAcross(c, i, c + 1)} title={`Move "${name}" one column right`} aria-label={`Move ${name} right`}>
                          <ArrowRight aria-hidden />
                        </button>
                        <button type="button" className={`${icon} !text-danger`} onClick={() => remove(c, i)} title={`Take "${name}" off the Live view`} aria-label={`Remove ${name}`}>
                          <Trash2 aria-hidden />
                        </button>
                      </div>
                    </div>
                    {p.kind === "data" && block && block.lines.length > 1 ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-bold text-accent-text">Pick the lines to show</summary>
                        <ul className="mt-2 space-y-1.5">
                          {block.lines.map((l) => {
                            const k = lineKey(l);
                            return (
                              <li key={k}>
                                <label className="flex items-start gap-2 text-xs text-text">
                                  <input
                                    type="checkbox"
                                    checked={!omit?.has(k)}
                                    onChange={(e) => edit(c, i, (q) => (q.kind === "data" ? { ...q, omit: e.target.checked ? q.omit.filter((o) => o !== k) : [...q.omit, k].slice(0, 40) } : q))}
                                    className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
                                  />
                                  <span>
                                    {l.label ? <strong className="text-ink">{l.label}. </strong> : null}
                                    {l.text}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </details>
                    ) : null}
                    {p.kind === "custom" ? (
                      <div className="mt-2 space-y-1.5">
                        <input value={p.title} maxLength={60} onChange={(e) => edit(c, i, (q) => (q.kind === "custom" ? { ...q, title: e.target.value } : q))} aria-label="Panel title" className={inputClass} />
                        <textarea value={p.text} rows={3} maxLength={MAX_CUSTOM_CHARS} onChange={(e) => edit(c, i, (q) => (q.kind === "custom" ? { ...q, text: e.target.value } : q))} aria-label={`Text of ${p.title}`} className={inputClass} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Add from what the app has for this interview</h3>
          {availableTools.length + availableBlocks.length === 0 ? (
            <p className="text-sm text-muted">Everything available is on the view. Build or extend the cheat sheet to get more blocks.</p>
          ) : (
            <ul className="divide-y divide-line">
              {availableTools.map((k) => (
                <li key={k} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0 text-sm">
                    <div className="font-semibold text-ink">{LIVE_TOOLS[k]}</div>
                    <div className="text-xs text-muted">Live tool · {TOOL_HINTS[k]}</div>
                  </div>
                  {addButtons({ kind: "tool", key: k }, LIVE_TOOLS[k])}
                </li>
              ))}
              {availableBlocks.map((b) => (
                <li key={b.key} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0 text-sm">
                    <div className="font-semibold text-ink">{b.title}</div>
                    <div className="truncate text-xs text-muted">
                      {b.from} · {b.lines.length} {b.lines.length === 1 ? "line" : "lines"}
                      {b.lines[0] ? ` · ${[b.lines[0].label, b.lines[0].text].filter(Boolean).join(": ")}` : ""}
                    </div>
                  </div>
                  {addButtons({ kind: "data", key: b.key, omit: [] }, b.title)}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Add a panel of your own</h3>
          <div className="space-y-2">
            <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="Title, such as Numbers I must say" aria-label="Title of your own panel" className={inputClass} />
            <textarea value={text} rows={4} maxLength={MAX_CUSTOM_CHARS} onChange={(e) => setText(e.target.value)} placeholder="What you want in front of you. One point per line." aria-label="Text of your own panel" className={inputClass} />
            <div className="flex flex-wrap gap-1">
              {COLUMN_NAMES.map((col, to) => (
                <button key={col} type="button" disabled={!title.trim() || full} onClick={() => addOwn(to)} className={buttonClass("secondary", "!min-h-8 !px-2 !py-1 text-xs")} title={`Add your panel to the ${col.toLowerCase()} column`}>
                  <Plus />
                  {col}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <form action={save}>
          <input type="hidden" name="layout" value={JSON.stringify({ columns })} />
          <SubmitButton title="Save this as the Live view for this interview" icon={<Save />} pending="Saving…">
            Save the Live view
          </SubmitButton>
        </form>
        <button type="button" className={buttonClass("ghost")} onClick={() => change(suggestedLiveLayout(blocks).columns)} title="Put the suggested panels back in the builder; nothing is saved until you press Save">
          <Undo2 />
          Start again from the suggested view
        </button>
        {!isSuggested ? (
          <form action={reset}>
            <SubmitButton variant="ghost" title="Drop your layout and show the suggested Live view" icon={<Trash2 />} pending="Resetting…">
              Go back to the suggested view
            </SubmitButton>
          </form>
        ) : null}
        <span className="text-xs text-muted">
          {count} of {MAX_LIVE_PANELS} panels{dirty ? " · not saved yet" : ""}
        </span>
      </div>
    </div>
  );
}
