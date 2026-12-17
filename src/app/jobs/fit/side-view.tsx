"use client";

import { FileText, Target } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { PostingView } from "@/components/posting-view";
import type { PostingBlock } from "@/lib/jobs/posting";

export interface SideCompetency {
  name: string;
  weightLabel: string;
  tone: "good" | "fair" | "poor";
  questions: number;
  practiced: number;
  score: number | null;
  best: number;
  /** The questions that test it, most relevant first. */
  list: { id: string; text: string; status: "ready" | "draft" | "practiced" | "predicted" | "new" }[];
  href: string;
}

const DOT = { good: "bg-people", fair: "bg-product", poor: "bg-danger" } as const;
const STATUS = {
  ready: { label: "Best answer", cls: "bg-people-soft text-people" },
  draft: { label: "Draft", cls: "bg-product-soft text-product" },
  practiced: { label: "Practiced", cls: "border border-line-2 text-muted" },
  predicted: { label: "Predicted", cls: "border border-line-2 text-muted" },
  new: { label: "New", cls: "border border-line-2 text-muted" },
} as const;

/**
 * Job Fit, view 2: the posting with the evidence for each competency marked,
 * and the competencies beside it. Picking either side lights up both and
 * opens that competency's questions in place.
 */
export function SideBySideView({
  posting,
  competencies,
  downloads,
  editHref,
}: {
  posting: PostingBlock[];
  competencies: SideCompetency[];
  downloads: ReactNode;
  editHref: string;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const toggle = (i: number) => setPicked((p) => (p === i ? null : i));
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <section className="card overflow-hidden rounded-xl border border-line bg-surface">
        <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            <FileText className="size-5 text-accent-text" aria-hidden />
            The posting
          </h2>
          {downloads}
        </div>
        <PostingView
          className="px-5 py-4"
          blocks={posting}
          renderHit={(piece, node, key) => {
            const c = piece.competency as number;
            return (
              // A span, not a button element: buttons can't wrap across lines, which split each bullet in two.
              <span
                key={key}
                role="button"
                tabIndex={0}
                onClick={() => toggle(c)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggle(c);
                  }
                }}
                title={`Evidence for ${competencies[c]?.name ?? "a competency"}: show its questions`}
                className={`cursor-pointer rounded-sm border-b-2 px-0.5 text-ink box-decoration-clone ${picked === c ? "border-accent bg-accent/20" : "border-product bg-product-soft hover:bg-accent/15"}`}
              >
                {node}
              </span>
            );
          }}
        />
      </section>

      <section className="card overflow-hidden rounded-xl border border-line bg-surface">
        <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            <Target className="size-5 text-accent-text" aria-hidden />
            What it asks for
          </h2>
          <Link href={editHref} className="text-sm font-bold text-accent-text hover:underline">
            Edit competencies
          </Link>
        </div>
        <ul className="divide-y divide-line">
          {competencies.map((c, i) => {
            const on = picked === i;
            return (
              <li key={c.name} className={on ? "bg-accent/10" : ""}>
                <button
                  type="button"
                  onClick={() => toggle(i)}
                  aria-expanded={on}
                  title={on ? `Hide the questions for ${c.name}` : `Show the questions for ${c.name} and its evidence in the posting`}
                  className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-surface-2"
                >
                  <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${c.questions ? DOT[c.tone] : "bg-danger"}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-ink">{c.name}</span>
                    <span className="block text-xs text-muted">
                      {c.questions ? (
                        `${c.questions} ${c.questions === 1 ? "question" : "questions"} · ${c.practiced} practiced · score ${c.score ?? "–"} · ${c.best} best ${c.best === 1 ? "answer" : "answers"}`
                      ) : (
                        <span className="font-bold text-danger">No questions yet</span>
                      )}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full border border-line-2 px-2.5 py-0.5 text-xs font-bold text-muted">{c.weightLabel}</span>
                </button>
                {on && c.list.length ? (
                  <div className="px-5 pb-4 pl-10">
                    <ul className="space-y-1.5 text-sm">
                      {c.list.map((q) => (
                        <li key={q.id} className="flex flex-wrap items-baseline gap-2">
                          <span>{q.text}</span>
                          <span className={`rounded-full px-2 text-xs font-bold ${STATUS[q.status].cls}`}>{STATUS[q.status].label}</span>
                        </li>
                      ))}
                    </ul>
                    <Link href={c.href} className="mt-2 inline-block text-sm font-bold text-accent-text hover:underline">
                      Open these in the questions table
                    </Link>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
