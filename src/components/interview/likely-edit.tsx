"use client";

import { ArrowRightLeft, Bookmark, BookmarkCheck, Check, History, Lock, LockOpen, Minus, Pencil, Plus, RefreshCw, Save, Sparkles, Trash2, Undo2, UsersRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { inputClass, selectClass } from "@/components/ui";
import { firstName, PersonAvatar, type PanelPerson } from "./person-avatar";
import type { CardView } from "./question-cards";

/** What an edit came back with. */
export interface LikelyEditResult {
  error?: string;
  /** A short line saying what happened, when the change does not show by itself. */
  note?: string;
  /** The question just taken off, to put back. */
  undo?: { ref: string; question: string };
}

/** Every edit goes through one action; the form's `op` says which (see editLikelyAction). */
export type LikelyAct = (form: FormData) => void;

export interface LikelyEditing {
  act: (prev: LikelyEditResult, form: FormData) => Promise<LikelyEditResult>;
  /** Starts the AI's match in the background. */
  match: () => Promise<void>;
  running: boolean;
  hasKey: boolean;
  lastRun: string;
  /** The kind of round, as it reads in a sentence, such as "Case study round". */
  kind: string;
  matched: boolean;
  changes: { id: string; kind: "add" | "move" | "off"; question: string; who: string; from: string | null; why: string; when: string | null }[];
  earlier: { key: string; question: string; who: string; from: string; savedId: string | null }[];
  off: { ref: string; question: string }[];
  /** For the questions that can be kept for a role, by ref: the role, and whether it already is. */
  roles: Record<string, { label: string; saved: boolean }>;
}

const small = "inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line-2 bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50";
const quiet = "inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent-text hover:underline disabled:opacity-50";

/** A one-button form for an edit with nothing to type. */
function Op({ act, op, fields = {}, title, label, className, disabled, children }: { act: LikelyAct; op: string; fields?: Record<string, string>; title: string; label?: string; className: string; disabled: boolean; children: React.ReactNode }) {
  return (
    <form action={act}>
      <input type="hidden" name="op" value={op} />
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" title={title} aria-label={label} disabled={disabled} className={className}>
        {children}
      </button>
    </form>
  );
}

export function YoursMark() {
  return (
    <span title="You set this one, so the AI leaves it alone" className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-accent-text">
      <Lock className="size-3" aria-hidden />
      Yours
    </span>
  );
}

/** Matching, suggestions, and adding a question: the strip on top of the likely questions. */
export function LikelyTools({ edit, act, pending, result, people, yours }: { edit: LikelyEditing; act: LikelyAct; pending: boolean; result: LikelyEditResult; people: PanelPerson[]; yours: number }) {
  const [adding, setAdding] = useState(false);
  const canMatch = edit.hasKey && people.length > 0;
  return (
    <div className="border-b border-line bg-surface-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2">
        <span className="min-w-0 flex-1 basis-60 text-muted">
          {edit.matched ? "Matched by role, title and this " : "Not matched by the AI yet for this "}
          <strong className="text-ink">{edit.kind}</strong>.{yours ? ` You set ${yours} yourself.` : ""}
        </span>
        <form action={edit.match}>
          <SubmitButton
            variant="ghost"
            icon={edit.matched ? <RefreshCw /> : <Sparkles />}
            pending="Starting…"
            disabled={!canMatch || edit.running}
            lastRun={edit.lastRun}
            title={
              !people.length
                ? "Add who you're meeting to this interview first"
                : edit.hasKey
                  ? "The AI matches the questions to the people you're meeting and suggests what to add, move or take off. Nothing changes until you accept it (uses your AI service; Settings lists what is sent)"
                  : "Connect an AI service in Settings first"
            }
          >
            {edit.running ? "Matching…" : edit.matched ? "Match again" : "Match with AI"}
          </SubmitButton>
        </form>
        <button type="button" title={adding ? "Close without adding" : "Write a likely question of your own"} aria-expanded={adding} onClick={() => setAdding(!adding)} className={quiet}>
          {adding ? <X className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {adding ? "Close" : "Add a question"}
        </button>
      </div>
      {adding ? <AddForm act={act} people={people} pending={pending} canMatch={canMatch} /> : null}
      <div aria-live="polite">
        {result.error ? <p className="border-t border-line px-5 py-2 font-semibold text-danger">{result.error}</p> : null}
        {!result.error && result.note ? <p className="border-t border-line px-5 py-2 font-semibold text-people">{result.note}</p> : null}
        {result.undo && edit.off.some((o) => o.ref === result.undo?.ref) ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-2 text-ink">
            <span className="min-w-0 flex-1">Taken off: {result.undo.question}</span>
            <Op act={act} op="back" fields={{ ref: result.undo.ref }} title="Put the question back" className={small} disabled={pending}>
              <Undo2 className="size-3.5" aria-hidden />
              Undo
            </Op>
          </div>
        ) : null}
      </div>
      {edit.changes.length ? <Changes edit={edit} act={act} pending={pending} /> : null}
      {edit.earlier.length ? <Earlier edit={edit} act={act} pending={pending} /> : null}
    </div>
  );
}

function AddForm({ act, people, pending, canMatch }: { act: LikelyAct; people: PanelPerson[]; pending: boolean; canMatch: boolean }) {
  return (
    <form action={act} className="flex flex-wrap items-end gap-3 border-t border-line px-5 py-3">
      <input type="hidden" name="op" value="add" />
      <label className="min-w-0 flex-1 basis-72">
        <span className="font-bold text-ink">Question</span>
        <input name="question" required maxLength={400} autoFocus className={`${inputClass} mt-1`} placeholder="What would you do in your first 30 days?" />
      </label>
      {people.length > 1 ? (
        <label>
          <span className="font-bold text-ink">Asked by</span>
          <select name="who" defaultValue="" className={`${selectClass} mt-1 block`}>
            <option value="">Anyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {canMatch ? <option value="ai">Let the AI pick at the next match</option> : null}
          </select>
        </label>
      ) : null}
      <button type="submit" title="Add this question to the interview" disabled={pending} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-bold text-on-accent hover:brightness-110 disabled:opacity-50">
        <Plus className="size-4" aria-hidden />
        Add
      </button>
    </form>
  );
}

const CHANGE_ICON = {
  add: <Plus className="mt-0.5 size-4 shrink-0 text-people" aria-hidden />,
  move: <ArrowRightLeft className="mt-0.5 size-4 shrink-0 text-process" aria-hidden />,
  off: <Minus className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />,
};

function Changes({ edit, act, pending }: { edit: LikelyEditing; act: LikelyAct; pending: boolean }) {
  const n = edit.changes.length;
  return (
    <section aria-label="Suggested changes" className="border-t border-line">
      <div className="flex flex-wrap items-center gap-2 px-5 py-2.5">
        <h3 className="flex-1 font-extrabold text-ink">{n === 1 ? "1 suggested change" : `${n} suggested changes`}</h3>
        <Op act={act} op="accept" title="Accept every suggested change" disabled={pending} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-bold text-on-accent hover:brightness-110 disabled:opacity-50">
          <Check className="size-3.5" aria-hidden />
          Accept all
        </Op>
        <Op act={act} op="skip" title="Skip every suggested change and keep the list as it is" disabled={pending} className={small}>
          <X className="size-3.5" aria-hidden />
          Skip all
        </Op>
      </div>
      <ul className="divide-y divide-line border-t border-line">
        {edit.changes.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5">
            <span className="flex min-w-0 flex-1 basis-72 gap-2.5">
              {CHANGE_ICON[c.kind]}
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{c.question}</span>
                <span className="block text-muted">
                  <strong className={c.kind === "off" ? "text-danger" : "text-ink"}>{c.kind === "add" ? `Add for ${c.who}.` : c.kind === "move" ? `Move from ${c.from} to ${c.who}.` : "Take off."}</strong> {c.why}
                  {c.when ? ` Fits ${c.when}.` : ""}
                </span>
              </span>
            </span>
            <span className="flex gap-2">
              <Op act={act} op="accept" fields={{ id: c.id }} title="Accept this change" label={`Accept: ${c.question}`} disabled={pending} className={small}>
                <Check className="size-3.5" aria-hidden />
                Accept
              </Op>
              <Op act={act} op="skip" fields={{ id: c.id }} title="Skip this change" label={`Skip: ${c.question}`} disabled={pending} className={small}>
                <X className="size-3.5" aria-hidden />
                Skip
              </Op>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Earlier({ edit, act, pending }: { edit: LikelyEditing; act: LikelyAct; pending: boolean }) {
  return (
    <details className="group/earlier border-t border-line">
      <summary title="Show or hide the questions from earlier interviews that may fit here" className="flex cursor-pointer items-center gap-2 px-5 py-2.5 font-bold text-accent-text">
        <History className="size-4" aria-hidden />
        From earlier interviews ({edit.earlier.length})
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {edit.earlier.map((s) => (
          <li key={s.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5">
            <span className="min-w-0 flex-1 basis-72">
              <span className="block font-semibold text-ink">{s.question}</span>
              <span className="block text-muted">
                {s.from}. Would go to {s.who}.
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              <Op act={act} op="earlier-add" fields={{ key: s.key }} title="Add this question to the interview" label={`Add: ${s.question}`} disabled={pending} className={small}>
                <Plus className="size-3.5" aria-hidden />
                Add
              </Op>
              <Op act={act} op="earlier-skip" fields={{ key: s.key }} title="Do not suggest it again for this interview" label={`Skip: ${s.question}`} disabled={pending} className={small}>
                <X className="size-3.5" aria-hidden />
                Skip
              </Op>
              {s.savedId ? (
                <Op act={act} op="forget" fields={{ id: s.savedId }} title="Stop suggesting it for this role on any interview" label={`Stop suggesting: ${s.question}`} disabled={pending} className={`${small} text-danger!`}>
                  <Trash2 className="size-3.5" aria-hidden />
                  Stop suggesting
                </Op>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Why this person would ask it, and when in the call. */
export function WhyWhen({ c, people }: { c: CardView; people: readonly PanelPerson[] }) {
  if (!c.why && !c.when) return null;
  const named = people.filter((p) => c.personIds.includes(p.id));
  const only = named.length === 1 ? named[0] : undefined;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
      {c.why ? (
        <>
          <dt className="font-bold text-ink">{only ? `Why ${firstName(only.name)}` : "Why"}</dt>
          <dd className="text-muted">{c.why}</dd>
        </>
      ) : null}
      {c.when ? (
        <>
          <dt className="font-bold text-ink">When</dt>
          <dd className="text-muted">{c.when}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** What the user can change about one question. */
export function LikelyCardTools({ c, people, edit, act, pending }: { c: CardView; people: PanelPerson[]; edit: LikelyEditing; act: LikelyAct; pending: boolean }) {
  const [wording, setWording] = useState<string | null>(null);
  useEffect(() => setWording(null), [c.question, c.ref]);
  const role = edit.roles[c.ref];
  const pill = (on: boolean) => `inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold ${on ? "bg-accent text-on-accent" : "text-ink hover:bg-surface-2"}`;
  const several = people.length > 1;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {several ? (
          <form action={act} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="op" value="asker" />
            <input type="hidden" name="ref" value={c.ref} />
            <span className="text-sm font-bold text-ink">Asked by</span>
            <span role="group" aria-label="Asked by" className="inline-flex flex-wrap gap-0.5 rounded-2xl border border-line-2 p-0.5">
              {people.map((p) => {
                const on = c.personIds.includes(p.id);
                return (
                  <button key={p.id} type="submit" name="who" value={p.id} aria-pressed={on} title={`${p.name} asks it`} disabled={pending} className={pill(on)}>
                    <PersonAvatar people={people} id={p.id} />
                    {firstName(p.name)}
                  </button>
                );
              })}
              <button type="submit" name="who" value="" aria-pressed={!c.personIds.length} title="Any of them may ask it" disabled={pending} className={pill(!c.personIds.length)}>
                <UsersRound className="size-4" aria-hidden />
                {people.length === 2 ? "Either" : "Anyone"}
              </button>
            </span>
          </form>
        ) : null}
        <div className={`flex flex-wrap items-center gap-x-4 ${several ? "ml-auto" : ""}`}>
          {role ? (
            <Op
              act={act}
              op={role.saved ? "role-off" : "role-on"}
              fields={{ ref: c.ref }}
              title={role.saved ? `Stop suggesting it when you meet someone else in this role (${role.label})` : `Suggest it whenever you meet someone in this role (${role.label}) in the same kind of round (${edit.kind}), at any company`}
              className={quiet}
              disabled={pending}
            >
              {role.saved ? <BookmarkCheck className="size-4" aria-hidden /> : <Bookmark className="size-4" aria-hidden />}
              {role.saved ? "Saved for this role" : "Save for this role"}
            </Op>
          ) : null}
          {c.mine ? (
            <Op act={act} op="unlock" fields={{ ref: c.ref }} title="Drop your changes to it, so the AI may match it again" className={quiet} disabled={pending}>
              <LockOpen className="size-4" aria-hidden />
              Let the AI set it
            </Op>
          ) : null}
          <button type="button" title={wording === null ? "Change the wording" : "Close without saving"} aria-expanded={wording !== null} onClick={() => setWording(wording === null ? c.question : null)} className={quiet}>
            {wording === null ? <Pencil className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}
            {wording === null ? "Edit" : "Cancel"}
          </button>
          <Op act={act} op="off" fields={{ ref: c.ref }} title="Take this question off the interview; you can put it back" className={`${quiet} text-danger!`} disabled={pending}>
            <Trash2 className="size-4" aria-hidden />
            Take off
          </Op>
        </div>
      </div>
      {wording !== null ? (
        <form action={act} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="op" value="wording" />
          <input type="hidden" name="ref" value={c.ref} />
          <label className="min-w-0 flex-1 basis-72 text-sm">
            <span className="font-bold text-ink">Wording</span>
            <textarea name="question" required rows={2} maxLength={400} value={wording} onChange={(e) => setWording(e.target.value)} className={`${inputClass} mt-1`} />
          </label>
          <button type="submit" title="Save the new wording" disabled={pending || wording.trim() === c.question} className={small}>
            <Save className="size-3.5" aria-hidden />
            Save
          </button>
        </form>
      ) : null}
    </div>
  );
}

/** The questions taken off, at the bottom of the card. */
export function TakenOff({ edit, act, pending }: { edit: LikelyEditing; act: LikelyAct; pending: boolean }) {
  if (!edit.off.length) return null;
  return (
    <details className="border-t border-line text-sm">
      <summary title="Show or hide the questions you took off" className="cursor-pointer px-5 py-2.5 font-bold text-muted hover:text-ink">
        Taken off ({edit.off.length})
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {edit.off.map((o) => (
          <li key={o.ref} className="flex items-center gap-3 px-5 py-2">
            <span className="min-w-0 flex-1 text-muted">{o.question}</span>
            <Op act={act} op="back" fields={{ ref: o.ref }} title="Put this question back on the interview" label={`Put back: ${o.question}`} className={small} disabled={pending}>
              <Undo2 className="size-3.5" aria-hidden />
              Put back
            </Op>
          </li>
        ))}
      </ul>
    </details>
  );
}
