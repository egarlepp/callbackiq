"use client";

import { GitCompareArrows, Link2, Mic, RotateCcw, Unlink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { startPracticeAction } from "@/app/practice/actions";

export type CardTone = "asked_before" | "job_description" | "cheat_sheet" | "knockout";

export interface CardView {
  key: string;
  question: string;
  source: CardTone;
  sourceLabel: string;
  detail: string | null;
  questionId: string | null;
  best: { id: string; verified: boolean; methodology: string; text: string; stale: boolean } | null;
  sheetText: string | null;
}

const TONE: Record<CardTone, string> = {
  asked_before: "bg-product-soft text-product",
  job_description: "bg-process-soft text-process",
  cheat_sheet: "bg-people-soft text-people",
  knockout: "bg-danger-soft text-danger",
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

type Filter = CardTone | "all" | "during" | "compare";

/**
 * Likely questions as cards: the front is the question, a click turns it to
 * the best answer. Once the call's questions are in the bank, "Asked during"
 * lists them and "Compare" sets them beside the likely ones.
 */
export function QuestionCards({ cards, after, initial }: { cards: CardView[]; after?: AfterCallView; initial?: "during" | "compare" }) {
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>(initial && after?.asked.length ? initial : "all");
  const tones = [...new Set(cards.map((c) => c.source))];
  const shown = filter === "all" ? cards : cards.filter((c) => c.source === filter);
  const hasAfter = Boolean(after?.asked.length);

  if (!cards.length && !hasAfter) {
    return (
      <p className="text-sm text-muted">
        No likely questions yet. They come from earlier interviews for this job, the cheat sheet, and the job description once it is analyzed under Targeting.
      </p>
    );
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show questions from">
        <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
          All {cards.length}
        </FilterChip>
        {tones.map((t) => (
          <FilterChip key={t} active={filter === t} onClick={() => setFilter(t)}>
            {cards.find((c) => c.source === t)?.sourceLabel}
          </FilterChip>
        ))}
        {after && hasAfter ? (
          <>
            <FilterChip active={filter === "during"} onClick={() => setFilter(filter === "during" ? "all" : "during")} title="Show the questions asked in this call">
              Asked during {after.asked.length}
            </FilterChip>
            <FilterChip active={filter === "compare"} onClick={() => setFilter(filter === "compare" ? "all" : "compare")} title="Set the likely questions beside the ones asked in this call">
              <GitCompareArrows className="mr-1 inline size-3.5" aria-hidden />
              Compare
            </FilterChip>
          </>
        ) : null}
      </div>
      {after && filter === "during" ? <AskedDuring after={after} /> : null}
      {after && filter === "compare" ? <Compare after={after} /> : null}
      <ul className={`grid gap-3 md:grid-cols-2 xl:grid-cols-3 ${filter === "during" || filter === "compare" ? "hidden" : ""}`}>
        {shown.map((c) => {
          const back = open === c.key;
          const answer = c.best?.text ?? c.sheetText;
          return (
            <li key={c.key}>
              <button title={back ? "Flip back to the question" : "Flip to see your answer and notes"}
                type="button"
                aria-expanded={back}
                onClick={() => setOpen(back ? null : c.key)}
                className={`flex min-h-44 w-full flex-col items-start gap-2.5 rounded-xl p-4 text-left transition-colors ${
                  back ? "border-2 border-accent bg-surface-2" : "border border-line bg-surface hover:border-accent"
                }`}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE[c.source]}`}>{c.sourceLabel}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-muted">
                    <RotateCcw className="size-3" aria-hidden />
                    {back ? "Your answer" : "Question"}
                  </span>
                </span>
                {back ? (
                  <span className="text-sm leading-relaxed text-ink">
                    {answer ?? "No best answer saved yet. Practice it out loud, then save your best attempt to the Library."}
                  </span>
                ) : (
                  <span className="text-base leading-snug font-bold text-ink">{c.question}</span>
                )}
                <span className="mt-auto text-xs text-muted">
                  {back
                    ? c.best
                      ? `${c.best.verified ? "Verified" : "Draft"} best answer · ${c.best.methodology === "demo" ? "Outcome first" : "Classic (STAR)"}${c.best.stale ? " · facts changed" : ""}`
                      : c.sheetText
                        ? "From the cheat sheet"
                        : ""
                    : (c.detail ?? (c.best ? (c.best.verified ? "Verified best answer" : "Draft best answer") : "No best answer yet"))}
                </span>
              </button>
              {back ? (
                <div className="mt-1.5 flex gap-4 px-1 text-xs font-bold">
                  {c.best ? (
                    <Link href={`/library/${c.best.id}`} className="text-accent-text hover:underline">
                      Open in the Library
                    </Link>
                  ) : null}
                  {c.questionId ? (
                    <form action={startPracticeAction}>
                      <input type="hidden" name="question" value={c.questionId} />
                      <input type="hidden" name="methodology" value={c.best?.methodology === "demo" ? "demo" : "classic"} />
                      <button title="Practice this question out loud" type="submit" className="inline-flex items-center gap-1 text-accent-text hover:underline">
                        <Mic className="size-3" aria-hidden />
                        Practice out loud
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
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
      className={`min-h-9 rounded-full px-3 text-xs font-bold ${active ? "bg-accent text-on-accent" : "border border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
    >
      {children}
    </button>
  );
}
