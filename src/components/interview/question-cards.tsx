"use client";

import { ArrowLeft, ArrowRight, ChevronDown, GalleryHorizontalEnd, GitCompareArrows, Layers, Library, Link2, List, Mic, RotateCcw, Unlink, UsersRound } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { startPracticeAction } from "@/app/practice/actions";
import { FoldCard } from "@/components/fold-card";
import type { LikelySource } from "@/lib/jobs/likely";
import { type LikelyAct, LikelyCardTools, type LikelyEditing, type LikelyEditResult, LikelyTools, TakenOff, WhyWhen, YoursMark } from "./likely-edit";
import { AskerAvatars, firstName, PersonAvatar, type PanelPerson } from "./person-avatar";
import { LIKELY_PERSON_EVENT } from "./profiles-drawer";

export type CardTone = LikelySource;

export interface CardView {
  key: string;
  question: string;
  source: CardTone;
  sourceLabel: string;
  detail: string | null;
  questionId: string | null;
  best: { id: string; verified: boolean; methodology: string; text: string; stale: boolean } | null;
  sheetText: string | null;
  /** The people on this interview it is matched to; empty means any of them may ask it. */
  personIds: string[];
  /** Names it for an edit. */
  ref: string;
  why: string | null;
  /** The part of the run of show it fits, with its minutes. */
  when: string | null;
  /** Set by the user: the AI leaves it alone. */
  mine: boolean;
}

const TONE: Record<CardTone, string> = {
  asked_before: "bg-product-soft text-product",
  job_description: "bg-process-soft text-process",
  cheat_sheet: "bg-people-soft text-people",
  knockout: "bg-danger-soft text-danger",
  ai: "bg-chip text-ink",
  yours: "bg-chip text-ink",
  earlier: "bg-product-soft text-product",
};

/** A question the interviewer asked in this call. */
export interface AskedDuringView {
  id: string;
  text: string;
  askedBy: string | null;
  /** What you said, from the transcript. */
  answer: string | null;
  /** It matches one of the likely questions. */
  expected: boolean;
}

export interface CompareRowView {
  /** The likely question's card key. */
  key: string;
  question: string;
  source: CardTone;
  sourceLabel: string;
  asked: { id: string; text: string; askedBy: string | null; level: "same" | "similar" | "attached"; percent: number }[];
}

export interface AfterCallView {
  asked: AskedDuringView[];
  rows: CompareRowView[];
  unexpected: { id: string; text: string; askedBy: string | null }[];
  /** Attaches an asked question to a likely one: form fields askedId and before ("" = not a likely question, "auto" = let the wording decide). */
  attach: (form: FormData) => Promise<void>;
}

const LEVEL: Record<"same" | "similar" | "attached", { label: string; tone: string }> = {
  same: { label: "Same question", tone: "bg-people-soft text-people" },
  similar: { label: "Similar", tone: "bg-process-soft text-process" },
  attached: { label: "Attached by you", tone: "bg-product-soft text-product" },
};

type Look = "cards" | "list";
const LOOK_KEY = "callbackiq-likely-look";

/** Which questions show: everyone's, one person's, the ones matched to nobody, one source, or an after-the-call view. */
type Filter = "all" | "any" | "during" | "compare" | `person:${string}` | `source:${CardTone}`;

const noEdit = async (): Promise<LikelyEditResult> => ({});
interface CardTools {
  edit: LikelyEditing;
  act: LikelyAct;
  pending: boolean;
}

const answerOf = (c: CardView) => c.best?.text ?? c.sheetText;
const NO_ANSWER = "No best answer saved yet. Practice it out loud, then save your best attempt to the Library.";

function answerNote(c: CardView): string {
  if (c.best) return `${c.best.verified ? "Verified" : "Draft"} best answer · ${c.best.methodology === "demo" ? "Outcome first" : "Classic (STAR)"}${c.best.stale ? " · facts changed" : ""}`;
  return c.sheetText ? "From the cheat sheet" : "No best answer yet";
}

/**
 * The likely questions card. One question at a time as flip cards, or all of
 * them as a list; with several people on the interview, filtered by who may
 * ask. Once the call's questions are in the bank, "Asked during" lists them
 * and "Compare" sets them beside the likely ones. With `edit`, the questions
 * can be matched, changed, added and taken off.
 */
