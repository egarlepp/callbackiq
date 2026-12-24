import type { ReactNode } from "react";
import { ChevronDown, Eye, Info, ListChecks, PencilLine, Save, Scissors, Sparkles } from "lucide-react";
import { editDigestAction, saveBriefAction, writeDigestsAction } from "../prep-actions";
import { SubmitButton } from "@/components/submit-button";
import { inline } from "@/components/plain-markdown";
import { Chip, inputClass } from "@/components/ui";
import { aiLastRun } from "@/lib/app/server";
import {
  BASE_BRIEF_CHARS,
  BRIEF_WEIGHTS,
  FREE_SECTIONS,
  MAX_BRIEF_CHARS,
  MAX_NOTES_CHARS,
  PER_EXTRA_SECTION,
  type BriefSectionView,
  type BriefWeight,
  type DigestView,
  type JobBrief,
  type JobBriefSection,
} from "@/lib/jobs/brief";

/** Each section's color in the share bar and its legend. Theme tokens only. */
const SECTION_COLOR: Record<JobBriefSection, string> = {
  job: "bg-muted",
  debriefs: "bg-accent",
  questions: "bg-people",
  people: "bg-process",
  jd: "bg-line-2",
  research: "bg-product",
  about: "bg-product/50",
  notes: "bg-people/50",
};

const WEIGHT_HINT: Record<BriefWeight, string> = {
  off: "Not sent",
  low: "Sent, trimmed first when over the limit",
  normal: "Sent, trimmed after Low sections",
  high: "Sent, trimmed last",
};

const n = (v: number) => v.toLocaleString("en-US");

/** A row of radio buttons styled as one segmented control. Inputs belong to the settings form by id. */
function Segmented({
  form,
  name,
  options,
  value,
  label,
}: {
  form: string;
  name: string;
  options: readonly { value: string; label: string; hint: string }[];
  value: string;
  label: string;
}) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-line-2 text-[11px] font-bold">
      {options.map((o) => (
        <label
          key={o.value}
          title={o.hint}
          className="cursor-pointer border-l border-line-2 px-2 py-0.5 text-muted first:border-l-0 hover:bg-surface-2 has-[:checked]:bg-accent has-[:checked]:text-on-accent"
        >
          <input type="radio" form={form} name={name} value={o.value} defaultChecked={o.value === value} className="sr-only" />
          {o.label}
        </label>
      ))}
    </span>
  );
}

/** One sent line, which is Markdown: "### heading", "**group**" or "- item". */
function Line({ text, cut = false }: { text: string; cut?: boolean }) {
  const border = cut ? "border-dashed border-product/50" : "border-line-2";
  const h = /^#{1,3}\s+(.*)$/.exec(text);
  if (h) return <li className="pt-1 font-bold text-ink">{inline(h[1] ?? "")}</li>;
  if (/^\*\*[^*]+\*\*$/.test(text.trim())) return <li className="pt-1 text-xs font-bold uppercase tracking-wide text-muted">{text.trim().slice(2, -2)}</li>;
  return <li className={`border-l-2 ${border} pl-2.5`}>{inline(text.replace(/^\s*[-*]\s+/, ""))}</li>;
}

const STATUS: Record<DigestView["status"], { label: string; tone?: "process" | "product" | "danger"; hint: string }> = {
  fresh: { label: "digest", tone: "process", hint: "Sent as this digest" },
  stale: { label: "out of date", tone: "product", hint: "The source changed since this digest was written; the full text is sent until it is rewritten" },
  missing: { label: "no digest yet", hint: "The full text is sent until a digest is written" },
};

