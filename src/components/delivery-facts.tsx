import { Ruler } from "lucide-react";
import type { ReactNode } from "react";
import { Chip } from "@/components/ui";
import { clock, FACTS_SOURCE_LABELS, tallyLabel, type FactKind, type FactSegment, type FactsView } from "@/lib/text/delivery-facts";

const MARK: Record<FactKind, string> = {
  filler: "group-has-[input:checked]/hl:bg-danger-soft group-has-[input:checked]/hl:text-danger",
  hedge: "group-has-[input:checked]/hl:bg-product-soft group-has-[input:checked]/hl:text-product",
  self: "group-has-[input:checked]/hl:bg-process-soft group-has-[input:checked]/hl:text-process",
  team: "group-has-[input:checked]/hl:bg-process-soft group-has-[input:checked]/hl:text-process",
  number: "group-has-[input:checked]/hl:bg-people-soft group-has-[input:checked]/hl:text-people",
  leadIn: "group-has-[input:checked]/hl:bg-chip group-has-[input:checked]/hl:text-muted",
};

const LEGEND: [FactKind, string][] = [
  ["filler", "filler"],
  ["hedge", "hedge"],
  ["self", "I / we"],
  ["number", "number"],
  ["leadIn", "lead-in"],
];

/** The answer with every counted word marked, and a switch to hide the marks. */
export function HighlightedAnswer({ segments, bare = false }: { segments: FactSegment[]; bare?: boolean }) {
  return (
    <div className={`group/hl ${bare ? "" : "mb-6"}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-muted" title="Mark the words Delivery facts counted">
          <input type="checkbox" defaultChecked className="accent-[var(--accent)]" />
          Highlight counted words
        </label>
        {LEGEND.map(([kind, label]) => (
          <mark key={kind} className={`rounded bg-transparent px-1 text-muted ${MARK[kind]}`}>
            {label}
          </mark>
        ))}
      </div>
      <section className={`whitespace-pre-wrap text-sm leading-relaxed text-text ${bare ? "" : "rounded-xl border-l-4 border-accent bg-surface p-5"}`}>
        {segments.map((s, i) =>
          s.kind ? (
            <mark key={i} className={`rounded-sm bg-transparent px-0.5 text-inherit ${MARK[s.kind]}`}>
              {s.text}
            </mark>
          ) : (
            <span key={i}>{s.text}</span>
          ),
        )}
      </section>
    </div>
  );
}

function Fact({ label, value, children, warn }: { label: string; value: ReactNode; children?: ReactNode; warn?: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${warn ? "border-product bg-product-soft" : "border-line bg-surface"}`}>
      <div className="text-[11px] font-bold tracking-wide text-muted uppercase">{label}</div>
      <div className={`text-lg font-bold ${warn ? "text-product" : "text-ink"}`}>{value}</div>
      {children ? <div className="mt-0.5 space-y-0.5 text-xs text-muted">{children}</div> : null}
    </div>
  );
}

/** Delivery facts for one answer: counts worked out in code, each beside the rubric's target. */
export function DeliveryFactsPanel({ view, bare = false }: { view: FactsView; bare?: boolean }) {
  const { facts, target, flags } = view;
  const length = view.length.measured ? clock(view.length.seconds) : `≈ ${clock(view.length.seconds)}`;
  return (
    <section className={bare ? "" : "mb-6 rounded-xl border border-line bg-surface p-4"}>
      <div className={`mb-3 flex flex-wrap items-center gap-2 ${bare ? "hidden" : ""}`}>
        <h2 className="flex items-center gap-2 font-bold text-ink">
          <Ruler className="size-4 text-accent-text" aria-hidden />
          Delivery facts
        </h2>
        <span className="text-xs text-muted">Counted on this computer from the text. Nothing is sent for this.</span>
        <span className="ml-auto" title={FACTS_SOURCE_LABELS[view.source].long}>
          <Chip tone={view.source === "measured" ? "people" : "product"}>{FACTS_SOURCE_LABELS[view.source].long}</Chip>
        </span>
      </div>
      <div className={`grid gap-2.5 sm:grid-cols-2 ${bare ? "xl:grid-cols-4" : "lg:grid-cols-4"}`}>
        <Fact
          label="Filler words"
          warn={flags.fillers}
          value={
            <>
              {facts.fillers.total}
              <span className="text-sm font-semibold">
                {" "}
                · {view.fillersPerMinute !== null ? "" : "≈ "}
                {view.fillersPerMinuteAny.toFixed(1)} / min
              </span>
            </>
          }
        >
          {facts.fillers.total ? <div>{tallyLabel(facts.fillers)}</div> : null}
          {target ? <div>Target ≤ {target.maxFillersPerMinute} / min{view.fillersPerMinute === null ? " (rate from the estimated length)" : ""}</div> : null}
        </Fact>
        <Fact label="Length" warn={flags.length !== null} value={`${facts.words} words`}>
          <div>{view.length.measured ? `${length} measured` : `${length} estimated at 150 words a minute`}</div>
          {target ? (
            <div>
              Target {target.durationSeconds.min}–{target.durationSeconds.max} s{flags.length ? <b className="text-product"> · {flags.length}</b> : null}
            </div>
          ) : null}
        </Fact>
        <Fact label="Pace" warn={flags.pace !== null} value={view.wordsPerMinute !== null ? `${Math.round(view.wordsPerMinute)} wpm` : "—"}>
          <div>{view.wordsPerMinute !== null ? "Measured from the recording" : "Only with a measured length"}</div>
          {target ? (
            <div>
              Target {target.wordsPerMinute.min}–{target.wordsPerMinute.max}
              {flags.pace ? <b className="text-product"> · {flags.pace}</b> : null}
            </div>
          ) : null}
        </Fact>
        <Fact label="Lead-in" warn={flags.leadIn} value={`${facts.leadInWords} words`}>
          <div>≈ {Math.round(view.leadInSeconds)} s before the answer starts</div>
          <div>Relevance 5 asks: within 15 s</div>
        </Fact>
        <Fact label="Hedges" warn={facts.hedges.total >= 4} value={facts.hedges.total}>
          {facts.hedges.total ? <div>{tallyLabel(facts.hedges)}</div> : <div>None counted</div>}
        </Fact>
        <Fact label="I vs we" value={`${facts.self} : ${facts.team}`}>
          <div>{view.selfShare === null ? "Neither said" : `${Math.round(view.selfShare * 100)}% "I". Specificity 5 asks for your own actions`}</div>
        </Fact>
        <Fact label="Numbers" warn={facts.numbers === 0} value={facts.numbers}>
          <div>Figures, amounts and counts. Feeds Impact</div>
        </Fact>
        <Fact label="Long pauses" value={view.longPauses ?? "—"}>
          <div>{view.longPauses === null ? "Only on recorded practice" : "Gaps over 2 seconds"}</div>
        </Fact>
      </div>
      <p className="mt-3 text-xs text-muted">
        The AI gets these counts with the answer when it scores, so its Delivery score rests on them. Counts are blunt: &quot;like&quot; in
        &quot;I like the team&quot; still counts. Your word lists are in Settings, Words counted.
      </p>
    </section>
  );
}
