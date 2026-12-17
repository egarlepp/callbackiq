import { Gauge, Mic, TrendingDown, TrendingUp, Minus } from "lucide-react";
import Link from "next/link";
import { startPracticeAction } from "@/app/practice/actions";
import { CATEGORY_LABELS, METHODOLOGY_LABELS } from "@/components/ui";
import type { LastAnswerCard, rubricPreview } from "@/lib/services/last-answer";

/*
 * Home, right column: the latest scored practice answer through the rubric
 * that scored it. Every dimension as a bar, weakest first; the trend against
 * the last few answers; the one fix for next time; a mic to answer it again.
 */

export function ScoreRing({ score }: { score: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * c;
  return (
    <svg
      width="84"
      height="84"
      viewBox="0 0 84 84"
      role="img"
      aria-label={`Score ${score} of 100`}
      className="shrink-0"
    >
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke="var(--line)"
        strokeWidth="8"
      />
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="8"
        strokeDasharray={`${filled} ${c}`}
        strokeLinecap="round"
        transform="rotate(-90 42 42)"
      />
      <text
        x="42"
        y="49"
        textAnchor="middle"
        fontSize="22"
        fontWeight="800"
        fill="var(--ink)"
      >
        {score}
      </text>
    </svg>
  );
}

function rubricLabel(category: string, methodology: string): string {
  return `${CATEGORY_LABELS[category] ?? category} rubric · ${METHODOLOGY_LABELS[methodology] ?? methodology}`;
}

function Trend({ trend }: { trend: LastAnswerCard["trend"] }) {
  if (!trend) return <span>Your first scored answer.</span>;
  const span =
    trend.count === 1 ? "your last answer" : `your last ${trend.count}`;
  const { delta } = trend;
  const Icon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  const words =
    delta > 0
      ? `Up ${delta} on ${span}`
      : delta < 0
        ? `Down ${-delta} on ${span}`
        : `Level with ${span}`;
  return (
    <span
      className={`inline-flex items-center gap-1 font-semibold ${delta > 0 ? "text-accent-text" : delta < 0 ? "text-[#B4532A] dark:text-[#F08A7E]" : ""}`}
    >
      <Icon className="size-4" aria-hidden />
      {words}{" "}
      <span className="font-normal text-muted">(average {trend.average})</span>
    </span>
  );
}

function Bars({ dimensions }: { dimensions: LastAnswerCard["dimensions"] }) {
  return (
    <ul
      className="flex flex-col gap-2"
      aria-label="Score by dimension, weakest first"
    >
      {dimensions.map((d, i) => (
        <li key={d.key} className="text-[13px]">
          <div className="flex justify-between gap-2">
            <span className={i === 0 ? "font-bold text-ink" : "text-ink"}>
              {d.name}
            </span>
            <span className="font-semibold">{d.score}/5</span>
          </div>
          <div
            className="mt-1 h-1.5 rounded-full bg-line"
            role="meter"
            aria-valuemin={1}
            aria-valuemax={5}
            aria-valuenow={d.score}
            aria-label={`${d.name}: ${d.score} of 5`}
          >
            <div
              className={`h-full rounded-full ${i === 0 && d.score < 4 ? "bg-[#D08A2E]" : "bg-accent"}`}
              style={{ width: `${(d.score / 5) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function HomeLastAnswer({
  last,
  preview,
}: {
  last: LastAnswerCard | null;
  preview: ReturnType<typeof rubricPreview>;
}) {
  return (
    <section
      aria-labelledby="last-answer-title"
      className="card flex flex-col gap-3.5 overflow-hidden rounded-xl border border-line bg-surface p-5"
    >
      <div className="card-bar -mx-5 -mt-5 flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <h2
          id="last-answer-title"
          className="flex items-center gap-2 text-[17px] font-bold"
        >
          <Gauge className="size-5 shrink-0 text-accent-text" aria-hidden />
          Last answer
        </h2>
        {last ? null : (
          <span className="text-xs text-muted">Not scored yet</span>
        )}
      </div>
      {last ? (
        <>
          <div className="flex items-center gap-4">
            <ScoreRing score={last.score} />
            <div className="min-w-0">
              <div className="font-bold text-ink">{last.questionText}</div>
              <div className="mt-0.5 text-[13px]">
                {rubricLabel(last.category, last.methodology)}
              </div>
              <div className="mt-1 text-[13px]">
                <Trend trend={last.trend} />
              </div>
            </div>
          </div>
          {last.dimensions.length ? (
            <Bars dimensions={last.dimensions} />
          ) : null}
          {last.fix ? (
            <div className="rounded-lg bg-field px-3.5 py-3 text-sm">
              <div className="text-xs font-bold tracking-[0.1em] text-muted uppercase">
                Next time
              </div>
              <p className="mt-1 text-ink">
                {last.fix.dimension ? (
                  <span className="font-semibold">
                    Aim for a 5 on {last.fix.dimension}:{" "}
                  </span>
                ) : null}
                {last.fix.text}
              </p>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <form action={startPracticeAction}>
              <input type="hidden" name="question" value={last.questionId} />
              <input
                type="hidden"
                name="methodology"
                value={last.methodology}
              />
              <button
                type="submit"
                title="Answer this question out loud again"
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-bold text-on-accent hover:brightness-110"
              >
                <Mic className="size-4" aria-hidden />
                Answer it again
              </button>
            </form>
            <Link
              href={`/practice/attempts/${last.attemptId}`}
              className="text-sm font-bold text-accent-text underline"
            >
              See feedback
            </Link>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm">
            Here&apos;s what a scored answer will show
            {preview ? (
              <>
                , using the {rubricLabel(preview.category, preview.methodology)}
                :
              </>
            ) : (
              "."
            )}
          </p>
          {preview ? (
            <ul className="flex flex-wrap gap-1.5">
              {preview.dimensions.map((name) => (
                <li
                  key={name}
                  className="rounded-md bg-field px-2.5 py-1 text-xs font-semibold text-ink"
                >
                  {name}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="border-t border-dashed border-line pt-3 text-sm">
            A score out of 100, a bar for each of these, your trend over your
            last answers, and the one fix to make next time.
          </p>
          <Link
            href="/practice"
            className="text-sm font-bold text-accent-text underline"
          >
            Answer your first question
          </Link>
        </>
      )}
    </section>
  );
}
