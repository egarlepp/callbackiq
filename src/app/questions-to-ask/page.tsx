import { ClipboardList, Download, Filter, MessageSquareQuote, Pencil, Plus, Save, Search, Sparkles, Trash2, X } from "lucide-react";
import Link from "next/link";
import { KeepSortFields } from "@/components/keep-sort-fields";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, CellLink, Chip, Field, inputClass, PageHeader, selectClass } from "@/components/ui";
import { companyHref } from "@/lib/links";
import { requireUnlocked } from "@/lib/app/server";
import { formatDate } from "@/lib/jobs/calendar";
import { askTagChoices, getAskQuestion, listAskQuestions, sheetAskCandidates, STARTER_ASK_QUESTIONS, type AskQuestionRow } from "@/lib/services/ask-library";
import { normalizeText } from "@/lib/services/similar";
import { addAskQuestionAction, addStarterAction, deleteAskQuestionAction, importSheetAsksAction, updateAskQuestionAction } from "./actions";
import { ASK_BULK_FORM_ID, AskBulkBar } from "./bulk-bar";
import { TagPicker } from "./tag-picker";

export const dynamic = "force-dynamic";

type Params = {
  q?: string;
  company?: string;
  stage?: string;
  audience?: string;
  role?: string;
  theme?: string;
  edit?: string;
  error?: string;
  added?: string;
  saved?: string;
  deleted?: string;
  tagged?: string;
  starter?: string;
  imported?: string;
  askSort?: string;
  askDir?: string;
};

const FILTER_KEYS = ["q", "company", "stage", "audience", "role", "theme", "askSort", "askDir"] as const;
const ORIGIN_LABELS: Record<AskQuestionRow["origin"], string> = { mine: "Yours", starter: "Starter", cheat_sheet: "From a cheat sheet", interview: "From an interview" };

const Dash = () => <span className="text-muted">–</span>;
const Chips = ({ items, tone }: { items: readonly string[]; tone?: "people" | "process" | "product" }) =>
  items.length ? (
    <div className="flex flex-wrap gap-1">
      {items.map((t) => (
        <Chip key={t} tone={tone}>
          {t}
        </Chip>
      ))}
    </div>
  ) : (
    <span className="text-xs text-muted">Any</span>
  );

