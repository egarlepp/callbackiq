import { MessageCircleQuestion, MessageSquareQuote, Pencil, Save, Trash2, X } from "lucide-react";
import Link from "next/link";
import { RowPanelToggle } from "@/components/row-panels";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, CellLink, Chip, CornerIcon } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { companyHref } from "@/lib/links";
import type { AskQuestionView } from "@/lib/services/ask-library";
import { deleteAskQuestionAction, updateAskQuestionAction } from "./actions";
import { ASK_BULK_FORM_ID } from "./bulk-bar";
import { QuestionFields, type AskTagChoices } from "./question-fields";
import { SaidList } from "./said-list";

export const ORIGIN_LABELS: Record<AskQuestionView["origin"], string> = { mine: "Yours", starter: "Starter", cheat_sheet: "From a cheat sheet", interview: "From an interview" };

const TONES = [
  { card: "bg-process-soft", label: "text-process", ring: "border-process" },
  { card: "bg-people-soft", label: "text-people", ring: "border-people" },
  { card: "bg-product-soft", label: "text-product", ring: "border-product" },
] as const;

export const Chips = ({ items, tone, none = "Any" }: { items: readonly string[]; tone?: "people" | "process" | "product"; none?: string }) =>
  items.length ? (
    <div className="flex flex-wrap gap-1">
      {items.map((t) => (
        <Chip key={t} tone={tone}>
          {t}
        </Chip>
      ))}
    </div>
  ) : (
    <span className="text-xs text-muted">{none}</span>
  );

/**
 * Cards per theme across the top: how many questions each holds and how many
 * you have asked. A click filters the table to that theme.
 */
export function ThemeCards({ all, theme, hrefFor }: { all: readonly AskQuestionView[]; theme: string | undefined; hrefFor: (theme: string | undefined) => string }) {
  const counts = new Map<string, { name: string; list: AskQuestionView[] }>();
  for (const q of all) {
    if (!q.theme) continue;
    const k = q.theme.toLowerCase();
    const c = counts.get(k) ?? { name: q.theme, list: [] };
    c.list.push(q);
    counts.set(k, c);
  }
  const themes = [...counts.values()].sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name));
  const detail = (list: readonly AskQuestionView[]) => {
    const asked = list.filter((q) => q.asked.length).length;
    const useful = list.filter((q) => q.asked.some((a) => a.useful)).length;
    if (!asked) return "never asked";
    return `${asked} asked${useful ? ` · ${useful} useful` : ""}`;
  };
  const card = (key: string, name: string, list: readonly AskQuestionView[], tone: (typeof TONES)[number] | null, sub: string) => {
    const on = (theme ?? "").toLowerCase() === key;
    return (
      <Link
        key={key || "all"}
        href={hrefFor(key ? name : undefined)}
        title={key ? `Show only the ${name} questions` : "Show every theme"}
        aria-current={on ? "true" : undefined}
        className={`relative flex flex-col rounded-lg border-2 px-3.5 py-2.5 text-sm ${tone ? tone.card : "bg-surface"} ${on ? (tone ? tone.ring : "border-accent") : tone ? "border-transparent" : "border-line"}`}
      >
        <CornerIcon icon={<MessageCircleQuestion />} color={tone ? tone.label : undefined} />
        <span className={`relative flex items-center gap-1.5 text-xs font-bold ${tone ? tone.label : "text-accent-text"}`}>
          <MessageCircleQuestion className="size-4 shrink-0" aria-hidden />
          <span className="line-clamp-2">{name}</span>
        </span>
        <span className="relative mt-0.5 flex items-baseline justify-between gap-2">
          <span className="text-lg font-bold text-ink">{list.length}</span>
          <span className="truncate text-xs text-muted" title={sub}>
            {sub}
          </span>
        </span>
      </Link>
    );
  };
  const never = all.filter((q) => !q.asked.length).length;
  return (
    <div className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3.5">
      {card("", "All questions", all, null, never ? `${never} never asked` : "all asked at least once")}
      {themes.map((t, i) => card(t.name.toLowerCase(), t.name, t.list, TONES[i % TONES.length] ?? null, detail(t.list)))}
    </div>
  );
}

