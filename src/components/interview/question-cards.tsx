"use client";

import { Mic, RotateCcw } from "lucide-react";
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

/** Likely questions as cards: the front is the question, a click turns it to the best answer. */
export function QuestionCards({ cards }: { cards: CardView[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<CardTone | "all">("all");
  const tones = [...new Set(cards.map((c) => c.source))];
  const shown = filter === "all" ? cards : cards.filter((c) => c.source === filter);

  if (!cards.length) {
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
      </div>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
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
                      ? `${c.best.verified ? "Verified" : "Draft"} best answer · ${c.best.methodology === "demo" ? "Demo" : "Classic (STAR)"}${c.best.stale ? " · facts changed" : ""}`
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

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={active ? "Show every card again" : "Show only these cards"}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-9 rounded-full px-3 text-xs font-bold ${active ? "bg-accent text-on-accent" : "border border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
    >
      {children}
    </button>
  );
}
