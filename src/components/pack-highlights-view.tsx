import { Quote, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Chip, SectionLabel } from "@/components/ui";
import type { PackLine } from "@/lib/db/schema";
import type { CompanyPack } from "@/lib/services/company-pack";

const dayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** What Claude pulled out of a company's interview pack, with a switch for the words each line rests on. */
export function PackHighlightsView({ assessment: a }: { assessment: NonNullable<CompanyPack["assessment"]> }) {
  const h = a.highlights;
  const cut = a.read.filter((r) => r.cut).map((r) => r.title);
  const lists: [string, PackLine[]][] = [
    ["What they look for", h.lookFor],
    ["How to prepare", h.prepare],
    ["Practical details", h.practical],
    ["About the company", h.company],
  ];
  return (
    <section aria-label="Highlights" className="group/quotes rounded-lg border border-line bg-surface-2 p-4 text-sm">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Sparkles className="size-4 text-accent-text" aria-hidden />
        <h3 className="text-base font-bold text-ink">Highlights</h3>
        <span className="text-xs text-muted">
          {dayFmt.format(a.at)}
          {a.model ? ` · ${a.model}` : ""} · read {a.read.length === 1 ? "1 item" : `${a.read.length} items`}
        </span>
        {a.outdated ? (
          <span title="Something was added, removed or read again since. Press AI Assessment to refresh.">
            <Chip tone="product">Out of date</Chip>
          </span>
        ) : null}
        <label className="ml-auto inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-ink">
          <input type="checkbox" data-quotes className="size-4 accent-[var(--accent)]" />
          Show the words each line comes from
        </label>
      </div>
      {h.summary ? <p className="mb-4 text-ink">{h.summary}</p> : null}
      {cut.length ? <p className="mb-4 text-xs text-muted">Too long to read in full, so only the first part was read: {cut.join(", ")}.</p> : null}
      {h.stages.length ? (
        <div className="mb-5">
          <SectionLabel>Interview stages</SectionLabel>
          <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {h.stages.map((s, i) => (
              <li key={i} className="rounded-lg border border-line bg-surface p-3">
                <p className="font-bold text-ink">
                  <span className="mr-1.5 text-accent-text">{i + 1}</span>
                  {s.name}
                </p>
                {s.text ? <p className="mt-1 text-text">{s.text}</p> : null}
                {s.bring ? (
                  <p className="mt-1.5 text-text">
                    <span className="font-bold text-ink">Bring:</span> {s.bring}
                  </p>
                ) : null}
                <Source line={s} />
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        {lists.map(([title, lines]) =>
          lines.length ? (
            <List key={title} title={title}>
              {lines.map((l, i) => (
                <li key={i}>
                  {l.text}
                  <Source line={l} />
                </li>
              ))}
            </List>
          ) : null,
        )}
        {h.questions.length ? (
          <List title="Questions you could ask (the AI's suggestions)">
            {h.questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </List>
        ) : null}
      </div>
    </section>
  );
}

function List({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <SectionLabel>{title}</SectionLabel>
      <ul className="list-disc space-y-1.5 pl-5 text-ink marker:text-accent-text">{children}</ul>
    </div>
  );
}

/** The quote behind a line while the switch is on; a line with none is always marked. */
function Source({ line }: { line: PackLine }) {
  if (!line.quote) {
    return (
      <span className="ml-2" title="The words the AI gave for this line are not in the pack. Check it before you rely on it.">
        <Chip tone="product">Check this</Chip>
      </span>
    );
  }
  return (
    <span className="mt-0.5 hidden items-start gap-1.5 text-xs text-muted group-has-[[data-quotes]:checked]/quotes:flex">
      <Quote className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span>
        “{line.quote}” <span className="font-semibold">{line.from}</span>
      </span>
    </span>
  );
}
