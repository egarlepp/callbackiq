import Link from "next/link";
import { tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { formatClock } from "@/lib/ingest/transcript-times";
import { callLengthPhrase } from "@/lib/jobs/call-length";
import type { TranscriptShow } from "@/lib/services/transcript-sections";

/*
 * The run of show you planned beside the one the call actually had, one row
 * per section in the order the call went, with how far each planned part ran
 * over or under. Each section links to its parts in Who said what.
 */

const mins = (ms: number) => {
  const m = ms / 60_000;
  return m < 1 ? "<1" : String(Math.round(m));
};

function Over({ minutes }: { minutes: number | null }) {
  if (minutes === null) return <span className="text-muted">·</span>;
  if (minutes === 0) return <span className="font-semibold text-people">On plan</span>;
  return minutes > 0 ? (
    <span className="font-semibold text-danger">+{minutes} min</span>
  ) : (
    <span className="font-semibold text-process">{minutes} min</span>
  );
}

export function RunOfShowCompare({ show }: { show: TranscriptShow }) {
  if (!show.sections) return null;
  const about = show.exact ? "" : "~";
  const hasPlan = show.rows.some((r) => r.planned);
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">
        {hasPlan ? `Planned ${show.plannedMinutes} min, ` : null}
        the call ran {about}
        {show.actualMinutes} min in {show.sections.length} {show.sections.length === 1 ? "section" : "sections"}
        {show.overtimeMinutes > 0 ? (
          <>
            ,{" "}
            <span className="rounded bg-product-soft px-1.5 py-0.5 font-bold text-product">
              {about}
              {show.overtimeMinutes} min over time
            </span>
          </>
        ) : null}
        {"."}
        {show.exact ? " Times from the recording." : " Times are estimated from the word count, so they drift."}
        {show.call ? ` Over time is measured from ${callLengthPhrase(show.call)}.` : null}
        {show.outdated ? " The transcript changed since it was split; split it again to line the sections up." : null}
        {show.planChanged ? " Your plan changed since; split again to compare with the new one." : null}
      </p>
      <div className={tableWrapClass}>
        <table className={tableClass}>
          <thead>
            <tr>
              {hasPlan ? <th className={thClass}>Planned</th> : null}
              <th className={thClass}>What happened</th>
              <th className={thClass}>When</th>
              <th className={thClass}>Took</th>
              {hasPlan ? <th className={thClass}>Against plan</th> : null}
            </tr>
          </thead>
          <tbody>
            {show.rows.map((r, k) => (
              <tr key={k} className={r.overtimeMs > 0 && r.actual && r.overtimeMs >= r.actual.endMs - r.actual.startMs ? "!bg-product-soft" : undefined}>
                {hasPlan ? (
                  <td className={tdClass}>
                    {r.planned ? (
                      <>
                        <div className={r.again ? "text-muted" : "font-semibold text-ink"}>
                          {r.again ? `Back to ${r.planned.title}` : r.planned.title}
                        </div>
                        {r.again ? null : (
                          <div className="text-xs text-muted">
                            {r.planned.startMinute}–{r.planned.startMinute + r.planned.minutes} min · {r.planned.minutes} min
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="text-xs font-semibold text-accent-text">Not in the plan</span>
                    )}
                  </td>
                ) : null}
                <td className={tdClass}>
                  {r.actual ? (
                    <>
                      <Link
                        href={`/sources/${show.docId}?section=${r.actual.index}#speakers`}
                        title={`Show only the "${r.actual.title}" parts in Who said what`}
                        className="font-semibold text-accent-text hover:underline"
                      >
                        {r.actual.title}
                      </Link>
                      {r.actual.summary ? <p className="text-sm text-ink">{r.actual.summary}</p> : null}
                    </>
                  ) : (
                    <span className="text-muted">Didn&apos;t come up</span>
                  )}
                </td>
                <td className={`${tdClass} whitespace-nowrap tabular-nums`}>
                  {r.actual ? `${about}${formatClock(r.actual.startMs)}–${formatClock(r.actual.endMs)}` : "·"}
                  {r.overtimeMs > 0 ? (
                    <div className="mt-0.5 text-xs font-bold text-product" title="How much of this section ran past the planned end of the call">
                      {r.actual && r.overtimeMs >= r.actual.endMs - r.actual.startMs ? "Over time" : `${mins(r.overtimeMs)} min over time`}
                    </div>
                  ) : null}
                </td>
                <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{r.actual ? `${mins(r.actual.endMs - r.actual.startMs)} min` : "·"}</td>
                {hasPlan ? (
                  <td className={`${tdClass} whitespace-nowrap`}>
                    <Over minutes={r.overMinutes} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
