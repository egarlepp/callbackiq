import { Eye, EyeOff, FileUp, Filter, MessageSquarePlus, Play, Save, Search, Share2, Shuffle, X } from "lucide-react";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  buttonClass,
  CATEGORY_LABELS,
  CATEGORY_TONES,
  CellLink,
  Chip,
  inputClass,
  PageHeader,
  selectClass,
} from "@/components/ui";
import { companyHref, interviewHref, jobHref, personHref } from "@/lib/links";
import { KeepSortFields } from "@/components/keep-sort-fields";
import { RowPanelToggle } from "@/components/row-panels";
import { SortableTable } from "@/components/sortable-table";
import { claudeClient, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { aiAnswerReadiness, AI_ANSWER_CONCURRENCY, answersOf, estimateAiAnswerCost, questionAnswers } from "@/lib/services/bank-answers";
import { listFacts } from "@/lib/services/profile";
import { modelLabel } from "@/lib/ai/pricing";
import { PREP_STATUSES, QUESTION_CATEGORIES, type QuestionCategory } from "@/lib/db/schema";
import { PREP_LABELS, PREP_TONES } from "@/lib/questions/prep-status";
import { RegionCheckboxes } from "@/components/region-checkboxes";
import { RegionSelect } from "@/components/region-select";
import { RegionChips } from "@/components/region-chips";
import { filterOptions, listQuestions, parseAskedInFilter, ROUND_NUMBER_CHOICES, roundNumberLabel, whereOptions } from "@/lib/services/bank";
import { bankWithProgress, type PracticeStatus } from "@/lib/services/overview";
import { randomQuestionAction, startPracticeAction } from "../practice/actions";
import { setQuestionTagsAction } from "./actions";
import { AddQuestionPanel } from "./add-question-panel";
import { WordingsPanel } from "./wordings-panel";
import { bankCandidates } from "@/lib/services/question-links";
import { AnswerCounts, AnswersPanel, answersLabel } from "./answers-panel";
import { askedTogetherByQuestion, togetherChoices, togetherSuggestions } from "@/lib/services/asked-together";
import { sharedAnswerCount, TogetherAnswers, TogetherChips, TogetherHint } from "./together-section";
import { acceptAllTogetherAction } from "./together-actions";
import { BULK_FORM_ID, BulkTagBar } from "./bulk-tag-bar";
import { CategoryChip, CategoryPicker } from "@/components/category-picker";
import { listCategories } from "@/lib/services/work-categories";

export const dynamic = "force-dynamic";

type Params = {
  category?: string;
  company?: string;
  role?: string;
  interviewer?: string;
  status?: string;
  q?: string;
  theme?: string;
  /** A question category's id, or "none". */
  cat?: string;
  round?: string;
  region?: string;
  prep?: string;
  detail?: string;
  tailor?: string;
  error?: string;
  tagged?: string;
  qSort?: string;
  qDir?: string;
  /** "1" opens every question's answers. */
  answers?: string;
  aiStarted?: string;
  catStarted?: string;
  catRunning?: string;
  aiRunning?: string;
  /** "1" opens the Add a question panel. */
  add?: string;
  added?: string;
  addedTo?: string;
  addedAnswer?: string;
  addedWordings?: string;
  linked?: string;
  linkedTo?: string;
  /** "unlink", "delete" or "main": what was just done to a wording. */
  wording?: string;
  wordingsAdded?: string;
  /** The question whose wordings panel is open after a change to them. */
  wordingsOpen?: string;
  /** "1" lists only questions that may have been asked together with an answered neighbor. */
  pair?: string;
  /** How many questions were just linked as asked together. */
  together?: string;
  /** "unlinked", "dismissed" or "accepted:<n>". */
  togetherDone?: string;
};

const WORDING_DONE: Record<string, string> = {
  unlink: "Unlinked. That wording is a question of its own again.",
  delete: "Wording deleted.",
  main: "Main wording changed.",
};

/** Result and panel params, dropped from links built from the current page. */
const TRANSIENT = new Set(["error", "tagged", "aiStarted", "aiRunning", "catStarted", "catRunning", "add", "added", "addedTo", "addedAnswer", "addedWordings", "linked", "linkedTo", "wording", "wordingsAdded", "wordingsOpen", "together", "togetherDone"]);

const STATUSES: Record<PracticeStatus, { label: string; className: string }> = {
  new: { label: "New", className: "text-muted" },
  due: { label: "Due for review", className: "text-product" },
  practiced: { label: "Practiced", className: "text-people" },
};

/** Status sort order: what needs work first. */
const STATUS_ORDER: Record<PracticeStatus, number> = { due: 0, new: 1, practiced: 2 };

/** Icon-only header toggles: no border, a soft fill on hover. */
const ICON_TOGGLE = "inline-flex size-11 items-center justify-center rounded-md text-ink transition-colors hover:bg-surface-2 [&_svg]:size-5";

const Dash = () => <span className="text-muted">–</span>;

const TONE_CARD = {
  people: { card: "bg-people-soft", label: "text-people", ring: "border-people" },
  process: { card: "bg-process-soft", label: "text-process", ring: "border-process" },
  product: { card: "bg-product-soft", label: "text-product", ring: "border-product" },
} as const;

export default async function QuestionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const category = QUESTION_CATEGORIES.find((c) => c === sp.category) as QuestionCategory | undefined;
  const status = (Object.keys(STATUSES) as PracticeStatus[]).find((s) => s === sp.status);
  const prep = sp.prep === "none" ? "none" : PREP_STATUSES.find((p) => p === sp.prep);

  const everything = bankWithProgress(db, listQuestions(db));
  const filtered = bankWithProgress(
    db,
    listQuestions(db, {
      category,
      companyId: sp.company || undefined,
      roleId: sp.role || undefined,
      interviewerId: sp.interviewer || undefined,
      search: sp.q || undefined,
      theme: sp.theme || undefined,
      categoryId: sp.cat || undefined,
      ...parseAskedInFilter(sp.round),
      region: sp.region || undefined,
      prep: prep,
      needsDetail: sp.detail === "1",
      tailor: sp.tailor === "1",
    }),
  );
  const together = askedTogetherByQuestion(db);
  const suggestions = togetherSuggestions(db);
  const choices = togetherChoices(db);
  const pairOnly = sp.pair === "1";
  const rows = filtered.filter((r) => (!status || r.progress.status === status) && (!pairOnly || suggestions.has(r.id)));
  const shownSuggestions = pairOnly ? rows.flatMap((r) => suggestions.get(r.id) ?? []) : [];
  const opts = filterOptions(db);
  const categoryList = listCategories(db);
  const categoryOptions = categoryList.map(({ id, name, hex }) => ({ id, name, hex }));

  // Keep every other filter when a category card is clicked.
  const hrefWith = (patch: Partial<Params>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && !TRANSIENT.has(k) && !(k in patch)) next.set(k, v);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
    const qs = next.toString();
    return qs ? `/questions?${qs}` : "/questions";
  };
  const here = hrefWith({});
  const showAnswers = sp.answers === "1";
  const adding = sp.add === "1";
  const addedId = sp.added ?? sp.addedTo;
  const addedText = addedId ? everything.find((q) => q.id === addedId)?.text : undefined;
  const answers = questionAnswers(db);
  const allFacts = listFacts(db);
  const factMap = new Map(allFacts.map((f) => [f.id, { text: f.text, verified: f.verified }]));
  const readiness = aiAnswerReadiness(db);
  const claude = await claudeStatus();
  const answerModel = (await claudeClient())?.modelFor("bank-answer") ?? claude.model;
  const estimate = estimateAiAnswerCost(
    db,
    answerModel,
    allFacts.filter((f) => f.verified).reduce((n, f) => n + f.text.length + 12, 0),
  );
  const filtersOn = Boolean(sp.q || sp.company || sp.role || sp.interviewer || sp.status || sp.category || sp.cat || sp.theme || sp.round || sp.region || sp.prep || sp.detail || sp.tailor || pairOnly);

  const cards = [
    { key: "", name: "All questions", tone: null, list: everything },
    ...QUESTION_CATEGORIES.map((c) => ({ key: c as string, name: CATEGORY_LABELS[c] ?? c, tone: CATEGORY_TONES[c] ?? "process", list: everything.filter((q) => q.category === c) })),
  ].filter((c) => c.key === "" || c.list.length > 0 || c.key === category);

  return (
    <>
      <PageHeader
        title="Question bank"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <form action={randomQuestionAction}>
              {(["q", "category", "cat", "company", "role", "interviewer", "status", "theme", "round", "region", "prep", "detail", "tailor"] as const).map((k) =>
                sp[k] ? <input key={k} type="hidden" name={k} value={sp[k]} /> : null,
              )}
              <button type="submit" className={ICON_TOGGLE} title="Random question: practice one question from this list, never practiced first">
                <Shuffle aria-hidden />
                <span className="sr-only">Random question</span>
              </button>
            </form>
            <Link
              href={hrefWith({ answers: showAnswers ? undefined : "1" })}
              title={showAnswers ? "Hide answers: fold every question's answers away" : "Show answers: open every question's answers (yours, your best answer and the AI answer)"}
              aria-pressed={showAnswers}
              className={`${ICON_TOGGLE} ${showAnswers ? "bg-surface-2 text-accent-text" : ""}`}
            >
              {showAnswers ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              <span className="sr-only">{showAnswers ? "Hide answers" : "Show answers"}</span>
            </Link>
            <ButtonLink title="Import a transcript or document full of questions" href="/import" variant="secondary" icon={<FileUp />} className="ml-1">
              Import questions
            </ButtonLink>
            <ButtonLink title="Type one question, and your answer if you have one" href={adding ? hrefWith({}) : hrefWith({ add: "1" })} icon={<MessageSquarePlus />}>
              Add a question
            </ButtonLink>
          </div>
        }
      >
        {everything.length} questions. Repeats across interviews are merged into one.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {addedId ? (
        <Banner tone="ok">
          {sp.addedTo ? "Added to the question already in your bank" : "Added"}
          {addedText ? `: “${addedText}”` : ""}
          {sp.addedAnswer ? ", with your answer" : ""}
          {sp.addedWordings ? `, and ${sp.addedWordings} other ${sp.addedWordings === "1" ? "wording" : "wordings"}` : ""}.
        </Banner>
      ) : null}
      {sp.linked ? (
        <Banner tone="ok">
          Linked {sp.linked} {sp.linked === "1" ? "question" : "questions"} as other wordings
          {everything.find((q) => q.id === sp.linkedTo) ? ` of “${everything.find((q) => q.id === sp.linkedTo)?.text}”` : ""}. Their askings, answers and practice history are now on that question.
        </Banner>
      ) : null}
      {sp.wording && WORDING_DONE[sp.wording] ? <Banner tone="ok">{WORDING_DONE[sp.wording]}</Banner> : null}
      {sp.wordingsAdded ? (
        <Banner tone="ok">{sp.wordingsAdded === "0" ? "Those wordings were already there." : `Added ${sp.wordingsAdded} ${sp.wordingsAdded === "1" ? "wording" : "wordings"}.`}</Banner>
      ) : null}
      {adding ? (
        <AddQuestionPanel
          key={addedId ?? "new"}
          back={here}
          closeHref={here}
          bank={bankCandidates(db)}
          categories={QUESTION_CATEGORIES}
          workCategories={categoryOptions}
          jobs={opts.roles.map((r) => ({ id: r.id, label: r.company ? `${r.title} (${r.company})` : r.title }))}
          defaultRoleId={sp.role}
        />
      ) : null}
      {sp.aiStarted ? (
        <Banner tone="ok">
          Claude is writing AI answers for {sp.aiStarted} {sp.aiStarted === "1" ? "question" : "questions"} in the background. You can keep working; a notice shows when it ends.
        </Banner>
      ) : null}
      {sp.catStarted ? (
        <Banner tone="ok">
          Claude is setting categories for {sp.catStarted} {sp.catStarted === "1" ? "question" : "questions"} in the background. You can keep working; a notice shows when it ends.
        </Banner>
      ) : null}
      {sp.catRunning ? <Banner tone="info">Categories are already being set. Nothing new was started; wait for that run to finish.</Banner> : null}
      {sp.aiRunning ? <Banner tone="info">AI answers are already being written. Nothing new was started; wait for that run to finish.</Banner> : null}
      {sp.together ? (
        <Banner tone="ok">
          Linked {sp.together} questions as asked together. Each stays its own question, and the answer you gave shows on all of them under Answers.
        </Banner>
      ) : null}
      {sp.togetherDone === "unlinked" ? <Banner tone="ok">Unlinked. That question no longer shows the shared answer.</Banner> : null}
      {sp.togetherDone === "dismissed" ? <Banner tone="ok">Got it: not asked together. That suggestion won’t show again.</Banner> : null}
      {sp.togetherDone?.startsWith("accepted:") ? <Banner tone="ok">Linked {sp.togetherDone.slice(9)} suggestions as asked together.</Banner> : null}
      {pairOnly && shownSuggestions.length ? (
        <form action={acceptAllTogetherAction} className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-product/40 bg-product-soft px-4 py-3 text-sm">
          <input type="hidden" name="back" value={here} />
          {shownSuggestions.map((x) => (
            <input key={x.sourceId} type="hidden" name="pair" value={`${x.sourceId}|${x.withSourceId}`} />
          ))}
          <span className="text-ink">
            {shownSuggestions.length} {shownSuggestions.length === 1 ? "question has" : "questions have"} no answer of their own, next to one that does. Check each below, or link them all.
          </span>
          <SubmitButton title="Link every question listed here with the answered question next to it" icon={<Share2 aria-hidden />} variant="secondary" pending="Linking…">
            Link all {shownSuggestions.length}
          </SubmitButton>
        </form>
      ) : null}
      {pairOnly && !shownSuggestions.length ? <Banner tone="info">Nothing to check: no unanswered question sits next to an answered one.</Banner> : null}
      {sp.tagged ? <Banner tone="ok">Tagged {sp.tagged} {sp.tagged === "1" ? "question" : "questions"}.</Banner> : null}
      <div className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3.5">
        {cards.map((c) => {
          const on = (category ?? "") === c.key;
          const tone = c.tone ? TONE_CARD[c.tone] : null;
          const due = c.list.filter((q) => q.progress.status === "due").length;
          const fresh = c.list.filter((q) => q.progress.status === "new").length;
          return (
            <Link
              key={c.key || "all"}
              href={hrefWith({ category: c.key || undefined })}
              aria-current={on ? "true" : undefined}
              className={`flex flex-col gap-1 rounded-xl border-2 px-4 py-3.5 text-sm ${tone ? tone.card : "bg-surface"} ${
                on ? (tone ? tone.ring : "border-accent") : tone ? "border-transparent" : "border-line"
              }`}
            >
              <span className={`text-xs font-extrabold tracking-widest uppercase ${tone ? tone.label : "text-accent-text"}`}>{c.name}</span>
              <span className="text-3xl font-extrabold text-ink">{c.list.length}</span>
              <span className="text-[13px]">{due ? `${due} due for review` : fresh ? `${fresh} never practiced` : "all practiced"}</span>
            </Link>
          );
        })}
      </div>

      <form className="mb-4 flex flex-wrap items-center gap-2.5" role="search">
        {category ? <input type="hidden" name="category" value={category} /> : null}
        <KeepSortFields tableIds={["q"]} />
        <label className="relative min-w-60 flex-[1_1_320px]">
          <span className="sr-only">Search questions</span>
          <Search className="pointer-events-none absolute top-3 left-3.5 size-4 text-muted" aria-hidden />
          <input name="q" defaultValue={sp.q} placeholder="Search questions and answers…" className={`${inputClass} pl-10`} />
        </label>
        <select name="cat" defaultValue={sp.cat ?? ""} aria-label="Category" className={selectClass}>
          <option value="">Category: all</option>
          {categoryList.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="none">Category: none yet</option>
        </select>
        {opts.themes.length ? (
          <select name="theme" defaultValue={sp.theme ?? ""} aria-label="Theme" className={selectClass}>
            <option value="">Theme: all</option>
            {opts.themes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        ) : null}
        <select name="round" defaultValue={sp.round ?? ""} aria-label="Asked in" className={selectClass}>
          <option value="">Asked in: any round</option>
          <optgroup label="Interview round">
            {ROUND_NUMBER_CHOICES.map((n) => (
              <option key={n} value={`#${n}`}>
                {roundNumberLabel(n)}
              </option>
            ))}
          </optgroup>
          {opts.askedIn.length ? (
            <optgroup label="Kind of round">
              {opts.askedIn.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
        <RegionSelect name="region" choices={opts.regionChoices} defaultValue={sp.region ?? ""} />
        <select name="prep" defaultValue={sp.prep ?? ""} aria-label="Prep status" className={selectClass}>
          <option value="">Prep: any</option>
          {PREP_STATUSES.map((p) => (
            <option key={p} value={p}>
              {PREP_LABELS[p]}
            </option>
          ))}
          <option value="none">Prep: not set</option>
        </select>
        <select name="interviewer" defaultValue={sp.interviewer ?? ""} aria-label="Asked by" className={selectClass}>
          <option value="">Asked by: anyone</option>
          {opts.interviewers.map((i) => (
            <option key={i.id} value={i.id}>
              {i.company ? `${i.name} (${i.company})` : i.name}
            </option>
          ))}
        </select>
        <select name="status" defaultValue={sp.status ?? ""} aria-label="Status" className={selectClass}>
          <option value="">Status: all</option>
          {(Object.keys(STATUSES) as PracticeStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUSES[s].label}
            </option>
          ))}
        </select>
        <select name="company" defaultValue={sp.company ?? ""} aria-label="Company" className={selectClass}>
          <option value="">All companies</option>
          {opts.companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select name="role" defaultValue={sp.role ?? ""} aria-label="Role" className={selectClass}>
          <option value="">All roles</option>
          {opts.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.company ? `${r.title} (${r.company})` : r.title}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" name="detail" value="1" defaultChecked={sp.detail === "1"} />
          Needs my detail
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" name="tailor" value="1" defaultChecked={sp.tailor === "1"} />
          Tailor per company
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold text-ink" title="Questions from a transcript with no answer of their own, next to one that has an answer: they may have been asked together">
          <input type="checkbox" name="pair" value="1" defaultChecked={pairOnly} />
          Possibly asked together{suggestions.size ? ` (${suggestions.size})` : ""}
        </label>
        <button title="Apply the filters" type="submit" className={buttonClass("secondary")}>
          <Filter aria-hidden />
          Filter
        </button>
        {filtersOn ? (
          <Link title="Clear every filter" href="/questions" className={buttonClass("ghost")}>
            <X aria-hidden />
            Clear
          </Link>
        ) : null}
      </form>

      <datalist id="theme-choices">
        {opts.themes.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <BulkTagBar
        back={here}
        themes={opts.themes}
        roundChoices={opts.roundChoices}
        regionChoices={opts.regionChoices}
        categories={QUESTION_CATEGORIES}
        workCategories={categoryOptions}
        where={whereOptions(db)}
        texts={Object.fromEntries(rows.map((q) => [q.id, q.text]))}
        together={choices}
        aiCategories={{
          hasKey: claude.ready,
          categoryNames: categoryList.map((c) => c.name),
          categorizedIds: rows.filter((q) => q.categories.length > 0).map((q) => q.id),
          modelLabel: modelLabel((await claudeClient())?.modelFor("suggest-categories") ?? claude.model),
        }}
        ai={{
          hasKey: claude.ready,
          verifiedFacts: readiness.verifiedFacts,
          unverifiedFacts: readiness.unverifiedFacts,
          answered: readiness.answered,
          perQuestionUsd: estimate?.perQuestionUsd ?? null,
          costBasis: estimate?.basis ?? null,
          modelLabel: estimate?.modelLabel ?? modelLabel(answerModel),
          concurrency: AI_ANSWER_CONCURRENCY,
        }}
      />
      <SortableTable
        id="q"
        caption="Questions in the bank"
        columns={[
          { key: "select", label: null, srLabel: "Select", sortable: false, thClassName: "w-10 pr-0", tdClassName: "pr-0" },
          { key: "question", label: "Question" },
          { key: "type", label: <span title="How the question is asked and scored">Type</span> },
          { key: "categories", label: <span title="Your categories: what part of the job the question tests. Manage the list under Questions, Categories.">Categories</span> },
          { key: "company", label: "Company" },
          { key: "job", label: "Job" },
          { key: "round", label: <span title="The interview on the job page this question was asked in (from the transcript attached to it)">Round</span> },
          { key: "region", label: "Region" },
          { key: "askedBy", label: "Asked by" },
          { key: "answers", label: <span title="Your own answers, your best answer and the AI answer. Open Answers under a question to read them.">Answers</span> },
          { key: "score", label: "Best score" },
          { key: "status", label: <span title="Worked out from your practice">Status</span> },
          { key: "prep", label: <span title="Set by you, with Tag selected">Prep</span> },
          { key: "actions", label: null, srLabel: "Actions", sortable: false, tdClassName: "align-middle" },
        ]}
        rows={rows.map((q) => {
          const manyJobs = q.jobs.length > 1;
          const jobOf = new Map(q.jobs.map((j) => [j.roleId, j]));
          const qa = answersOf(answers, q.id);
          const groups = together.get(q.id);
          const shared = sharedAnswerCount(q.id, groups);
          const suggestion = suggestions.get(q.id);
          const hasAnswers = qa.mine.length + qa.best.length + qa.ai.length + shared > 0 || Boolean(groups?.length);
          return {
            key: q.id,
            panels: [
              {
                key: "tags",
                content: (
                  <form action={setQuestionTagsAction.bind(null, q.id, here)} className="space-y-3 rounded-lg border border-line bg-surface p-4 text-xs">
                    <input type="hidden" name="categoriesShown" value="1" />
                    <CategoryPicker name="categories" options={categoryOptions} selected={q.categories.map((c) => c.id)} />
                    <label className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-ink">Theme</span>
                      <input name="theme" list="theme-choices" defaultValue={q.theme ?? ""} maxLength={200} placeholder="Pick or type a theme" className={`${inputClass} min-h-9 max-w-sm py-1 text-[13px]`} />
                    </label>
                    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <legend className="mb-1 font-bold text-ink">Asked in</legend>
                      {[...new Set([...opts.roundChoices, ...q.askedIn])].map((r) => (
                        <label key={r} className="flex items-center gap-1.5">
                          <input type="checkbox" name="round" value={r} defaultChecked={q.askedIn.includes(r)} />
                          {r}
                        </label>
                      ))}
                      <input name="roundOther" maxLength={200} placeholder="Other rounds, comma separated" className={`${inputClass} min-h-9 max-w-xs py-1 text-[13px]`} />
                    </fieldset>
                    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <legend className="mb-1 font-bold text-ink">Region</legend>
                      <input type="hidden" name="regionsShown" value="1" />
                      <RegionCheckboxes name="region" choices={[...new Set([...opts.regionChoices, ...q.regions])]} defaultValue={q.regions} />
                    </fieldset>
                    <button title="Save this question's categories, theme, rounds and regions" type="submit" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                      <Save aria-hidden />
                      Save
                    </button>
                  </form>
                ),
              },
              { key: "wordings", content: <WordingsPanel questionId={q.id} wordings={q.wordings} back={here} />, defaultOpen: sp.wordingsOpen === q.id || (sp.linkedTo === q.id && q.wordings.length > 0) },
              {
                key: "answers",
                content: <AnswersPanel answers={qa} facts={factMap} back={here} together={groups?.length ? <TogetherAnswers questionId={q.id} groups={groups} back={here} /> : null} />,
                defaultOpen: showAnswers && hasAnswers,
              },
            ],
            sort: {
              question: q.text,
              type: CATEGORY_LABELS[q.category] ?? q.category,
              categories: q.categories[0]?.name ?? null,
              company: q.companies[0] ?? null,
              job: q.jobs[0]?.title ?? null,
              round: q.rounds[0]?.number ?? null,
              askedBy: q.askedBy[0] ?? null,
              score: q.progress.bestScore ?? null,
              answers: (qa.mine.length + shared) * 4 + (qa.best.some((b) => b.status === "verified") ? 2 : qa.best.length ? 1 : 0) + (qa.ai.length ? 1 : 0) || null,
              status: STATUS_ORDER[q.progress.status],
              region: q.regions[0] ?? null,
              prep: q.prepStatus ? PREP_STATUSES.indexOf(q.prepStatus) : null,
            },
            cells: {
              select: (
                <input
                  type="checkbox"
                  name="questionId"
                  value={q.id}
                  form={BULK_FORM_ID}
                  data-bulk-row=""
                  aria-label={`Select: ${q.text.slice(0, 80)}`}
                  className="mt-0.5 size-5 cursor-pointer accent-accent"
                />
              ),
              question: (
                <div className="min-w-72">
                  <div className="font-semibold text-ink">{q.text}</div>
                  {q.theme || q.askedIn.length || q.needsDetail || q.tailor || q.hasUpgrade ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {q.theme ? <Chip>{q.theme}</Chip> : null}
                      {q.askedIn.length ? <span className="text-xs text-muted">Asked in:</span> : null}
                      {q.askedIn.map((r) => (
                        <Chip key={r} tone="process">{r}</Chip>
                      ))}
                      {q.needsDetail ? <Chip tone="danger">Needs my detail</Chip> : null}
                      {q.tailor ? <Chip tone="product">Tailor per company</Chip> : null}
                      {q.hasUpgrade ? <Chip tone="people">Answer upgrade</Chip> : null}
                    </div>
                  ) : null}
                  <TogetherChips questionId={q.id} groups={groups} />
                  {suggestion ? <TogetherHint suggestion={suggestion} back={here} /> : null}
                  {q.wordings.length ? (
                    <ul className="mt-1.5 space-y-0.5 text-[13px] text-text">
                      {q.wordings.map((w) => (
                        <li key={w.id}>
                          <span className="text-xs text-muted">Also asked as: </span>
                          {w.text}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-1.5 flex flex-col items-start gap-1">
                    <RowPanelToggle rowKey={q.id} panelKey="tags" title="Set this question's categories, theme, the rounds it is asked in and its regions">
                      {q.categories.length || q.theme || q.askedIn.length || q.regions.length ? "Edit categories, theme, rounds and regions" : "Add categories, a theme, rounds and regions"}
                    </RowPanelToggle>
                    <RowPanelToggle rowKey={q.id} panelKey="wordings" title="Other ways this same question is asked: add, unlink, delete or make one the main wording">
                      {q.wordings.length ? `Other wordings (${q.wordings.length})` : "Add another way to ask this"}
                    </RowPanelToggle>
                    <RowPanelToggle rowKey={q.id} panelKey="answers" title="Show your answers, your best answer and the AI answer for this question">
                      {answersLabel(qa, shared)}
                    </RowPanelToggle>
                  </div>
                  {q.competencies.length || q.timesAsked > 1 ? (
                    <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted">
                      {q.competencies.length ? <span>{q.competencies.join(", ")}</span> : null}
                      {q.timesAsked > 1 ? <span>· asked {q.timesAsked} times</span> : null}
                    </div>
                  ) : null}
                </div>
              ),
              type: <Chip tone={CATEGORY_TONES[q.category]}>{CATEGORY_LABELS[q.category]}</Chip>,
              categories: q.categories.length ? (
                <div className="flex min-w-32 flex-wrap gap-1">
                  {q.categories.map((c) => (
                    <Link key={c.id} href={hrefWith({ cat: c.id })} title={`Show only ${c.name} questions`}>
                      <CategoryChip name={c.name} hex={c.hex} />
                    </Link>
                  ))}
                </div>
              ) : (
                <Dash />
              ),
              company: q.companyLinks.length ? (
                <ul className="space-y-1">
                  {q.companyLinks.map((c) => (
                    <li key={c.id}>
                      <CellLink href={companyHref(c.id)}>{c.name}</CellLink>
                    </li>
                  ))}
                </ul>
              ) : (
                <Dash />
              ),
              job: q.jobs.length ? (
                <ul className="space-y-1">
                  {q.jobs.map((j) => (
                    <li key={j.roleId}>
                      <CellLink href={jobHref(j.roleId)} title={j.company ? `${j.title} at ${j.company}` : j.title}>
                        {j.title}
                      </CellLink>
                    </li>
                  ))}
                </ul>
              ) : (
                <Dash />
              ),
              round: q.rounds.length ? (
                <ul className="min-w-44 max-w-64 space-y-1">
                  {q.rounds.map((r) => (
                    <li key={r.roundId}>
                      {manyJobs ? <span className="text-muted">{jobOf.get(r.roleId)?.company ?? jobOf.get(r.roleId)?.title}: </span> : null}
                      <CellLink href={interviewHref(r.roleId, r.roundId)} title={`Interview on ${r.date}`}>
                        Round {r.number}
                      </CellLink>{" "}
                      <span className="text-muted">· {r.name}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Dash />
              ),
              askedBy: q.askers.length ? (
                <ul className="space-y-1">
                  {q.askers.map((a) => (
                    <li key={a.name}>
                      {a.id && a.companyId ? <CellLink href={personHref(a.companyId, a.id)}>{a.name}</CellLink> : a.name}
                      {a.detail ? <span className="block text-xs text-muted">{a.detail}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <Dash />
              ),
              answers: <AnswerCounts answers={qa} shared={shared} />,
              score: <span className="font-semibold">{q.progress.bestScore ?? "Not yet"}</span>,
              region: <RegionChips regions={q.regions} empty={<Dash />} />,
              prep: q.prepStatus ? <span className={`font-bold whitespace-nowrap ${PREP_TONES[q.prepStatus]}`}>{PREP_LABELS[q.prepStatus]}</span> : <Dash />,
              status: <span className={`font-bold whitespace-nowrap ${STATUSES[q.progress.status].className}`}>{STATUSES[q.progress.status].label}</span>,
              actions: (
                <form action={startPracticeAction}>
                  <input type="hidden" name="question" value={q.id} />
                  <button type="submit" title="Practice this question" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                    <Play aria-hidden />
                    {/* Icon only on narrower screens so the wide table keeps its last column in view. */}
                    <span className="sr-only min-[1800px]:not-sr-only">Practice</span>
                  </button>
                </form>
              ),
            },
          };
        })}
        empty={
          <div className="p-6 text-center text-sm">
            {everything.length ? (
              <>No questions match. <Link href="/questions" className="font-bold text-accent-text underline">Clear the filters</Link>.</>
            ) : (
              <>Your bank is empty. <Link href="/import" className="font-bold text-accent-text underline">Import a transcript</Link> to fill it.</>
            )}
          </div>
        }
      />
    </>
  );
}
