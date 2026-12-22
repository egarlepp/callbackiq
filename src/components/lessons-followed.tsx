import Link from "next/link";
import type { LessonCallResult, LessonFinding } from "@/lib/db/schema";
import { formatClock } from "@/lib/ingest/transcript-times";
import { formatDate } from "@/lib/jobs/calendar";
import { type CallLessonScore, rateOf } from "@/lib/services/lesson-score";
import { Chip, tableClass, tableWrapClass, tdClass, thClass } from "./ui";

/*
 * How a call went against the lessons learned: one row per lesson, and the
 * same score across calls. Used by the interview page, the job page and the
 * Lessons learned page.
 */

const toneOf = (rate: number): "people" | "product" | "danger" => (rate >= 0.8 ? "people" : rate >= 0.5 ? "product" : "danger");
const BAR: Record<"people" | "product" | "danger", string> = { people: "bg-people", product: "bg-product", danger: "bg-danger" };
const TEXT: Record<"people" | "product" | "danger", string> = { people: "text-people", product: "text-product", danger: "text-danger" };

export function RateBar({ rate, className = "" }: { rate: number; className?: string }) {
  return (
    <div className={`h-2 overflow-hidden rounded-full bg-chip ${className}`} aria-hidden>
      <div className={`h-full rounded-full ${BAR[toneOf(rate)]}`} style={{ width: `${Math.max(2, Math.round(rate * 100))}%` }} />
    </div>
  );
}

/** "52%" in the color of how it went; a dash when no lesson came up. */
export function FollowedPercent({ percent, className = "" }: { percent: number | null; className?: string }) {
  return percent === null ? <span className={`text-muted ${className}`}>Nothing came up</span> : <span className={`${TEXT[toneOf(percent / 100)]} ${className}`}>{percent}%</span>;
}

function Kept({ r }: { r: LessonCallResult }) {
  const rate = rateOf(r);
  if (rate === null) return r.counted ? <Chip>Not counted</Chip> : <Chip>Didn&apos;t come up</Chip>;
  if (r.kind === "call") {
    if (r.counted) return <Chip tone={rate === 1 ? "people" : "danger"}>{r.counted}</Chip>;
    return rate === 1 ? <Chip tone="people">Kept</Chip> : <Chip tone="danger">{r.missed.length > 1 ? `${r.missed.length} slips` : "Missed"}</Chip>;
  }
  return (
    <div className="min-w-28">
      <span className="font-bold text-ink">
        {r.kept} of {r.applicable}
      </span>
      <RateBar rate={rate} className="mt-1.5" />
    </div>
  );
}

function Finding({ f, startMs, exact, label }: { f: LessonFinding; startMs: readonly number[]; exact: boolean; label: string }) {
  return (
    <li>
      <span className="font-semibold text-ink">
        {label} at {(f.at?.exact ?? exact) ? "" : "about "}
        {formatClock(f.at?.ms ?? startMs[f.part] ?? 0)}
      </span>
      {f.quote ? <span className="italic"> &ldquo;{f.quote}&rdquo;</span> : null}
      {f.note ? <span> {f.note}</span> : null}
    </li>
  );
}

/** One row per lesson: how often it was kept, and where it showed. */
export function LessonBreakdown({ results, startMs, exact }: { results: readonly LessonCallResult[]; startMs: readonly number[]; exact: boolean }) {
  return (
    <div className={tableWrapClass}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>Lesson</th>
            <th className={thClass}>Kept</th>
            <th className={thClass}>Where it showed</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r, i) => (
            <tr key={r.lessonId ?? i}>
              <td className={`${tdClass} w-[28%] font-bold text-ink`}>
                {r.title}
                {r.counted ? <span className="mt-1 block text-xs font-normal text-muted">Counted by the app, no AI</span> : null}
              </td>
              <td className={`${tdClass} w-[14%]`}>
                <Kept r={r} />
              </td>
              <td className={`${tdClass} text-text`}>
                {r.summary ? <p>{r.summary}</p> : null}
                {r.missed.length || r.best ? (
                  <ul className="mt-1.5 space-y-1 text-[13px] text-muted">
                    {r.missed.map((f, k) => (
                      <Finding key={k} f={f} startMs={startMs} exact={exact} label={r.kind === "call" ? (r.counted ? "Most" : "Slip") : "Missed"} />
                    ))}
                    {r.best ? <Finding f={r.best} startMs={startMs} exact={exact} label="Best" /> : null}
                  </ul>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Lessons followed call by call, newest first. */
export function CallScoresTable({ calls, showJob = true }: { calls: readonly CallLessonScore[]; showJob?: boolean }) {
  return (
    <div className={tableWrapClass}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>Call</th>
            {showJob ? <th className={thClass}>Job</th> : null}
            <th className={thClass}>Lessons followed</th>
            <th className={thClass}>Weakest lesson</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.roundId}>
              <td className={tdClass}>
                <Link href={`/jobs/${c.roleId}/interview/${c.roundId}?tab=after#lessons`} title={`Open the lessons breakdown for ${c.round}`} className="font-bold text-ink hover:underline">
                  {c.round}
                </Link>
                <div className="text-xs text-muted">{formatDate(c.date)}</div>
              </td>
              {showJob ? (
                <td className={tdClass}>
                  {c.company ?? c.job}
                  {c.company ? <div className="text-xs text-muted">{c.job}</div> : null}
                </td>
              ) : null}
              <td className={`${tdClass} min-w-36`}>
                <FollowedPercent percent={c.followed.percent} className="font-bold" />
                {c.followed.percent !== null ? <RateBar rate={c.followed.percent / 100} className="mt-1.5" /> : null}
                <div className="mt-1 text-xs text-muted">
                  {c.followed.fullyKept} of {c.followed.counted} fully kept
                </div>
              </td>
              <td className={tdClass}>{c.followed.weakest ?? <span className="text-muted">None missed</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