export function LikelyPanel({ title, cards, people, after, initial, edit }: { title: string; cards: CardView[]; people: PanelPerson[]; after?: AfterCallView; initial?: "during" | "compare"; edit?: LikelyEditing }) {
  const [result, act, pending] = useActionState<LikelyEditResult, FormData>(edit?.act ?? noEdit, {});
  const tools: CardTools | undefined = edit ? { edit, act, pending } : undefined;
  const [look, setLook] = useState<Look>("cards");
  const [filter, setFilter] = useState<Filter>(initial && after?.asked.length ? initial : "all");
  const [at, setAt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const hasAfter = Boolean(after?.asked.length);
  const several = people.length > 1;

  useEffect(() => {
    try {
      if (window.localStorage.getItem(LOOK_KEY) === "list") setLook("list");
    } catch {
      // Storage can be off (private window); the switch still works.
    }
    const onPerson = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      if (typeof id !== "string") return;
      setFilter(several ? `person:${id}` : "all");
      setAt(0);
      setFlipped(false);
    };
    window.addEventListener(LIKELY_PERSON_EVENT, onPerson);
    return () => window.removeEventListener(LIKELY_PERSON_EVENT, onPerson);
  }, [several]);

  const shown = cards.filter((c) => {
    if (filter === "any") return !c.personIds.length;
    if (filter.startsWith("person:")) return c.personIds.includes(filter.slice(7));
    if (filter.startsWith("source:")) return c.source === filter.slice(7);
    return true;
  });
  const index = Math.min(at, Math.max(0, shown.length - 1));
  const card = shown[index];
  const afterView = filter === "during" || filter === "compare";

  const pick = (f: Filter) => {
    setFilter(f);
    setAt(0);
    setFlipped(false);
  };
  const go = (step: number) => {
    setAt((index + step + shown.length) % shown.length);
    setFlipped(false);
  };
  const change = (next: Look) => {
    if (next === look) return;
    // Keep the question in view when the look changes.
    if (next === "list" && card && flipped) setOpen(card.key);
    if (next === "cards" && open) {
      const i = shown.findIndex((c) => c.key === open);
      if (i !== -1) setAt(i);
    }
    setFlipped(false);
    setLook(next);
    try {
      window.localStorage.setItem(LOOK_KEY, next);
    } catch {
      // Not remembered; nothing else depends on it.
    }
  };

  const tones = [...new Set(cards.map((c) => c.source))];
  const anyone = cards.filter((c) => !c.personIds.length).length;

  return (
    <FoldCard
      storageKey="interview-questions"
      id="likely"
      className="scroll-mt-4"
      title={title}
      icon={<Layers />}
      padded={false}
      actions={
        cards.length ? (
          <span role="group" aria-label="Show the questions as" className="ml-auto inline-flex gap-0.5 rounded-lg border border-line-2 p-0.5">
            <LookButton on={look === "cards"} onClick={() => change("cards")} title="One question at a time, as cards" icon={<GalleryHorizontalEnd className="size-4" aria-hidden />}>
              Cards
            </LookButton>
            <LookButton on={look === "list"} onClick={() => change("list")} title="All the questions, as a list" icon={<List className="size-4" aria-hidden />}>
              List
            </LookButton>
          </span>
        ) : null
      }
    >
      {tools ? <LikelyTools {...tools} result={result} people={people} yours={cards.filter((c) => c.mine).length} /> : null}
      {!cards.length && !hasAfter ? (
        <p className="p-5 text-sm text-muted">
          No likely questions yet. They come from earlier interviews for this job, the cheat sheet, and the job description once it is analyzed under Targeting.{edit ? " You can also add your own, or have the AI suggest some." : ""}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 px-5 py-3" role="group" aria-label="Show questions from">
            <FilterChip active={filter === "all"} onClick={() => pick("all")} title="Show every likely question">
              {several ? "Everyone" : "All"} {cards.length}
            </FilterChip>
            {several
              ? people.map((p) => {
                  const n = cards.filter((c) => c.personIds.includes(p.id)).length;
                  return n || filter === `person:${p.id}` ? (
                    <FilterChip key={p.id} active={filter === `person:${p.id}`} onClick={() => pick(`person:${p.id}`)} title={`Show what ${p.name} may ask`}>
                      <PersonAvatar people={people} id={p.id} />
                      {firstName(p.name)} {n}
                    </FilterChip>
                  ) : null;
                })
              : tones.map((t) => (
                  <FilterChip key={t} active={filter === `source:${t}`} onClick={() => pick(`source:${t}`)}>
                    {cards.find((c) => c.source === t)?.sourceLabel}
                  </FilterChip>
                ))}
            {several && anyone && anyone < cards.length ? (
              <FilterChip active={filter === "any"} onClick={() => pick("any")} title="Show the questions not matched to one person">
                <UsersRound className="size-4" aria-hidden />
                Anyone {anyone}
              </FilterChip>
            ) : null}
            {after && hasAfter ? (
              <>
                <FilterChip active={filter === "during"} onClick={() => pick(filter === "during" ? "all" : "during")} title="Show the questions asked in this call">
                  <Mic className="size-3.5" aria-hidden />
                  Asked during {after.asked.length}
                </FilterChip>
                <FilterChip active={filter === "compare"} onClick={() => pick(filter === "compare" ? "all" : "compare")} title="Set the likely questions beside the ones asked in this call">
                  <GitCompareArrows className="size-3.5" aria-hidden />
                  Compare
                </FilterChip>
              </>
            ) : null}
          </div>
          {afterView && after ? (
            <div className="px-5 pb-5">{filter === "during" ? <AskedDuring after={after} /> : <Compare after={after} />}</div>
          ) : !card ? (
            <p className="px-5 pb-5 text-sm text-muted">No questions here. Choose another filter to see the rest.</p>
          ) : look === "list" ? (
            <ul className="border-t border-line">
              {shown.map((c) => (
                <Row key={c.key} c={c} people={people} open={open === c.key} onToggle={() => setOpen(open === c.key ? null : c.key)} tools={tools} />
              ))}
            </ul>
          ) : (
            <Deck c={card} people={people} index={index} total={shown.length} flipped={flipped} onFlip={() => setFlipped(!flipped)} go={go} tools={tools} />
          )}
        </>
      )}
      {tools ? <TakenOff {...tools} /> : null}
    </FoldCard>
  );
}

