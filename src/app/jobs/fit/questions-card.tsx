import { FoldCard } from "@/components/fold-card";
import { titleCase } from "@/lib/text/title-case";
import { Eye, EyeOff, Filter, Layers, MessagesSquare, Mic, Search, X } from "lucide-react";
import Link from "next/link";
import { BestAnswerPanel, bestPanelKey, type BestAnswerParams } from "@/components/best-answer-panel";
import { LibraryStatusChip } from "@/components/cited-answer";
import { RowPanelToggle } from "@/components/row-panels";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, CATEGORY_LABELS, CATEGORY_TONES, Chip, inputClass, METHODOLOGY_LABELS, selectClass } from "@/components/ui";
import { METHODOLOGIES } from "@/lib/db/schema";
import {
  BEST_FILTERS,
  FIT_LISTS,
  fitListCounts,
  groupByCompetency,
  PRACTICED_FILTERS,
  RELEVANCE_LABELS,
  type FitQuestionKey,
  type FitQuestionState,
} from "@/lib/jobs/fit-questions";
import type { Paged } from "@/lib/questions/bank-view";
import type { LibraryEntryDetail } from "@/lib/services/library";
import type { RoleTargeting, TargetQuestion } from "@/lib/services/targeting";
import { BankPager } from "../../questions/bank-pager";
import { practiceSelectedAction } from "./actions";

export const SELECTED_FORM_ID = "fit-practice-selected";
const ICON_TOGGLE =
  "inline-flex size-10 items-center justify-center rounded-md border border-line-2 text-ink transition-colors hover:bg-surface-2 [&_svg]:size-5";

export type FitQuestionHref = (changes: Partial<Record<FitQuestionKey, string | undefined>>, hash?: string) => string;

/**
 * Job Fit's questions, laid out like the Question bank: search and filters,
 * quick lists, grouping by competency, tick boxes to practice a few, the best
 * answers folded under each question, and pages.
 */
