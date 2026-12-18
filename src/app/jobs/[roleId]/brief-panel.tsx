import { ChevronDown, Eye, Info, Save, Scissors } from "lucide-react";
import { saveBriefAction } from "../prep-actions";
import { SubmitButton } from "@/components/submit-button";
import { Chip, inputClass } from "@/components/ui";
import { MAX_BRIEF_CHARS, MAX_NOTES_CHARS, SECTION_CAPS, type JobBrief } from "@/lib/jobs/brief";

/**
 * "What Claude sees": the exact job brief sent with this job's Claude calls,
 * each line marked by where it came from, with sections the user can turn off
 * and their own notes.
 */
export function BriefPanel({ roleId, brief, notes, open = false }: { roleId: string; brief: JobBrief; notes: string | null; open?: boolean }) {
  const size = brief.text?.length ?? 0;
  const pct = Math.min(100, Math.round((size / MAX_BRIEF_CHARS) * 100));
  const cut = brief.cutChars > 0;
  const n = (v: number) => v.toLocaleString("en-US");
  const meterTitle = `${n(size)} of ${n(MAX_BRIEF_CHARS)} characters sent to Claude${cut ? `; ${n(brief.cutChars)} characters left out to fit` : ""}`;
  return (
    <details id="brief" open={open} className="card group scroll-mt-4 overflow-hidden rounded-xl border border-line bg-surface">
      <summary className="card-bar flex cursor-pointer list-none items-center gap-2 px-5 py-4 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            <Eye className="size-5 text-accent-text" aria-hidden />
            What Claude sees
          </h2>
          {size ? (
            <span title={meterTitle} className="mt-1.5 flex items-center gap-2 pl-7">
              <span className="block h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-line" aria-hidden>
                <span className={`block h-full rounded-full ${cut ? "bg-product" : "bg-accent"}`} style={{ width: `${pct}%` }} />
              </span>
              <span className={`whitespace-nowrap text-xs font-bold tabular-nums ${cut ? "text-product" : "text-ink"}`}>
                {n(size)} / {n(MAX_BRIEF_CHARS)}
                {cut ? <span className="font-semibold"> · {n(brief.cutChars)} left out</span> : null}
              </span>
            </span>
          ) : (
            <span className="mt-1 block pl-7 text-xs text-muted">Nothing yet</span>
          )}
        </div>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <p className="border-t border-line px-5 pt-4 text-xs text-muted">
        Sent only with this job&apos;s suggested answers, mock interview follow-ups and debriefs, and thank-you drafts. It shapes
        relevance, never claims about you: those still cite your verified facts only. Pay, the cover letter and what&apos;s in it for you are never sent.
      </p>
      <div className={`mx-5 mt-3 flex gap-2 rounded-lg px-3 py-2 text-xs ${cut ? "bg-product-soft text-ink" : "bg-surface-2 text-muted"}`}>
        <Info className={`mt-px size-3.5 shrink-0 ${cut ? "text-product" : "text-muted"}`} aria-hidden />
        <span>
          <b className="text-ink">
            {n(size)} of {n(MAX_BRIEF_CHARS)} characters (about {n(Math.round(size / 4))} tokens).
          </b>{" "}
          The limit keeps each Claude call small and on topic. It never blocks saving: anything over it, or over a section&apos;s own limit, is
          left out of what is sent and shown below each section.
          {cut ? ` Right now ${n(brief.cutChars)} characters are left out. Turn off a section you need less to make room for the rest.` : ""}
        </span>
      </div>
      <form action={saveBriefAction.bind(null, roleId)} className="space-y-4 p-5">
        {brief.sections.map((s) => (
          <div key={s.key} className={s.included ? "" : "opacity-60"}>
            <div className="flex items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold text-ink">
                {s.label}
                <span className="whitespace-nowrap">
                  <Chip tone={s.source === "you" ? "product" : s.source === "web research" ? "process" : undefined}>{s.source}</Chip>
                </span>
              </span>
              {s.key === "job" ? (
                <span className="text-xs text-muted">always</span>
              ) : (
                <label className="flex shrink-0 items-center gap-1.5 text-xs font-semibold">
                  <input type="checkbox" name={`include-${s.key}`} defaultChecked={!s.off} className="size-4 accent-[var(--accent)]" />
                  Send
                </label>
              )}
            </div>
            {s.key === "notes" ? (
              <textarea
                name="notes"
                rows={4}
                maxLength={MAX_NOTES_CHARS}
                defaultValue={notes ?? ""}
                className={`${inputClass} mt-2`}
                placeholder="What Claude should keep in mind for this job, such as: they care most about forecasting; the panel is all engineers."
              />
            ) : s.lines.length ? (
              <ul className="mt-1.5 space-y-1 text-[13px]">
                {s.lines.map((l, i) => (
                  <li key={i} className="border-l-2 border-line-2 pl-2.5">
                    {l}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-muted">Nothing yet.</p>
            )}
            {s.cut.length && !s.off ? (
              <details className="mt-1.5 text-xs">
                <summary className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-product">
                  <Scissors className="size-3.5" aria-hidden />
                  {n(s.cut.reduce((t, c) => t + c.length, 0))} characters not sent (
                  {s.cutBy === "section" ? `this section's limit is ${n(SECTION_CAPS[s.key])}` : "the overall limit was reached"}). Show them
                </summary>
                <ul className="mt-1.5 space-y-1 text-[13px] text-muted">
                  {s.cut.map((c, i) => (
                    <li key={i} className="border-l-2 border-dashed border-product/50 pl-2.5">
                      {c}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <span className={`text-xs font-semibold tabular-nums ${cut ? "text-product" : "text-muted"}`}>
            {n(size)} of {n(MAX_BRIEF_CHARS)} characters sent{cut ? `, ${n(brief.cutChars)} left out` : ""}
          </span>
          <SubmitButton title="Save what Claude knows about this job" icon={<Save />} variant="secondary" pending="Saving…">
            Save
          </SubmitButton>
        </div>
      </form>
    </details>
  );
}