function LookButton({ on, onClick, title, icon, children }: { on: boolean; onClick: () => void; title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button type="button" title={title} aria-pressed={on} onClick={onClick} className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-bold ${on ? "bg-accent text-on-accent" : "text-ink hover:bg-surface-2"}`}>
      {icon}
      {children}
    </button>
  );
}

function SourcePill({ c }: { c: CardView }) {
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE[c.source]}`}>{c.sourceLabel}</span>;
}

/** Who may ask it, in words. */
function askerLine(c: CardView, people: readonly PanelPerson[]): string {
  const named = people.filter((p) => c.personIds.includes(p.id)).map((p) => p.name);
  if (named.length) return named.join(" or ");
  return people.length > 1 ? "Anyone on the panel" : (people[0]?.name ?? "The interviewer");
}

function Links({ c }: { c: CardView }) {
  if (!c.best && !c.questionId) return null;
  const link = "inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent-text hover:underline";
  return (
    <div className="flex flex-wrap items-center gap-x-4">
      {c.questionId ? (
        <form action={startPracticeAction}>
          <input type="hidden" name="question" value={c.questionId} />
          <input type="hidden" name="methodology" value={c.best?.methodology === "demo" ? "demo" : "classic"} />
          <button title="Practice this question out loud" type="submit" className={link}>
            <Mic className="size-4" aria-hidden />
            Practice
          </button>
        </form>
      ) : null}
      {c.best ? (
        <Link href={`/library/${c.best.id}`} className={link}>
          <Library className="size-4" aria-hidden />
          Open in the Library
        </Link>
      ) : null}
    </div>
  );
}

