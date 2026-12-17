import { Building2, Star } from "lucide-react";
import Link from "next/link";
import { formatDate } from "@/lib/jobs/calendar";
import { interviewHref } from "@/lib/links";
import type { AskedRecord } from "@/lib/services/ask-library";
import { setUsefulAction } from "./actions";

/** The star that marks what they said as worth reusing. */
export function UsefulStar({ record, back }: { record: AskedRecord; back: string }) {
  return (
    <form action={setUsefulAction.bind(null, record.id, !record.useful)}>
      <input type="hidden" name="back" value={back} />
      <button
        type="submit"
        title={record.useful ? "Useful: click to unmark this answer" : "Mark this answer as useful, worth reusing in your own answers"}
        aria-pressed={record.useful}
        className={`inline-flex items-center gap-1 text-xs font-semibold ${record.useful ? "text-product" : "text-muted hover:text-ink"}`}
      >
        <Star aria-hidden className={`size-3.5 ${record.useful ? "fill-current" : ""}`} />
        {record.useful ? "Useful" : "Mark useful"}
      </button>
    </form>
  );
}

const where = (a: AskedRecord) => [a.company ?? a.jobTitle, a.roundName].filter(Boolean).join(" · ");

/** What the interviewers said to one question, newest first, as cards (Table) or a timeline (Lists). */
export function SaidList({ asked, back, layout }: { asked: readonly AskedRecord[]; back: string; layout: "cards" | "timeline" }) {
  if (!asked.length) return <p className="text-sm text-muted">Not asked in an interview yet. Tick it off on an interview&apos;s After tab once you have.</p>;
  if (layout === "timeline") {
    return (
      <ol className="ml-1.5 space-y-3 border-l-2 border-line pl-4">
        {asked.map((a) => (
          <li key={a.id} className="relative">
            <span aria-hidden className="absolute top-1 -left-[23px] size-2.5 rounded-full bg-accent" />
            <Link href={`${interviewHref(a.roleId, a.roundId)}?tab=after#asked-back`} className="text-xs font-bold text-accent-text hover:underline">
              {where(a)} · {formatDate(a.date)}
            </Link>
            {a.answeredBy ? <div className="text-xs text-muted">{a.answeredBy}</div> : null}
            <div className="mt-0.5 text-sm text-ink">{a.answer ? `“${a.answer}”` : <span className="text-muted">Asked; no answer noted.</span>}</div>
            {a.answer ? (
              <div className="mt-1">
                <UsefulStar record={a} back={back} />
              </div>
            ) : null}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ul className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
      {asked.map((a) => (
        <li key={a.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
          <Link href={`${interviewHref(a.roleId, a.roundId)}?tab=after#asked-back`} className="flex items-center gap-1.5 text-xs font-bold text-accent-text hover:underline">
            <Building2 aria-hidden className="size-3.5 shrink-0" />
            {where(a)} · {formatDate(a.date)}
          </Link>
          <div className="mt-1 text-ink">{a.answer ? `“${a.answer}”` : <span className="text-muted">Asked; no answer noted.</span>}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted">
            {a.answer ? <UsefulStar record={a} back={back} /> : null}
            {a.answeredBy ? <span>Answered by {a.answeredBy}</span> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