function DigestCard({ roleId, d }: { roleId: string; d: DigestView }) {
  const s = STATUS[d.status];
  return (
    <details className="group/d rounded-lg border border-line bg-surface-2 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{d.label}</span>
        <span title={s.hint}>
          <Chip tone={s.tone}>{d.edited ? `${s.label}, edited` : s.label}</Chip>
        </span>
        <span className="whitespace-nowrap tabular-nums text-muted" title="Characters in the source this digest is written from">
          {n(d.sourceChars)} source
        </span>
        <PencilLine className="size-3.5 shrink-0 text-muted" aria-hidden />
      </summary>
      <form action={editDigestAction.bind(null, roleId, d.key)} className="space-y-2 border-t border-line p-2.5">
        <label className="block font-semibold text-muted">
          One point per line, as Label: text. Leave it empty to delete the digest.
          <textarea
            name="digest"
            rows={Math.min(8, Math.max(3, d.lines.length + 1))}
            defaultValue={d.lines.map((l) => `${l.label}: ${l.text}`).join("\n")}
            className={`${inputClass} mt-1 font-normal text-ink`}
          />
        </label>
        <div className="flex justify-end">
          <SubmitButton title="Save your wording of this digest; the AI won't rewrite it until the source changes" icon={<Save />} variant="secondary" pending="Saving…">
            Save digest
          </SubmitButton>
        </div>
      </form>
    </details>
  );
}