function Deck({ c, people, index, total, flipped, onFlip, go, tools }: { c: CardView; people: PanelPerson[]; index: number; total: number; flipped: boolean; onFlip: () => void; go: (step: number) => void; tools?: CardTools }) {
  const step = "inline-flex min-h-10 items-center gap-1.5 rounded-md px-3.5 text-sm font-bold";
  return (
    <div className="px-5 pb-5">
      <button
        type="button"
        title={flipped ? "Flip back to the question" : "Flip to see your answer"}
        aria-expanded={flipped}
        onClick={onFlip}
        className={`flex min-h-44 w-full flex-col items-start gap-3 rounded-xl border-2 p-5 text-left transition-colors ${flipped ? "border-accent bg-surface-2" : "border-line bg-surface hover:border-accent"}`}
      >
        <span className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
          <AskerAvatars people={people} ids={c.personIds} size="md" />
          <span className="min-w-0 flex-1 text-sm">
            <span className="block font-bold text-ink">{askerLine(c, people)}</span>
            {c.detail ? <span className="block text-muted">{c.detail}</span> : null}
          </span>
          {c.mine ? <YoursMark /> : null}
          <SourcePill c={c} />
        </span>
        <span className={flipped ? "max-w-[80ch] text-base leading-relaxed text-ink" : "max-w-[60ch] text-xl leading-snug font-bold text-balance text-ink"}>{flipped ? (answerOf(c) ?? NO_ANSWER) : c.question}</span>
        <span className="mt-auto inline-flex items-center gap-1.5 text-xs text-muted">
          <RotateCcw className="size-3" aria-hidden />
          {flipped && !answerOf(c) ? "Click to turn it back" : answerNote(c)}
        </span>
      </button>
      {c.why || c.when || tools ? (
        <div className="mt-3 space-y-3 border-b border-line pb-3">
          <WhyWhen c={c} people={people} />
          {tools ? <LikelyCardTools c={c} people={people} {...tools} /> : null}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Links c={c} />
        <div className="ml-auto flex items-center gap-3">
          <span className="text-sm text-muted" aria-live="polite">
            {index + 1} of {total}
          </span>
          <button type="button" title="Previous question" onClick={() => go(-1)} disabled={total < 2} className={`${step} border border-line-2 bg-surface text-ink hover:bg-surface-2 disabled:opacity-50`}>
            <ArrowLeft className="size-4" aria-hidden />
            Back
          </button>
          <button type="button" title="Next question" onClick={() => go(1)} disabled={total < 2} className={`${step} bg-accent text-on-accent hover:brightness-110 disabled:opacity-50`}>
            <ArrowRight className="size-4" aria-hidden />
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ c, people, open, onToggle, tools }: { c: CardView; people: PanelPerson[]; open: boolean; onToggle: () => void; tools?: CardTools }) {
  return (
    <li className="border-b border-line last:border-b-0">
      <button type="button" title={open ? "Hide your answer" : "Show your answer"} aria-expanded={open} onClick={onToggle} className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-surface-2">
        {people.length > 1 ? <AskerAvatars people={people} ids={c.personIds} /> : null}
        <span className="min-w-0 flex-1 text-sm font-semibold text-ink">{c.question}</span>
        {c.mine ? <YoursMark /> : null}
        <SourcePill c={c} />
        <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div className="space-y-2 px-5 pb-4">
          <div className="rounded-lg bg-surface-2 px-4 py-3 text-sm">
            <p className="max-w-[90ch] leading-relaxed text-ink">{answerOf(c) ?? NO_ANSWER}</p>
            {answerOf(c) ? <p className="mt-1.5 text-xs text-muted">{answerNote(c)}</p> : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
            <span className="text-sm text-muted">{[askerLine(c, people), c.detail].filter(Boolean).join(" · ")}</span>
            <Links c={c} />
          </div>
          <WhyWhen c={c} people={people} />
          {tools ? <LikelyCardTools c={c} people={people} {...tools} /> : null}
        </div>
      ) : null}
    </li>
  );
}

function AskedDuring({ after }: { after: AfterCallView }) {
  return (
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {after.asked.map((q) => (
        <li key={q.id} className="flex min-h-44 flex-col gap-2.5 rounded-xl border border-line bg-surface p-4">
          <span className="flex items-center justify-between gap-2">
            <span className="rounded-full bg-chip px-2.5 py-0.5 text-xs font-bold text-ink">Asked during</span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${q.expected ? "bg-people-soft text-people" : "bg-product-soft text-product"}`}>{q.expected ? "You expected it" : "Not on your list"}</span>
          </span>
          <span className="text-base leading-snug font-bold text-ink">{q.text}</span>
          {q.answer ? <span className="line-clamp-4 text-sm text-text" title={q.answer}>{q.answer}</span> : null}
          <span className="mt-auto text-xs text-muted">{q.askedBy ? `Asked by ${q.askedBy}` : "From this call"}</span>
        </li>
      ))}
    </ul>
  );
}

function Compare({ after }: { after: AfterCallView }) {
  const cameUp = after.rows.filter((r) => r.asked.length).length;
  const matched = after.rows.filter((r) => r.asked.length);
  const quiet = after.rows.filter((r) => !r.asked.length);
  const small = "inline-flex min-h-8 items-center gap-1 rounded-md border border-line-2 bg-surface px-2 text-xs font-bold text-ink hover:bg-surface-2";
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {cameUp} of {after.rows.length} likely questions came up; {after.unexpected.length} asked in the call {after.unexpected.length === 1 ? "was" : "were"} not on your list. Matches are made by wording: attach
        the ones it missed, or mark a wrong match as not the same.
      </p>
      <div className="table-wrap relative overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="bg-surface-2 text-xs font-bold tracking-wide text-muted uppercase">
            <tr>
              <th className="w-1/2 px-3 py-2">Before: likely questions</th>
              <th className="px-3 py-2">Asked in the call</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line align-top">
            {matched.map((r) => (
              <tr key={r.key}>
                <td className="px-3 py-2.5">
                  <div className="font-semibold text-ink">{r.question}</div>
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${TONE[r.source]}`}>{r.sourceLabel}</span>
                </td>
                <td className="space-y-2 px-3 py-2.5">
                  {r.asked.map((a) => (
                    <div key={a.id}>
                      <div className="text-ink">{a.text}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${LEVEL[a.level].tone}`}>
                          {LEVEL[a.level].label}
                          {a.level === "similar" ? ` · ${a.percent}% alike` : ""}
                        </span>
                        {a.askedBy ? <span className="text-xs text-muted">{a.askedBy}</span> : null}
                        <form action={after.attach}>
                          <input type="hidden" name="askedId" value={a.id} />
                          <input type="hidden" name="before" value={a.level === "attached" ? "auto" : ""} />
                          <button type="submit" className={small} title={a.level === "attached" ? "Undo your attachment and let the wording decide" : "These are not the same question: move it to Not on your list"}>
                            <Unlink className="size-3" aria-hidden />
                            {a.level === "attached" ? "Detach" : "Not the same"}
                          </button>
                        </form>
                      </div>
                    </div>
                  ))}
                </td>
              </tr>
            ))}
            {after.unexpected.map((q) => (
              <tr key={q.id}>
                <td className="px-3 py-2.5">
                  <form action={after.attach} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="askedId" value={q.id} />
                    <select name="before" defaultValue="" required aria-label={`Attach "${q.text.slice(0, 60)}" to a likely question`} className="min-h-8 max-w-full min-w-0 flex-1 rounded-md border border-line-2 bg-surface px-2 text-xs text-ink">
                      <option value="" disabled>
                        Attach to a likely question…
                      </option>
                      {after.rows.map((r) => (
                        <option key={r.key} value={r.question}>
                          {r.question.length > 90 ? `${r.question.slice(0, 88)}…` : r.question}
                        </option>
                      ))}
                    </select>
                    <button type="submit" className={small} title="Attach this asked question to the likely question you picked">
                      <Link2 className="size-3" aria-hidden />
                      Attach
                    </button>
                  </form>
                </td>
                <td className="px-3 py-2.5">
                  <div className="text-ink">{q.text}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-product-soft px-2 py-0.5 text-[11px] font-bold text-product">Not on your list</span>
                    {q.askedBy ? <span className="text-xs text-muted">{q.askedBy}</span> : null}
                  </div>
                </td>
              </tr>
            ))}
            {quiet.map((r) => (
              <tr key={r.key}>
                <td className="px-3 py-2.5">
                  <div className="font-semibold text-ink">{r.question}</div>
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${TONE[r.source]}`}>{r.sourceLabel}</span>
                </td>
                <td className="px-3 py-2.5 text-muted">Did not come up</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FilterChip({ active, onClick, children, title }: { active: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button title={title ?? (active ? "Show every card again" : "Show only these cards")}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold ${active ? "bg-accent text-on-accent" : "border border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
    >
      {children}
    </button>
  );
}