/** The Table look: every question with its tags, sortable, with fold-out panels. */
export function AskTable({
  rows,
  empty,
  choices,
  back,
  editId,
  editHref,
  closeEditHref,
}: {
  rows: readonly AskQuestionView[];
  empty: React.ReactNode;
  choices: AskTagChoices;
  back: string;
  editId: string | undefined;
  editHref: (id: string) => string;
  closeEditHref: string;
}) {
  return (
    <SortableTable
      id="ask"
      serverSort
      caption="Questions to ask"
      empty={empty}
      columns={[
        { key: "select", label: null, srLabel: "Select", sortable: false, thClassName: "w-10 pr-0", tdClassName: "pr-0" },
        { key: "question", label: "Question" },
        { key: "theme", label: "Theme", tdClassName: "whitespace-nowrap" },
        { key: "when", label: "When in the process" },
        { key: "who", label: "Who to ask" },
        { key: "company", label: "Company" },
        { key: "job", label: "Kind of job" },
        { key: "asked", label: "Asked" },
        { key: "last", label: "Last asked" },
      ]}
      rows={rows.map((q) => {
        const last = q.asked[0];
        return {
          key: q.id,
          sort: {
            question: q.text,
            theme: q.theme ?? null,
            when: q.stages[0] ?? null,
            who: q.audiences[0] ?? null,
            company: q.company ?? null,
            job: q.roleTags[0] ?? null,
            asked: q.asked.length,
            last: last?.date ?? null,
          },
          panels: [
            {
              key: "edit",
              defaultOpen: editId === q.id,
              content:
                editId === q.id ? (
                  <form id="edit" action={updateAskQuestionAction.bind(null, q.id)} className="max-w-4xl scroll-mt-24 space-y-4 py-2">
                    <input type="hidden" name="back" value={back} />
                    <QuestionFields q={q} choices={choices} idPrefix={`edit-${q.id}`} />
                    <div className="flex flex-wrap gap-3">
                      <SubmitButton title="Save your edits to this question" icon={<Save />} pending="Saving…">
                        Save
                      </SubmitButton>
                      <Link title="Close without saving" href={closeEditHref} className={buttonClass("ghost")}>
                        <X aria-hidden />
                        Cancel
                      </Link>
                      <button title="Delete this question" formAction={deleteAskQuestionAction.bind(null, q.id)} className={buttonClass("danger", "ml-auto")}>
                        <Trash2 aria-hidden />
                        Delete
                      </button>
                    </div>
                  </form>
                ) : null,
            },
            { key: "said", content: <div className="py-2"><SaidList asked={q.asked} back={back} layout="cards" /></div> },
          ],
          cells: {
            select: (
              <input
                type="checkbox"
                name="askId"
                value={q.id}
                form={ASK_BULK_FORM_ID}
                data-bulk-row=""
                aria-label={`Select: ${q.text.slice(0, 80)}`}
                className="mt-0.5 size-5 cursor-pointer accent-accent"
              />
            ),
            question: (
              <div className="min-w-72">
                <div className="font-semibold text-ink">{q.text}</div>
                {q.why ? <div className="mt-0.5 text-xs text-muted">{q.why}</div> : null}
                {q.origin !== "mine" ? <div className="mt-0.5 text-xs text-muted">{ORIGIN_LABELS[q.origin]}</div> : null}
                <div className="mt-1.5 flex flex-col items-start gap-1">
                  {editId === q.id ? (
                    <RowPanelToggle rowKey={q.id} panelKey="edit" title="Show or hide the edit form for this question">
                      Edit tags and notes
                    </RowPanelToggle>
                  ) : (
                    <Link href={editHref(q.id)} scroll={false} title="Edit this question's wording, notes and tags" className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text hover:underline">
                      <Pencil aria-hidden className="size-3.5" />
                      Edit tags and notes
                    </Link>
                  )}
                  {q.asked.length ? (
                    <RowPanelToggle rowKey={q.id} panelKey="said" title="What the interviewers said when you asked this">
                      What they said ({q.asked.length}){q.asked.some((a) => a.useful) ? " ★" : ""}
                    </RowPanelToggle>
                  ) : (
                    <span className="text-xs text-muted">Not asked yet</span>
                  )}
                </div>
              </div>
            ),
            theme: q.theme ? <Chip>{q.theme}</Chip> : <span className="text-xs text-muted">–</span>,
            when: <Chips items={q.stages} tone="process" />,
            who: <Chips items={q.audiences} tone="people" none="Anyone" />,
            company: q.company && q.companyId ? <CellLink href={companyHref(q.companyId)}>{q.company}</CellLink> : <span className="text-xs text-muted">Any</span>,
            job: <Chips items={q.roleTags} tone="product" />,
            asked: q.asked.length ? <b>{q.asked.length}×</b> : <span className="text-muted">–</span>,
            last: last ? (
              <div className="text-[13px] whitespace-nowrap">
                {formatDate(last.date)}
                <div className="text-xs text-muted">{last.company ?? last.jobTitle}</div>
              </div>
            ) : (
              <span className="text-muted">–</span>
            ),
          },
        };
      })}
    />
  );
}

export const OtherDirection = () => (
  <p className="mt-6 flex items-center gap-2 text-xs text-muted">
    <MessageSquareQuote className="size-4" aria-hidden />
    Questions asked of you live in the{" "}
    <Link href="/questions" className="font-semibold text-accent-text underline">
      Question bank
    </Link>
    ; this list is the other direction.
  </p>
);