export function FitQuestionsCard({
  roleId,
  t,
  state,
  paged,
  details,
  verifiedFacts,
  here,
  panelParams,
  hrefFor,
  hidden,
}: {
  roleId: string;
  t: RoleTargeting;
  state: FitQuestionState;
  paged: Paged<TargetQuestion> & { matching: TargetQuestion[] };
  details: Map<string, LibraryEntryDetail>;
  verifiedFacts: readonly { id: string; type: string; text: string }[];
  here: string;
  panelParams: BestAnswerParams;
  hrefFor: FitQuestionHref;
  /** The page's other state, kept when the filter form is sent. */
  hidden: Record<string, string>;
}) {
  const counts = fitListCounts(t.questions);
  const order = t.coverage.map((c) => c.name);
  const filtersOn = !!(state.search || state.comp || state.relevance || state.practiced || state.best);
  const groups = state.grouped ? groupByCompetency(paged.items, order) : [{ competency: null, items: paged.items }];
  const groupTotal = (name: string | null) => paged.matching.filter((q) => (groupByCompetency([q], order)[0]?.competency ?? null) === name).length;
  const seenGroups = new Set<string>();
  const rows = groups.flatMap((g) =>
    g.items.map((q, i) => {
      const label = g.competency ?? "Not tagged with this job's competencies";
      const first = !seenGroups.has(label);
      if (i === 0) seenGroups.add(label);
      return { q, before: state.grouped && i === 0 ? { label, first, total: groupTotal(g.competency), none: !g.competency } : null };
    }),
  );
  return (
    <FoldCard
      storageKey="job-fit:questions"
      id="fit-questions"
      className="scroll-mt-32"
      title="Questions for this job"
      icon={<MessagesSquare />}
      actions={
        <Link href="/questions?add=1" title="Add a question to your Question bank" className="text-sm font-bold text-accent-text hover:underline">
          Add a question
        </Link>
      }
    >
      <form action="/jobs" method="get" className="mb-3 flex flex-wrap items-center gap-2">
        {Object.entries(hidden).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <label className="relative min-w-48 flex-[2]">
          <span className="sr-only">Search this job&apos;s questions</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" name="fq" defaultValue={state.search} placeholder="Search this job's questions…" className={`${inputClass} pl-9`} />
        </label>
        <select name="comp" defaultValue={state.comp ?? ""} aria-label="Competency" className={`${selectClass} w-auto`}>
          <option value="">Competency: all</option>
          {order.map((n) => (
            <option key={n} value={n}>
              {titleCase(n)}
            </option>
          ))}
        </select>
        <select name="rel" defaultValue={state.relevance ? String(state.relevance) : ""} aria-label="Relevance" className={`${selectClass} w-auto`}>
          <option value="">Relevance: all</option>
          {[3, 2, 1].map((r) => (
            <option key={r} value={r}>
              {RELEVANCE_LABELS[r]}
            </option>
          ))}
        </select>
        <select name="pr" defaultValue={state.practiced ?? ""} aria-label="Practiced" className={`${selectClass} w-auto`}>
          <option value="">Practiced: all</option>
          {Object.entries(PRACTICED_FILTERS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select name="ba" defaultValue={state.best ?? ""} aria-label="Best answer" className={`${selectClass} w-auto`}>
          <option value="">Best answer: all</option>
          {Object.entries(BEST_FILTERS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button type="submit" title="Apply the search and filters" className={buttonClass("secondary", "min-h-10")}>
          <Filter aria-hidden />
          Filter
        </button>
        {filtersOn ? (
          <Link
            href={hrefFor({ fq: undefined, comp: undefined, rel: undefined, pr: undefined, ba: undefined, page: undefined }, "fit-questions")}
            title="Clear the search and filters"
            className="inline-flex items-center gap-1 text-sm font-bold text-accent-text hover:underline"
          >
            <X className="size-4" aria-hidden />
            Clear
          </Link>
        ) : null}
      </form>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold tracking-wide text-muted uppercase">Lists</span>
        {FIT_LISTS.map((l) => {
          const on = state.list === l.id;
          return (
            <Link
              key={l.id}
              href={hrefFor({ list: l.id === "all" ? undefined : l.id, page: undefined }, "fit-questions")}
              title={l.title}
              aria-current={on ? "true" : undefined}
              className={`rounded-full px-3 py-1 text-xs font-bold ${on ? "bg-accent text-on-accent" : "border border-line-2 text-ink hover:bg-surface-2"}`}
            >
              {l.label} <span className={on ? "" : "text-muted"}>{counts[l.id]}</span>
            </Link>
          );
        })}
        <span className="ml-auto flex items-center gap-2">
          <form id={SELECTED_FORM_ID} action={practiceSelectedAction.bind(null, roleId)}>
            <SubmitButton title="Practice only the questions you ticked (up to 10)" variant="secondary" icon={<Mic />} pending="Starting…">
              Practice ticked
            </SubmitButton>
          </form>
          <Link
            href={hrefFor({ ans: state.answers ? undefined : "1" }, "fit-questions")}
            title={
              state.answers ? "Hide answers: fold every best answer on this page away" : "Show answers: open the best answers of every question on this page"
            }
            aria-pressed={state.answers}
            className={`${ICON_TOGGLE} ${state.answers ? "bg-surface-2 text-accent-text" : ""}`}
          >
            {state.answers ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            <span className="sr-only">{state.answers ? "Hide answers" : "Show answers"}</span>
          </Link>
          <Link
            href={hrefFor({ group: state.grouped ? undefined : "1", page: undefined }, "fit-questions")}
            title={state.grouped ? "Stop grouping: one list in relevance order" : "Group the questions by the competency they test"}
            aria-pressed={state.grouped}
            className={buttonClass("secondary", `min-h-10 ${state.grouped ? "border-accent text-accent-text" : ""}`)}
          >
            <Layers aria-hidden />
            Group{state.grouped ? ": by competency" : ""}
          </Link>
        </span>
      </div>

      <div className="mb-2">
        <BankPager
          compact
          page={paged.page}
          pages={paged.pages}
          total={paged.total}
          from={paged.from}
          to={paged.to}
          size={state.size}
          hrefFor={(n) => hrefFor({ page: n > 1 ? String(n) : undefined }, "fit-questions")}
          sizeHref={(s) => hrefFor({ size: String(s), page: undefined }, "fit-questions")}
        />
      </div>

      <SortableTable
        id="tq"
        caption="Questions for this job"
        empty={<span className="text-muted">No questions match. Clear the search or pick another list.</span>}
        columns={[
          { key: "select", label: "", srLabel: "Tick to practice", sortable: false, thClassName: "w-10" },
          { key: "question", label: "Question", sortable: false },
          { key: "competencies", label: "Competencies", sortable: false },
          { key: "relevance", label: "Relevance", sortable: false },
          { key: "practiced", label: "Practiced", sortable: false },
          { key: "best", label: "Best answer", sortable: false },
        ]}
        rows={rows.map(({ q, before }) => ({
          key: q.id,
          before: before ? (
            <div className="flex flex-wrap items-center gap-3 border-t-2 border-line bg-surface-2 px-4 py-2.5 text-sm">
              <span className={`font-bold ${before.none ? "text-muted" : "text-ink"}`}>
                {before.none ? before.label : titleCase(before.label)}
                {before.first ? null : <span className="font-normal text-muted"> (continued)</span>}
              </span>
              <span className="text-muted">
                {before.total} {before.total === 1 ? "question" : "questions"}
              </span>
            </div>
          ) : undefined,
          panels: METHODOLOGIES.flatMap((m) => {
            const entry = q.library[m];
            const detail = entry ? details.get(entry.id) : undefined;
            return detail
              ? [
                  {
                    key: bestPanelKey(m),
                    defaultOpen: state.answers || panelParams.bestOpen === detail.entry.id || panelParams.bestEdit === detail.entry.id,
                    content: <BestAnswerPanel detail={detail} here={here} tableId="tq" rowKey={q.id} params={panelParams} verifiedFacts={verifiedFacts} />,
                  },
                ]
              : [];
          }),
          cells: {
            select: <input type="checkbox" name="questionIds" value={q.id} form={SELECTED_FORM_ID} aria-label={`Tick to practice: ${q.text.slice(0, 80)}`} />,
            question: (
              <>
                {q.text}
                <span className="mt-1 flex flex-wrap gap-1">
                  <Chip tone={CATEGORY_TONES[q.category]}>{CATEGORY_LABELS[q.category]}</Chip>
                  {q.predicted ? <Chip tone="product">Predicted from the job description</Chip> : null}
                </span>
              </>
            ),
            competencies: (
              <span className="flex flex-wrap gap-1">
                {q.competencies.map((c) => (
                  <Link
                    key={c}
                    href={hrefFor({ comp: c, page: undefined }, "fit-questions")}
                    title={`Show only the questions that test ${titleCase(c)}`}
                    className="rounded-full border border-line-2 px-2 py-0.5 text-xs font-semibold text-ink hover:bg-surface-2"
                  >
                    {titleCase(c)}
                  </Link>
                ))}
              </span>
            ),
            relevance: RELEVANCE_LABELS[q.relevance] ?? q.relevance,
            practiced: q.seenCount ? `${q.seenCount}× · ${Math.round(q.rollingScore ?? 0)}` : "Not yet",
            best: (
              <span className="flex flex-col gap-1">
                {METHODOLOGIES.map((m) => {
                  const entry = q.library[m];
                  return entry && details.has(entry.id) ? (
                    <RowPanelToggle
                      key={m}
                      rowKey={q.id}
                      panelKey={bestPanelKey(m)}
                      title={`Show or hide your ${METHODOLOGY_LABELS[m]} best answer under this question`}
                    >
                      <span className="text-xs font-normal text-muted">{m === "classic" ? "Classic" : "Outcome first"}</span>
                      <LibraryStatusChip status={entry.status} stale={entry.stale} />
                    </RowPanelToggle>
                  ) : null;
                })}
                {!q.library.classic && !q.library.demo ? <span className="text-xs text-muted">None yet</span> : null}
              </span>
            ),
          },
        }))}
      />

      <div className="mt-3">
        <BankPager
          page={paged.page}
          pages={paged.pages}
          total={paged.total}
          from={paged.from}
          to={paged.to}
          size={state.size}
          hrefFor={(n) => hrefFor({ page: n > 1 ? String(n) : undefined }, "fit-questions")}
          sizeHref={(s) => hrefFor({ size: String(s), page: undefined }, "fit-questions")}
        />
      </div>
    </FoldCard>
  );
}