/** The company brief's sections, each with a tick: an unticked one is left out of what Claude sees for this job. */
function ResearchParts({ formId, parts }: { formId: string; parts: NonNullable<BriefSectionView["parts"]> }) {
  const on = parts.filter((p) => p.on);
  return (
    <details className="group/parts mt-2 rounded-lg border border-line bg-surface-2 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 [&::-webkit-details-marker]:hidden">
        <ListChecks className="size-3.5 shrink-0 text-accent-text" aria-hidden />
        <span className="min-w-0 flex-1 font-semibold text-ink">
          Sections of the brief: {on.length} of {parts.length} sent
        </span>
        <span className="whitespace-nowrap tabular-nums text-muted" title="Characters in the ticked sections, before any digest or trim">
          {n(on.reduce((t, p) => t + p.chars, 0))} of {n(parts.reduce((t, p) => t + p.chars, 0))}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted transition-transform group-open/parts:rotate-180" aria-hidden />
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {parts.map((p) => (
          <li key={p.key}>
            <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 hover:bg-surface" title={`Tick to send "${p.title}" to the AI with this job; untick to leave it out`}>
              <input type="hidden" form={formId} name="research-key" value={p.key} />
              <input type="checkbox" form={formId} name="research-on" value={p.key} defaultChecked={p.on} className="size-3.5 accent-[var(--accent)]" />
              <span className="min-w-0 flex-1 truncate text-ink">{p.title}</span>
              {p.added ? <span className="whitespace-nowrap rounded-full border border-dashed border-accent px-1.5 py-px text-[10px] font-bold text-accent-text">{p.added}</span> : null}
              <span className="whitespace-nowrap tabular-nums text-muted">{n(p.chars)}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-2.5 py-1.5 text-muted">Save below to apply. A digest is rewritten when the ticked sections change. The same choice is on the This company tab.</p>
    </details>
  );
}

function SectionRow({ roleId, formId, s, notes }: { roleId: string; formId: string; s: BriefSectionView; notes: string | null }) {
  const hasContent = s.lines.length > 0 || s.key === "notes";
  return (
    <div className={s.off ? "opacity-60" : ""}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold text-ink">
          <span className={`size-2.5 shrink-0 rounded-sm ${SECTION_COLOR[s.key]}`} aria-hidden />
          {s.label}
          <span className="whitespace-nowrap">
            <Chip tone={s.source === "you" ? "product" : s.source === "web research" ? "process" : s.source === "interviews" ? "people" : undefined}>{s.source}</Chip>
          </span>
          {s.included ? (
            <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-muted" title="Characters sent, and characters in the source">
              {n(s.sentChars)}
              {s.fullChars > s.sentChars ? ` of ${n(s.fullChars)}` : ""}
            </span>
          ) : null}
        </span>
        {s.key === "job" ? (
          <span className="text-xs text-muted">always sent</span>
        ) : (
          <span className="flex shrink-0 flex-wrap items-center gap-2">
            {s.mode ? (
              <Segmented
                form={formId}
                name={`mode-${s.key}`}
                label={`${s.label}: digest or full`}
                value={s.mode}
                options={[
                  { value: "digest", label: "Digest", hint: "Send a short AI digest, written when the source is saved" },
                  { value: "full", label: "Full", hint: "Send the full text, laid out as Markdown, no AI" },
                ]}
              />
            ) : null}
            <Segmented
              form={formId}
              name={`weight-${s.key}`}
              label={`${s.label}: weight`}
              value={s.weight}
              options={BRIEF_WEIGHTS.map((w) => ({ value: w, label: w[0]?.toUpperCase() + w.slice(1), hint: WEIGHT_HINT[w] }))}
            />
          </span>
        )}
      </div>
      {s.key === "notes" ? (
        <textarea
          form={formId}
          name="notes"
          rows={3}
          maxLength={MAX_NOTES_CHARS}
          defaultValue={notes ?? ""}
          className={`${inputClass} mt-2`}
          placeholder="What the AI should keep in mind for this job, such as: they care most about forecasting; the panel is all engineers."
        />
      ) : hasContent ? (
        <ul className="mt-1.5 space-y-1 text-[13px]">
          {s.lines.map((l, i) => (
            <Line key={i} text={l} />
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted">Nothing yet.</p>
      )}
      {s.parts?.length ? <ResearchParts formId={formId} parts={s.parts} /> : null}
      {s.mode === "digest" && s.digests.length && !s.off ? (
        <div className="mt-2 space-y-1.5">
          {s.digests.map((d) => (
            <DigestCard key={d.key} roleId={roleId} d={d} />
          ))}
        </div>
      ) : null}
      {s.cut.length && !s.off ? (
        <details className="mt-1.5 text-xs">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-product">
            <Scissors className="size-3.5" aria-hidden />
            {n(s.cut.reduce((t, c) => t + c.length, 0))} characters trimmed to fit the limit. Show them
          </summary>
          <ul className="mt-1.5 space-y-1 text-[13px] text-muted">
            {s.cut.map((c, i) => (
              <Line key={i} text={c} cut />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** How the limit is spent: one segment per section sent, plus the room left. */
function ShareBar({ brief }: { brief: JobBrief }) {
  const sent = brief.sections.filter((s) => s.included);
  const used = sent.reduce((t, s) => t + s.sentChars, 0);
  const extra = Math.max(0, sent.filter((s) => s.key !== "job").length - FREE_SECTIONS);
  return (
    <div className="space-y-2">
      <div className="flex h-3 overflow-hidden rounded-full bg-line" role="img" aria-label={`${n(used)} of ${n(brief.limit)} characters used`}>
        {sent.map((s) => (
          <span key={s.key} title={`${s.label}: ${n(s.sentChars)} characters`} className={`h-full ${SECTION_COLOR[s.key]} border-r border-surface last:border-r-0`} style={{ width: `${(s.sentChars / brief.limit) * 100}%` }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        {sent.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1">
            <span className={`size-2 rounded-sm ${SECTION_COLOR[s.key]}`} aria-hidden />
            {s.label} <b className="tabular-nums text-ink">{Math.round((s.sentChars / Math.max(1, used)) * 100)}%</b>
          </span>
        ))}
      </div>
      <p className="text-[11px] text-muted">
        Limit {n(brief.limit)}: {n(BASE_BRIEF_CHARS)} for up to {FREE_SECTIONS} sections
        {extra ? `, plus ${n(PER_EXTRA_SECTION)} for each of ${extra} more` : `, plus ${n(PER_EXTRA_SECTION)} for each one more`}, up to {n(MAX_BRIEF_CHARS)}.
      </p>
    </div>
  );
}

/**
 * "What Claude sees": the exact job brief sent with this job's Claude calls.
 * Each section has a weight (Off, Low, Normal, High) and the long ones a mode
 * (a Claude digest, or the full text tidied as Markdown); the share bar shows
 * how the limit is spent.
 */
export function BriefPanel({ roleId, brief, notes, open = false }: { roleId: string; brief: JobBrief; notes: string | null; open?: boolean }): ReactNode {
  const size = brief.text?.length ?? 0;
  const pct = Math.min(100, Math.round((size / brief.limit) * 100));
  const cut = brief.cutChars > 0;
  const formId = `brief-settings-${roleId}`;
  const meterTitle = `${n(size)} of ${n(brief.limit)} characters sent to the AI${cut ? `; ${n(brief.cutChars)} characters trimmed to fit` : ""}`;
  return (
    <details id="brief" open={open} className="card group scroll-mt-4 overflow-hidden rounded-xl border border-line bg-surface">
      <summary className="card-bar flex cursor-pointer list-none items-center gap-2 px-5 py-4 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            <Eye className="size-5 text-accent-text" aria-hidden />
            What the AI sees
          </h2>
          {size ? (
            <span title={meterTitle} className="mt-1.5 flex items-center gap-2 pl-7">
              <span className="block h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-line" aria-hidden>
                <span className={`block h-full rounded-full ${cut ? "bg-product" : "bg-accent"}`} style={{ width: `${pct}%` }} />
              </span>
              <span className={`whitespace-nowrap text-xs font-bold tabular-nums ${cut ? "text-product" : "text-ink"}`}>
                {n(size)} / {n(brief.limit)}
                {cut ? <span className="font-semibold"> · {n(brief.cutChars)} trimmed</span> : null}
              </span>
            </span>
          ) : (
            <span className="mt-1 block pl-7 text-xs text-muted">Nothing yet</span>
          )}
        </div>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-4 border-t border-line p-5">
        <p className="text-xs text-muted">
          Sent only with this job&apos;s suggested answers, mock interview follow-ups and debriefs, and thank-you drafts. It shapes relevance,
          never claims about you: those still cite your verified facts only. The Pay field, the cover letter and what&apos;s in it for you are never sent.
        </p>
        {size ? <ShareBar brief={brief} /> : null}
        <div className={`flex gap-2 rounded-lg px-3 py-2 text-xs ${cut ? "bg-product-soft text-ink" : "bg-surface-2 text-muted"}`}>
          <Info className={`mt-px size-3.5 shrink-0 ${cut ? "text-product" : "text-muted"}`} aria-hidden />
          <span>
            <b className="text-ink">Weights decide what gives way.</b> Over the limit, Low sections are trimmed first, then Normal; High
            is trimmed last. Digest sends a short summary the AI writes when you save the source; Full sends everything, tidied, no AI.
            {cut ? ` Right now ${n(brief.cutChars)} characters are trimmed.` : ""}
          </span>
        </div>
        {brief.digestsDue > 0 ? (
          <form action={writeDigestsAction.bind(null, roleId)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line-2 px-3 py-2 text-xs">
            <span className="text-muted">
              {brief.digestsDue} {brief.digestsDue === 1 ? "digest is" : "digests are"} missing or out of date, so the full text is sent instead.
            </span>
            <SubmitButton
              title="Have the AI write the missing digests now (uses your AI service; only each source and the job title are sent)"
              icon={<Sparkles />}
              variant="secondary"
              pending="Starting…"
              lastRun={aiLastRun(`brief-digest:${roleId}`)}
            >
              Write digests
            </SubmitButton>
          </form>
        ) : null}
        {brief.sections.map((s) => (
          <SectionRow key={s.key} roleId={roleId} formId={formId} s={s} notes={notes} />
        ))}
        <form id={formId} action={saveBriefAction.bind(null, roleId)} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <span className={`text-xs font-semibold tabular-nums ${cut ? "text-product" : "text-muted"}`}>
            {n(size)} of {n(brief.limit)} characters sent{cut ? `, ${n(brief.cutChars)} trimmed` : ""}
          </span>
          <SubmitButton title="Save the weights, modes and your notes; new digests are written in the background" icon={<Save />} variant="secondary" pending="Saving…">
            Save
          </SubmitButton>
        </form>
      </div>
    </details>
  );
}
