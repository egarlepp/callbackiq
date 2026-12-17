import { CalendarPlus, ChevronLeft, ChevronRight, Pencil, Trash2, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, CellLink, Chip, selectClass } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { companyHref, interviewHref } from "@/lib/links";
import type { AskQuestionView, UpcomingInterview } from "@/lib/services/ask-library";
import { addToRoundAction, deleteAskQuestionAction } from "./actions";
import { ASK_BULK_FORM_ID } from "./bulk-bar";
import { SaidList } from "./said-list";
import { interviewLabel } from "./stage-view";
import { Chips, ORIGIN_LABELS } from "./table-view";

export interface AskRailLink {
  key: string;
  label: string;
  icon?: ReactNode;
  dot?: string;
  count: number;
  href: string;
  active: boolean;
  title: string;
}

/** The Lists look's left rail: ready-made lists, themes, companies and where questions came from. */
export function AskRail({ sections }: { sections: { title: string; links: AskRailLink[] }[] }) {
  return (
    <nav aria-label="Lists of questions to ask" className="rounded-xl border border-line bg-surface p-2 text-sm">
      {sections.map((s) =>
        s.links.length ? (
          <div key={s.title} className="mb-2">
            <h2 className="mx-2.5 mt-2 mb-1 text-[11px] font-extrabold tracking-widest text-muted uppercase">{s.title}</h2>
            <ul>
              {s.links.map((l) => (
                <li key={l.key}>
                  <Link
                    href={l.href}
                    title={l.title}
                    aria-current={l.active ? "true" : undefined}
                    className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
                      l.active ? "bg-surface-2 font-bold text-accent-text" : "text-ink hover:bg-surface-2"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
                      {l.dot ? <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: l.dot }} /> : l.icon}
                      <span className="truncate">{l.label}</span>
                    </span>
                    <span className={`shrink-0 tabular-nums ${l.active ? "" : "text-muted"}`}>{l.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
    </nav>
  );
}

/** The Lists look's compact table: one line per question; a click opens it in the side panel. */
export function CompactAskTable({ rows, openId, openHref, empty }: { rows: readonly AskQuestionView[]; openId: string | undefined; openHref: (id: string) => string; empty: ReactNode }) {
  // With the panel open the table is narrow; the panel shows the theme and stages of the open question.
  const narrow = Boolean(openId);
  return (
    <SortableTable
      id="ask"
      caption="Questions to ask"
      serverSort
      empty={empty}
      columns={[
        { key: "select", label: null, srLabel: "Select", sortable: false, thClassName: "w-10 pr-0", tdClassName: "pr-0 py-2" },
        { key: "question", label: "Question", tdClassName: "py-2" },
        ...(narrow
          ? []
          : [
              { key: "theme", label: "Theme", tdClassName: "py-2 whitespace-nowrap" },
              { key: "when", label: "When", tdClassName: "py-2" },
            ]),
        { key: "asked", label: "Asked", tdClassName: "py-2" },
      ]}
      rows={rows.map((q) => ({
        key: q.id,
        className: q.id === openId ? "bg-accent/10!" : undefined,
        cells: {
          select: (
            <input type="checkbox" name="askId" value={q.id} form={ASK_BULK_FORM_ID} data-bulk-row="" aria-label={`Select: ${q.text.slice(0, 80)}`} className="mt-0.5 size-5 cursor-pointer accent-accent" />
          ),
          question: (
            <Link href={openHref(q.id)} scroll={false} title="Open this question in the side panel" className={`block min-w-64 text-ink hover:text-accent-text ${q.id === openId ? "font-bold" : "font-medium"}`}>
              {q.text}
            </Link>
          ),
          theme: q.theme ? <Chip>{q.theme}</Chip> : <span className="text-xs text-muted">–</span>,
          when: <span className="text-[13px] whitespace-nowrap">{q.stages.length ? `${q.stages[0]}${q.stages.length > 1 ? ` +${q.stages.length - 1}` : ""}` : <span className="text-muted">Any</span>}</span>,
          asked: q.asked.length ? (
            <b className="whitespace-nowrap">
              {q.asked.length}×{q.asked.some((a) => a.useful) ? <span className="text-product"> ★</span> : null}
            </b>
          ) : (
            <span className="text-muted">–</span>
          ),
        },
      }))}
    />
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-3">
      <h3 className="mb-2 text-[11px] font-extrabold tracking-widest text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** One question in the Lists look's side panel: its tags, everything they said, where it is planned, and look-alikes. */
export function AskDetail({
  q,
  back,
  closeHref,
  prevHref,
  nextHref,
  editHref,
  openHref,
  plannedIn,
  lookalikes,
  interviews,
}: {
  q: AskQuestionView;
  back: string;
  closeHref: string;
  prevHref: string | null;
  nextHref: string | null;
  editHref: string;
  openHref: (id: string) => string;
  /** Upcoming interviews whose list has this question. */
  plannedIn: readonly UpcomingInterview[];
  lookalikes: readonly { id: string; text: string }[];
  interviews: readonly UpcomingInterview[];
}) {
  const nav = (href: string | null, label: string, icon: ReactNode) =>
    href ? (
      <Link href={href} scroll={false} title={label} className="inline-flex size-8 items-center justify-center rounded-md text-ink hover:bg-surface-2 [&_svg]:size-4">
        {icon}
        <span className="sr-only">{label}</span>
      </Link>
    ) : (
      <span aria-hidden className="inline-flex size-8 items-center justify-center text-muted opacity-40 [&_svg]:size-4">
        {icon}
      </span>
    );
  const notPlanned = interviews.filter((i) => !plannedIn.some((p) => p.roundId === i.roundId));
  return (
    <div id="ask-detail" className="space-y-3 rounded-xl border border-line bg-surface p-4 text-sm lg:sticky lg:top-[calc(var(--pinned-top,0px)+1rem)]">
      <div className="flex items-center gap-2 text-xs text-muted">
        {q.theme ? <Chip>{q.theme}</Chip> : null}
        <span>{ORIGIN_LABELS[q.origin]}</span>
        <span className="ml-auto flex items-center">
          {nav(prevHref, "Previous question", <ChevronLeft aria-hidden />)}
          {nav(nextHref, "Next question", <ChevronRight aria-hidden />)}
          <Link href={closeHref} scroll={false} title="Close the panel" className="inline-flex size-8 items-center justify-center rounded-md text-ink hover:bg-surface-2 [&_svg]:size-4">
            <X aria-hidden />
            <span className="sr-only">Close</span>
          </Link>
        </span>
      </div>
      <h2 className="text-lg leading-snug font-extrabold text-ink">{q.text}</h2>
      {q.why ? <p className="text-muted">{q.why}</p> : null}
      <Section title="When in the process">
        <Chips items={q.stages} tone="process" none="Any interview" />
      </Section>
      <Section title="Who to ask">
        <Chips items={q.audiences} tone="people" none="Anyone" />
      </Section>
      <Section title="Company · kind of job">
        <div className="flex flex-wrap items-center gap-1.5">
          {q.company && q.companyId ? <CellLink href={companyHref(q.companyId)}>Only {q.company}</CellLink> : <span>Any company</span>}
          <span className="text-muted">·</span>
          <Chips items={q.roleTags} tone="product" none="any job" />
        </div>
      </Section>
      <Section title={`What they said${q.asked.length ? ` · ${q.asked.length} ${q.asked.length === 1 ? "interview" : "interviews"}` : ""}`}>
        <SaidList asked={q.asked} back={back} layout="timeline" />
      </Section>
      <Section title="On interview lists">
        {plannedIn.length ? (
          <ul className="space-y-1">
            {plannedIn.map((i) => (
              <li key={i.roundId}>
                <Link href={`${interviewHref(i.roleId, i.roundId)}#ask`} className="font-semibold text-accent-text hover:underline">
                  {interviewLabel(i)}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Not on any upcoming interview&apos;s list.</p>
        )}
        {notPlanned.length ? (
          <form action={addToRoundAction} className="mt-2 flex flex-wrap items-center gap-2">
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="askId" value={q.id} />
            <select name="roundId" required defaultValue={notPlanned[0]?.roundId} aria-label="Interview to add this question to" className={`${selectClass} min-h-9 max-w-full flex-1 py-1 text-[13px]`}>
              {notPlanned.map((i) => (
                <option key={i.roundId} value={i.roundId}>
                  {interviewLabel(i)}
                </option>
              ))}
            </select>
            <SubmitButton title="Add this question to the end of that interview's list" icon={<CalendarPlus />} pending="Adding…">
              Add to an interview
            </SubmitButton>
          </form>
        ) : null}
      </Section>
      {lookalikes.length ? (
        <Section title="Looks like">
          <ul className="space-y-1">
            {lookalikes.map((l) => (
              <li key={l.id}>
                <Link href={openHref(l.id)} scroll={false} title="Open this similar question" className="text-accent-text hover:underline">
                  “{l.text}”
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">Worded alike. Edit or delete one if they are the same question.</p>
        </Section>
      ) : null}
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Link href={editHref} title="Edit this question's wording, notes and tags" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
          <Pencil aria-hidden />
          Edit
        </Link>
        <form action={deleteAskQuestionAction.bind(null, q.id)} className="ml-auto">
          <input type="hidden" name="back" value={closeHref} />
          <button type="submit" title="Delete this question from your library" className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}>
            <Trash2 aria-hidden />
            Delete
          </button>
        </form>
      </div>
      <p className="text-xs text-muted">Added {formatDate(q.createdAt.toISOString().slice(0, 10), true)}</p>
    </div>
  );
}