function QuestionFields({
  q,
  choices,
  idPrefix,
}: {
  q: AskQuestionRow | null;
  choices: ReturnType<typeof askTagChoices>;
  idPrefix: string;
}) {
  return (
    <div className="space-y-4">
      <Field label="Question">
        <textarea name="text" required minLength={5} maxLength={300} rows={2} defaultValue={q?.text ?? ""} placeholder="What does success look like in the first 90 days?" className={inputClass} />
      </Field>
      <Field label="Why ask it" hint="optional: what you are listening for">
        <textarea name="why" maxLength={1000} rows={2} defaultValue={q?.why ?? ""} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Theme" hint="optional">
          <input name="theme" list={`${idPrefix}-themes`} maxLength={120} defaultValue={q?.theme ?? ""} placeholder="Pick or type" className={inputClass} />
          <datalist id={`${idPrefix}-themes`}>
            {choices.themes.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Field>
        <Field label="Company">
          <select name="companyId" defaultValue={q?.companyId ?? ""} className={selectClass}>
            <option value="">Any company</option>
            {choices.companies.map((c) => (
              <option key={c.id} value={c.id}>
                Only {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <TagPicker idPrefix={idPrefix} name="stage" legend="When in the process" hint="none ticked: any interview" choices={choices.stages} selected={q?.stages} />
      <TagPicker idPrefix={idPrefix} name="audience" legend="Who to ask" hint="roles or titles, such as VP Sales" choices={choices.audiences} selected={q?.audiences} />
      <TagPicker idPrefix={idPrefix} name="roleTag" legend="Kind of job" hint="matched to job titles; none ticked: any job" choices={choices.roles} selected={q?.roleTags} />
    </div>
  );
}

export default async function QuestionsToAskPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;

  const all = listAskQuestions(db);
  const rows = listAskQuestions(db, {
    q: sp.q || undefined,
    companyId: sp.company && sp.company !== "any" ? sp.company : undefined,
    company: sp.company === "any" ? "any" : undefined,
    stage: sp.stage || undefined,
    audience: sp.audience || undefined,
    role: sp.role || undefined,
    theme: sp.theme || undefined,
  });
  const choices = askTagChoices(db);
  const editing = sp.edit ? getAskQuestion(db, sp.edit) : null;
  const candidates = sheetAskCandidates(db);
  const have = new Set(all.map((q) => normalizeText(q.text)));
  const startersLeft = STARTER_ASK_QUESTIONS.filter((s) => !have.has(normalizeText(s.text))).length;

  const keep = new URLSearchParams();
  for (const k of FILTER_KEYS) if (sp[k]) keep.set(k, sp[k] as string);
  const here = keep.toString() ? `/questions-to-ask?${keep.toString()}` : "/questions-to-ask";
  const editHref = (id: string) => `${here}${here.includes("?") ? "&" : "?"}edit=${encodeURIComponent(id)}#edit`;
  const filtersOn = Boolean(sp.q || sp.company || sp.stage || sp.audience || sp.role || sp.theme);
  const usedStages = [...new Set(all.flatMap((q) => q.stages))].sort((a, b) => a.localeCompare(b));
  const usedAudiences = [...new Set(all.flatMap((q) => q.audiences))].sort((a, b) => a.localeCompare(b));
  const usedRoles = [...new Set(all.flatMap((q) => q.roleTags))].sort((a, b) => a.localeCompare(b));
  const usedThemes = [...new Set(all.flatMap((q) => (q.theme ? [q.theme] : [])))].sort((a, b) => a.localeCompare(b));
  const asked = all.filter((q) => q.asked.length).length;

  return (
    <>
      <PageHeader
        title="Questions to ask"
        eyebrow="Interviews"
        actions={
          <div className="flex flex-wrap gap-2.5">
            {startersLeft ? (
              <form action={addStarterAction}>
                <SubmitButton title="Add the starter questions you do not have yet" icon={<Sparkles />} variant="secondary" pending="Adding…">
                  {all.length ? `Add ${startersLeft} starter questions` : "Start with 18 starter questions"}
                </SubmitButton>
              </form>
            ) : null}
            {candidates.length ? (
              <a title="Jump to questions found in your cheat sheets" href="#import" className={buttonClass("secondary")}>
                <Download aria-hidden />
                Import from cheat sheets ({candidates.length})
              </a>
            ) : null}
            <a title="Jump to the form for adding a question" href="#add" className={buttonClass("primary")}>
              <Plus aria-hidden />
              Add a question
            </a>
          </div>
        }
      >
        The questions you ask the interviewer back, tagged by when in the process, who to ask, the company and the kind of job. Each interview page suggests the ones that fit and keeps what they said. {all.length} in your library
        {asked ? `, ${asked} asked in an interview` : ""}.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.added ? <Banner tone="ok">Question added.</Banner> : null}
      {sp.saved ? <Banner tone="ok">Question saved.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">{sp.deleted === "1" ? "Question deleted." : `${sp.deleted} questions deleted.`}</Banner> : null}
      {sp.tagged ? <Banner tone="ok">Tagged {sp.tagged} {sp.tagged === "1" ? "question" : "questions"}.</Banner> : null}
      {sp.starter ? <Banner tone="ok">Added {sp.starter} starter questions. They suit any job: edit, retag or delete them freely.</Banner> : null}
      {sp.imported ? <Banner tone="ok">Imported {sp.imported} {sp.imported === "1" ? "question" : "questions"} from your cheat sheets.</Banner> : null}

      {editing ? (
        <Card id="edit" title="Edit question" icon={<Pencil />} className="mb-6 scroll-mt-4">
          <form action={updateAskQuestionAction.bind(null, editing.id)} className="space-y-4">
            <input type="hidden" name="back" value={here} />
            <QuestionFields q={editing} choices={choices} idPrefix="edit" />
            <div className="flex flex-wrap gap-3">
              <SubmitButton title="Save your edits to this question" icon={<Save />} pending="Saving…">
                Save
              </SubmitButton>
              <Link title="Close without saving" href={here} className={buttonClass("ghost")}>
                <X aria-hidden />
                Cancel
              </Link>
              <button title="Delete this question" formAction={deleteAskQuestionAction.bind(null, editing.id)} className={buttonClass("danger", "ml-auto")}>
                <Trash2 aria-hidden />
                Delete
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      <form className="mb-4 flex flex-wrap items-center gap-2.5" role="search">
        <KeepSortFields tableIds={["ask"]} />
        <label className="relative min-w-60 flex-[1_1_300px]">
          <span className="sr-only">Search questions to ask</span>
          <Search className="pointer-events-none absolute top-3 left-3.5 size-4 text-muted" aria-hidden />
          <input name="q" defaultValue={sp.q} placeholder="Search questions and notes…" className={`${inputClass} pl-10`} />
        </label>
        <select name="stage" defaultValue={sp.stage ?? ""} aria-label="When in the process" className={selectClass}>
          <option value="">When: any</option>
          {usedStages.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select name="audience" defaultValue={sp.audience ?? ""} aria-label="Who to ask" className={selectClass}>
          <option value="">Who: anyone</option>
          {usedAudiences.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select name="company" defaultValue={sp.company ?? ""} aria-label="Company" className={selectClass}>
          <option value="">All companies</option>
          <option value="any">Any company (general)</option>
          {choices.companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {usedRoles.length ? (
          <select name="role" defaultValue={sp.role ?? ""} aria-label="Kind of job" className={selectClass}>
            <option value="">Job: any</option>
            {usedRoles.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        ) : null}
        {usedThemes.length ? (
          <select name="theme" defaultValue={sp.theme ?? ""} aria-label="Theme" className={selectClass}>
            <option value="">Theme: all</option>
            {usedThemes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        ) : null}
        <button title="Apply the filters" type="submit" className={buttonClass("secondary")}>
          <Filter aria-hidden />
          Filter
        </button>
        {filtersOn ? (
          <Link title="Clear every filter" href="/questions-to-ask" className={buttonClass("ghost")}>
            <X aria-hidden />
            Clear
          </Link>
        ) : null}
      </form>

      <AskBulkBar back={here} themes={choices.themes} stages={choices.stages} audiences={choices.audiences} roles={choices.roles} companies={choices.companies} />
      <SortableTable
        id="ask"
        caption="Questions to ask"
        empty={
          all.length ? (
            <p className="p-5 text-sm text-muted">No questions match these filters.</p>
          ) : (
            <p className="p-5 text-sm text-muted">No questions yet. Start with the starter set, import the ones on your cheat sheets, or add your own below.</p>
          )
        }
        columns={[
          { key: "select", label: null, srLabel: "Select", sortable: false, thClassName: "w-10 pr-0", tdClassName: "pr-0" },
          { key: "question", label: "Question" },
          { key: "when", label: "When in the process" },
          { key: "who", label: "Who to ask" },
          { key: "company", label: "Company" },
          { key: "job", label: "Kind of job" },
          { key: "asked", label: "Asked" },
          { key: "actions", label: null, srLabel: "Actions", sortable: false, tdClassName: "align-middle" },
        ]}
        rows={rows.map((q) => ({
          key: q.id,
          sort: {
            question: q.text,
            when: q.stages[0] ?? null,
            who: q.audiences[0] ?? null,
            company: q.company ?? null,
            job: q.roleTags[0] ?? null,
            asked: q.asked.length,
          },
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
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {q.theme ? <Chip>{q.theme}</Chip> : null}
                  {q.origin !== "mine" ? <span className="text-xs text-muted">{ORIGIN_LABELS[q.origin]}</span> : null}
                </div>
                {q.asked.length ? (
                  <details className="mt-1.5 text-xs">
                    <summary className="cursor-pointer font-semibold text-accent-text">What they said ({q.asked.length})</summary>
                    <ul className="mt-1.5 space-y-1.5">
                      {q.asked.map((a) => (
                        <li key={a.roundId} className="rounded-lg bg-surface-2 p-2">
                          <Link href={`/jobs/${a.roleId}/interview/${a.roundId}?tab=after#asked-back`} className="font-bold text-accent-text hover:underline">
                            {[a.company, a.roundName].filter(Boolean).join(" · ")}, {formatDate(a.date)}
                          </Link>
                          <div className="text-ink">{a.answer ?? <span className="text-muted">Asked; no answer noted.</span>}</div>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            ),
            when: <Chips items={q.stages} tone="process" />,
            who: <Chips items={q.audiences} tone="people" />,
            company: q.company && q.companyId ? <CellLink href={companyHref(q.companyId)}>{q.company}</CellLink> : <span className="text-xs text-muted">Any</span>,
            job: q.roleTags.length ? <Chips items={q.roleTags} tone="product" /> : <span className="text-xs text-muted">Any</span>,
            asked: q.asked.length ? `${q.asked.length}×` : <Dash />,
            actions: (
              <Link href={editHref(q.id)} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
                <Pencil className="size-4" aria-hidden />
                Edit
              </Link>
            ),
          },
        }))}
      />

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-2">
        <Card id="add" title="Add a question" icon={<Plus />} className="scroll-mt-4">
          <form action={addAskQuestionAction} className="space-y-4">
            <input type="hidden" name="back" value={here} />
            <QuestionFields q={null} choices={choices} idPrefix="add" />
            <SubmitButton title="Add this question to your library" icon={<Plus />} pending="Adding…">
              Add question
            </SubmitButton>
          </form>
        </Card>

        <Card id="import" title="Import from cheat sheets" icon={<ClipboardList />} className="scroll-mt-4">
          {candidates.length ? (
            <form action={importSheetAsksAction} className="space-y-3">
              <p className="text-sm text-muted">
                Questions to ask on your saved cheat sheets that are not in the library yet. Each keeps the sheet&apos;s company, its interview as the time to ask, and the interviewers&apos; roles. Tick
                &ldquo;Any company&rdquo; for ones worth asking everywhere.
              </p>
              <ul className="divide-y divide-line">
                {candidates.map((c) => (
                  <li key={c.key} className="flex gap-3 py-2.5 text-sm">
                    <input type="checkbox" name="pick" value={c.key} defaultChecked={!c.like} aria-label={`Import: ${c.text.slice(0, 80)}`} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink">{c.text}</div>
                      <div className="text-xs text-muted">{c.sheetLabel}</div>
                      {c.like ? (
                        <div className="mt-1 text-xs text-product">
                          Looks like one you have, so it starts unticked: &ldquo;{c.like.text}&rdquo;
                        </div>
                      ) : null}
                    </div>
                    {c.companyId ? (
                      <label className="flex shrink-0 items-start gap-1.5 text-xs text-muted">
                        <input type="checkbox" name="general" value={c.key} className="mt-0.5 size-4 accent-[var(--accent)]" />
                        Any company
                      </label>
                    ) : null}
                  </li>
                ))}
              </ul>
              <SubmitButton title="Add the ticked questions to your library" icon={<Download />} pending="Importing…">
                Import ticked questions
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">
              Nothing to import: every question to ask on your <Link href="/cheat-sheets" className="font-semibold text-accent-text underline">cheat sheets</Link> is in the library already.
            </p>
          )}
        </Card>
      </div>
      <p className="mt-6 flex items-center gap-2 text-xs text-muted">
        <MessageSquareQuote className="size-4" aria-hidden />
        Questions asked of you live in the <Link href="/questions" className="font-semibold text-accent-text underline">Question bank</Link>; this list is the other direction.
      </p>
    </>
  );
}
