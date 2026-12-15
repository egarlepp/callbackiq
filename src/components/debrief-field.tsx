"use client";

import {
  Check,
  CopyPlus,
  Eye,
  Pencil,
  Replace,
  Sparkles,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { buttonClass, inputClass } from "@/components/ui";
import { parseOutline } from "@/lib/debrief/outline";

/** The outline read nicely: topic headings with their points beneath. */
export function OutlineView({
  text,
  empty = "Nothing written yet.",
}: {
  text: string;
  empty?: string;
}) {
  const sections = parseOutline(text);
  if (!sections.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div className="space-y-3">
      {sections.map((s, i) => (
        <div key={i}>
          {s.heading ? (
            <h4 className="text-sm font-bold text-ink">{s.heading}</h4>
          ) : null}
          {s.points.length ? (
            <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-sm text-text marker:text-muted">
              {s.points.map((p, j) => (
                <li key={j}>{p}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  );
}

const small = (variant: "secondary" | "ghost") =>
  buttonClass(variant, "!px-2.5 !py-1 text-xs");

/**
 * One debrief text box that Claude can fill in. Empty boxes take Claude's
 * draft directly; a box that already holds the user's own text keeps it, and
 * Claude's version is shown beside it to use, add below, or dismiss. Shown as
 * a readable outline (headings and points) with an Edit switch to the plain
 * text, which is what the form submits. Nothing is stored until the debrief
 * is saved.
 */
export function DebriefField({
  name,
  label,
  saved,
  suggestion,
  minRows = 4,
  maxLength,
  placeholder,
}: {
  name: string;
  label: string;
  /** What is saved in the debrief now. */
  saved: string;
  /** Claude's draft for this box, if one is waiting. */
  suggestion: string | null;
  minRows?: number;
  maxLength: number;
  placeholder?: string;
}) {
  const id = useId();
  const mine = saved.trim();
  const theirs = suggestion?.trim() ?? "";
  const [value, setValue] = useState(mine ? saved : theirs);
  const [fromClaude, setFromClaude] = useState(!mine && Boolean(theirs));
  const [pending, setPending] = useState<string | null>(
    mine && theirs && theirs !== mine ? theirs : null,
  );
  const [editing, setEditing] = useState(!(mine || theirs));

  const lines = value.split("\n").length;
  const rows = Math.min(30, Math.max(minRows, lines + 1));

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="flex items-center gap-2 text-sm font-bold text-ink"
        >
          {label}
          {fromClaude ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-process-soft px-2 py-0.5 text-[11px] font-bold text-process">
              <Sparkles className="size-3" aria-hidden />
              Claude&apos;s draft: check it
            </span>
          ) : null}
        </label>
        {value.trim() ? (
          <button title={editing ? "Show the formatted text" : "Edit this text"}
            type="button"
            className={small("ghost")}
            onClick={() => setEditing((e) => !e)}
            aria-controls={id}
            aria-expanded={editing}
          >
            {editing ? <Eye /> : <Pencil />}
            {editing ? "Read view" : "Edit"}
          </button>
        ) : null}
      </div>

      {!editing ? (
        <div
          className="cursor-text rounded-lg border border-line-2 bg-surface px-3.5 py-3"
          onDoubleClick={() => setEditing(true)}
          title="Double-click to edit"
        >
          <OutlineView text={value} />
        </div>
      ) : null}
      <textarea
        id={id}
        name={name}
        rows={rows}
        maxLength={maxLength}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          setValue(e.target.value);
          setFromClaude(false);
        }}
        className={`${inputClass} font-[inherit] leading-relaxed ${editing ? "" : "hidden"}`}
      />
      {editing ? (
        <p className="mt-1 text-xs text-muted">
          Start a topic with <code>## </code> and each point with{" "}
          <code>- </code>.
        </p>
      ) : null}

      {pending ? (
        <div
          className="mt-2 rounded-lg border border-process/40 bg-process-soft/40 p-3"
          role="region"
          aria-label={`Claude's version of ${label}`}
        >
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-process">
            <Sparkles className="size-3.5" aria-hidden />
            Claude&apos;s version, from the transcript. Yours is kept unless you
            choose otherwise.
          </div>
          <OutlineView text={pending} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button title="Replace your text with Claude's"
              type="button"
              className={small("secondary")}
              onClick={() => {
                setValue(pending);
                setFromClaude(true);
                setPending(null);
              }}
            >
              <Replace />
              Use Claude&apos;s
            </button>
            <button title="Add Claude's text below yours"
              type="button"
              className={small("secondary")}
              onClick={() => {
                setValue(`${value.trimEnd()}\n\n${pending}`);
                setPending(null);
              }}
            >
              <CopyPlus />
              Add below mine
            </button>
            <button title="Keep your text and drop Claude's"
              type="button"
              className={small("ghost")}
              onClick={() => setPending(null)}
            >
              <X />
              Keep mine only
            </button>
          </div>
        </div>
      ) : null}
      {fromClaude && !editing ? (
        <p className="mt-1 flex items-center gap-1 text-xs text-muted">
          <Check className="size-3" aria-hidden />
          Edit anything that is off, then Save debrief. Nothing is kept until
          you save.
        </p>
      ) : null}
    </div>
  );
}
