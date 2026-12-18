import { QuestionLadder } from "@/components/question-ladder";
import { ladderRank, questionLadder } from "@/lib/services/question-ladder";
import { Eye, EyeOff, FileUp, Filter, MessageSquarePlus, Play, Search, Share2, Shuffle, SlidersHorizontal, X } from "lucide-react";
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
import { aiLastRun, claudeClient, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { aiAnswerReadiness, AI_ANSWER_CONCURRENCY, answersOf, estimateAiAnswerCost, questionAnswers } from "@/lib/services/bank-answers";
import { listFacts } from "@/lib/services/profile";
import { modelLabel } from "@/lib/ai/pricing";
import { PREP_STATUSES, QUESTION_CATEGORIES, type QuestionCategory } from "@/lib/db/schema";
import { PREP_LABELS, PREP_TONES } from "@/lib/questions/prep-status";
import { RegionSelect } from "@/components/region-select";
import { RegionChips } from "@/components/region-chips";
import { filterOptions, listQuestions, parseAskedInFilter, ROUND_NUMBER_CHOICES, roundNumberLabel, whereOptions } from "@/lib/services/bank";
import { bankWithProgress, type PracticeStatus } from "@/lib/services/overview";
import { randomQuestionAction, startPracticeAction } from "../practice/actions";
import { AddQuestionPanel } from "./add-question-panel";
import { bankCandidates } from "@/lib/services/question-links";
import { AnswerCounts, AnswersPanel, answersLabel } from "./answers-panel";
import { askedTogetherByQuestion, togetherChoices, togetherSuggestions } from "@/lib/services/asked-together";
import { sharedAnswerCount, TogetherAnswers, TogetherHint } from "./together-section";
import { acceptAllTogetherAction } from "./together-actions";
import { BULK_FORM_ID, BulkTagBar } from "./bulk-tag-bar";
import { CategoryChip } from "@/components/category-picker";
import { listCategories } from "@/lib/services/work-categories";
import { regionLabels } from "@/lib/questions/regions";
import {
  FILTER_PARAMS,
  groupRows,
  groupSizes,
  hasAnyAnswer,
  matchesRailFilters,
  NO_GROUP,
  paginate,
  parseGroupBy,
  parsePage,
  parsePageSize,
  parseRailFilters,
  savedViewQuery,
  type GroupKey,
} from "@/lib/questions/bank-view";
import { groupKeyFor } from "@/lib/questions/bank-groups";
import { sortRows, type SortValue } from "@/lib/table/sort";
import { listSavedViews } from "@/lib/services/saved-views";
import { BankPager } from "./bank-pager";
import { BankRail, type RailLink, type RailSection } from "./bank-rail";
import { GroupByToggle } from "./group-by-toggle";
import { QuestionDetail } from "./question-detail";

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
  /** Left rail lists: "no"/"yes" (anything under Answers), asked at least N times, added in the last N days. */
  answered?: string;
  asked?: string;
  recent?: string;
  /** 1-based page and rows per page (10, 25, 50, 100). */
  page?: string;
  size?: string;
  /** What the list is grouped by (GROUP_BY), or none. */
  group?: string;
  /** The question shown in the detail panel. */
  open?: string;
  viewSaved?: string;
  viewDeleted?: string;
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
const TRANSIENT = new Set(["error", "tagged", "aiStarted", "aiRunning", "catStarted", "catRunning", "add", "added", "addedTo", "addedAnswer", "addedWordings", "linked", "linkedTo", "wording", "wordingsAdded", "wordingsOpen", "together", "togetherDone", "viewSaved", "viewDeleted"]);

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

/** Columns the list sorts by on the server (it shows one page, so the sort must cover every page). */
const SORTABLE = ["question", "type", "categories", "company", "job", "round", "region", "askedBy", "answers", "score", "status", "prep"] as const;
type SortKey = (typeof SORTABLE)[number];

/** Filters that sit behind More filters; the rest are on the bar. */
const MORE_FILTERS = ["category", "theme", "round", "region", "prep", "interviewer", "role", "answered", "asked", "recent", "detail", "tailor", "pair"] as const;

export default async function QuestionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const category = QUESTION_CATEGORIES.find((c) => c === sp.category) as QuestionCategory | undefined;
  const status = (Object.keys(STATUSES) as PracticeStatus[]).find((s) => s === sp.status);
  const prep = sp.prep === "none" ? "none" : PREP_STATUSES.find((p) => p === sp.prep);
  const rail = parseRailFilters(sp);
  const size = parsePageSize(sp.size);
  const groupBy = parseGroupBy(sp.group);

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
  const answers = questionAnswers(db);
  const hasAnswer = (id: string) => hasAnyAnswer(id, answersOf(answers, id), together.get(id));
  const ladderOf = (id: string, progress: { seenCount: number; bestScore: number | null }) =>
    questionLadder({ verifiedBest: answersOf(answers, id).best.some((b) => b.status === "verified"), seenCount: progress.seenCount, bestScore: progress.bestScore });
  const now = new Date();
  const matching = filtered.filter(
    (r) => (!status || r.progress.status === status) && (!pairOnly || suggestions.has(r.id)) && matchesRailFilters(r, rail, hasAnswer, now),
  );
  const opts = filterOptions(db);
  const categoryList = listCategories(db);
  const categoryOptions = categoryList.map(({ id, name, hex }) => ({ id, name, hex }));
  const savedViews = listSavedViews(db);

  // Links keep every other filter and the view (sort, grouping, rows per page). A changed filter starts again on page 1.
  const hrefWith = (patch: Partial<Params>, keepPage = false) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && !TRANSIENT.has(k) && !(k in patch) && (keepPage || k !== "page")) next.set(k, v);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
    const qs = next.toString();
    return qs ? `/questions?${qs}` : "/questions";
  };
  const here = hrefWith({}, true);
  const clearFilters = hrefWith(Object.fromEntries(FILTER_PARAMS.map((k) => [k, undefined])) as Partial<Params>);
  const viewQuery = savedViewQuery(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"));
  const activeView = savedViews.find((v) => v.query === viewQuery) ?? null;
  const showAnswers = sp.answers === "1";
  const adding = sp.add === "1";
  const addedId = sp.added ?? sp.addedTo;
  const addedText = addedId ? everything.find((q) => q.id === addedId)?.text : undefined;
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

  // ---- Sort (every page), group, then cut out the page shown ----
  const sortValue = (q: (typeof matching)[number], key: SortKey): SortValue => {
    switch (key) {
      case "question":
        return q.text;
      case "type":
        return CATEGORY_LABELS[q.category] ?? q.category;
      case "categories":
        return q.categories[0]?.name ?? null;
      case "company":
        return q.companies[0] ?? null;
      case "job":
        return q.jobs[0]?.title ?? null;
      case "round":
        return q.rounds[0]?.number ?? null;
      case "region":
        return q.regions[0] ?? null;
      case "askedBy":
        return q.askedBy[0] ?? null;
      case "answers": {
        const qa = answersOf(answers, q.id);
        const shared = sharedAnswerCount(q.id, together.get(q.id));
        return (qa.mine.length + shared) * 4 + (qa.best.some((b) => b.status === "verified") ? 2 : qa.best.length ? 1 : 0) + (qa.ai.length ? 1 : 0) || null;
      }
      case "score":
        return q.progress.bestScore ?? null;
      case "status":
        return ladderRank(ladderOf(q.id, q.progress)) * 3 + STATUS_ORDER[q.progress.status];
      case "prep":
        return q.prepStatus ? PREP_STATUSES.indexOf(q.prepStatus) : null;
    }
  };
  const sortKey = SORTABLE.find((k) => k === sp.qSort);
  const sorted = sortKey ? sortRows(matching, (q) => sortValue(q, sortKey), sp.qDir === "desc" ? "desc" : "asc") : matching;
  const groupLabels = { type: (c: string) => CATEGORY_LABELS[c] ?? c, status: (s: PracticeStatus) => STATUSES[s].label };
  const grouped = groupBy ? groupRows(sorted, (q) => groupKeyFor(q, groupBy, groupLabels)) : sorted.map((row) => ({ row, group: null as GroupKey | null, first: false }));
  const sizes = groupBy ? groupSizes(grouped as { row: (typeof sorted)[number]; group: GroupKey; first: boolean }[]) : new Map<string, number>();
  const practicedIn = new Map<string, number>();
  for (const g of grouped) if (g.group && g.row.progress.status !== "new") practicedIn.set(g.group.key, (practicedIn.get(g.group.key) ?? 0) + 1);
  const paged = paginate(grouped, parsePage(sp.page), size);
  const pageRows = paged.items;
  const pageHref = (n: number) => hrefWith({ page: n > 1 ? String(n) : undefined }, false);
  const sizeHref = (n: number) => hrefWith({ size: n === 25 ? undefined : String(n) });

  // ---- The detail panel ----
  const openId = sp.open ?? sp.wordingsOpen ?? (sp.linkedTo && everything.find((q) => q.id === sp.linkedTo)?.wordings.length ? sp.linkedTo : undefined);
  const openRow = openId ? (everything.find((q) => q.id === openId) ?? null) : null;
  const openHref = (id: string) => hrefWith({ open: id }, true);
  const closeHref = hrefWith({ open: undefined }, true);
  const openIndex = openRow ? pageRows.findIndex((g) => g.row.id === openRow.id) : -1;
  const prevRow = openIndex > 0 ? pageRows[openIndex - 1] : undefined;
  const nextRow = openIndex >= 0 ? pageRows[openIndex + 1] : undefined;

  // ---- Left rail ----
  const railLink = (key: string, label: string, list: readonly { id: string }[] | number, patch: Partial<Params>, title: string, dot?: string): RailLink => {
    const active = Object.entries(patch).every(([k, v]) => (sp as Record<string, string | undefined>)[k] === v);
    const off = Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) as Partial<Params>;
    return { key, label, count: typeof list === "number" ? list : list.length, href: hrefWith(active ? off : patch), active, title: active ? `${title} (on: click to turn off)` : title, dot };
  };
  const nothingFiltered = FILTER_PARAMS.every((k) => !sp[k]);
  const railSections: RailSection[] = [
    {
      title: "Lists",
      links: [
        { key: "all", label: "All questions", count: everything.length, href: clearFilters, active: nothingFiltered, title: "Every question in the bank: clears the filters, keeps the sort and grouping" },
        railLink("new", "Never practiced", everything.filter((q) => q.progress.status === "new"), { status: "new" }, "Questions you have not practiced yet"),
        railLink("due", "Due for review", everything.filter((q) => q.progress.status === "due"), { status: "due" }, "Practiced before and due again"),
        railLink("noanswer", "No answer yet", everything.filter((q) => !hasAnswer(q.id)), { answered: "no" }, "Nothing under Answers yet: no answer of yours, no best answer, no AI answer"),
        railLink("asked2", "Asked 2+ times", everything.filter((q) => q.timesAsked >= 2), { asked: "2" }, "Asked in two interviews or more: the ones that keep coming up"),
        railLink("detail", "Needs my detail", everything.filter((q) => q.needsDetail), { detail: "1" }, "Answers that still have a placeholder for your own detail"),
        railLink("ready", "Ready", everything.filter((q) => q.prepStatus === "ready"), { prep: "ready" }, "Prep set to Ready"),
        railLink("recent", "Added this week", everything.filter((q) => now.getTime() - q.addedAt.getTime() <= 7 * 86_400_000), { recent: "7" }, "Added to the bank in the last 7 days"),
        ...(suggestions.size ? [railLink("pair", "Possibly asked together", suggestions.size, { pair: "1" }, "Questions with no answer of their own, next to one that has an answer in the same transcript")] : []),
      ].filter((l) => l.key === "all" || l.count > 0 || l.active),
    },
    {
      title: "Types",
      links: QUESTION_CATEGORIES.map((c) => railLink(`type-${c}`, CATEGORY_LABELS[c] ?? c, everything.filter((q) => q.category === c), { category: c }, `${CATEGORY_LABELS[c] ?? c} questions`)).filter(
        (l) => l.count > 0 || l.active,
      ),
    },
    {
      title: "Categories",
      links: [
        ...categoryList.map((c) => railLink(`cat-${c.id}`, c.name, everything.filter((q) => q.categories.some((x) => x.id === c.id)), { cat: c.id }, `Questions in ${c.name}`, c.hex)),
        railLink("cat-none", "No category yet", everything.filter((q) => !q.categories.length), { cat: "none" }, "Questions with no category: AI categories can set them"),
      ].filter((l) => l.count > 0 || l.active),
    },
    {
      title: "Companies",
      links: opts.companies
        .map((c) => railLink(`co-${c.id}`, c.name, everything.filter((q) => q.companyLinks.some((x) => x.id === c.id)), { company: c.id }, `Questions asked at ${c.name}`))
        .filter((l) => l.count > 0 || l.active),
    },
  ];

  // ---- Active filter chips ----
  const roundFilterLabel = (v: string) => {
    const m = /^#(\d+)$/.exec(v);
    return m ? roundNumberLabel(Number(m[1])) : v;
  };
  const chipLabel: Record<(typeof FILTER_PARAMS)[number], (v: string) => string> = {
    q: (v) => `Search: “${v}”`,
    category: (v) => `Type: ${CATEGORY_LABELS[v] ?? v}`,
    cat: (v) => (v === "none" ? "No category yet" : `Category: ${categoryList.find((c) => c.id === v)?.name ?? "unknown"}`),
    company: (v) => `Company: ${opts.companies.find((c) => c.id === v)?.name ?? "unknown"}`,
    role: (v) => `Job: ${opts.roles.find((r) => r.id === v)?.title ?? "unknown"}`,
    interviewer: (v) => `Asked by: ${opts.interviewers.find((i) => i.id === v)?.name ?? "unknown"}`,
    status: (v) => `Status: ${STATUSES[v as PracticeStatus]?.label ?? v}`,
    theme: (v) => `Theme: ${v}`,
    round: (v) => `Asked in: ${roundFilterLabel(v)}`,
    region: (v) => `Region: ${regionLabels([v])[0] ?? v}`,
    prep: (v) => (v === "none" ? "Prep not set" : `Prep: ${PREP_LABELS[v as keyof typeof PREP_LABELS] ?? v}`),
    detail: () => "Needs my detail",
    tailor: () => "Tailor per company",
    pair: () => "Possibly asked together",
    answered: (v) => (v === "no" ? "No answer yet" : "Has an answer"),
    asked: (v) => `Asked ${v}+ times`,
    recent: (v) => (v === "7" ? "Added this week" : `Added in the last ${v} days`),
  };
  const activeFilters = FILTER_PARAMS.filter((k) => sp[k]).map((k) => ({ key: k, label: chipLabel[k](sp[k] as string), href: hrefWith({ [k]: undefined } as Partial<Params>) }));
  const moreOn = MORE_FILTERS.filter((k) => sp[k]).length;
  const shownSuggestions = pairOnly ? matching.flatMap((r) => suggestions.get(r.id) ?? []) : [];

  return (
    <>
      <PageHeader
        title="Question bank"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <form action={randomQuestionAction}>
              {FILTER_PARAMS.filter((k) => k !== "pair").map((k) => (sp[k] ? <input key={k} type="hidden" name={k} value={sp[k]} /> : null))}
              <button type="submit" className={ICON_TOGGLE} title="Random question: practice one question from this list, never practiced first">
                <Shuffle aria-hidden />
                <span className="sr-only">Random question</span>
              </button>
            </form>
            <Link
              href={hrefWith({ answers: showAnswers ? undefined : "1" }, true)}
              title={showAnswers ? "Hide answers: fold every question's answers away" : "Show answers: open the answers of every question on this page (yours, your best answer and the AI answer)"}
              aria-pressed={showAnswers}
              className={`${ICON_TOGGLE} ${showAnswers ? "bg-surface-2 text-accent-text" : ""}`}
            >
              {showAnswers ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              <span className="sr-only">{showAnswers ? "Hide answers" : "Show answers"}</span>
            </Link>
            <ButtonLink title="Import a transcript or document full of questions" href="/import" variant="secondary" icon={<FileUp />} className="ml-1">
              Import questions
            </ButtonLink>
            <ButtonLink title="Type one question, and your answer if you have one" href={adding ? hrefWith({}, true) : hrefWith({ add: "1" }, true)} icon={<MessageSquarePlus />}>
              Add a question
            </ButtonLink>
          </div>
        }
      >
        {everything.length} questions. Repeats across interviews are merged into one. Pick a list on the left, click a question to open it on the right.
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
      {sp.viewSaved ? <Banner tone="ok">Saved the view “{sp.viewSaved}”. It is under Saved views on the left.</Banner> : null}
      {sp.viewDeleted ? <Banner tone="ok">View deleted. The questions in it are still in the bank.</Banner> : null}

      <div className={`grid items-start gap-5 xl:grid-cols-[15rem_minmax(0,1fr)] ${openRow ? "2xl:grid-cols-[15rem_minmax(0,1fr)_minmax(24rem,30rem)]" : ""}`}>
        <aside className="xl:sticky xl:top-[calc(var(--pinned-top,0px)+1rem)] xl:max-h-[calc(100vh-var(--pinned-top,0px)-2rem)] xl:overflow-y-auto">
          <BankRail sections={railSections} views={savedViews} activeViewId={activeView?.id ?? null} back={here} query={viewQuery} />
        </aside>

        <div className="min-w-0">
          <form className="mb-3 flex flex-wrap items-center gap-2.5" role="search">
            <KeepSortFields tableIds={["q"]} />
            {sp.group ? <input type="hidden" name="group" value={sp.group} /> : null}
            {sp.size ? <input type="hidden" name="size" value={sp.size} /> : null}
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
            <select name="company" defaultValue={sp.company ?? ""} aria-label="Company" className={selectClass}>
              <option value="">Company: all</option>
              {opts.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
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
            <details className="group relative">
              <summary
                title="Type, theme, round, region, prep, asked by, job, answers and more"
                className={`${buttonClass("secondary")} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
              >
                <SlidersHorizontal aria-hidden />
                More filters
                {moreOn ? <span className="rounded-full bg-accent px-1.5 text-xs text-on-accent">{moreOn}</span> : null}
              </summary>
              <div className="absolute top-full right-0 z-30 mt-2 grid w-[min(52rem,calc(100vw-3rem))] gap-2.5 rounded-xl border border-line bg-surface p-4 shadow-lg sm:grid-cols-2 lg:grid-cols-3">
                <select name="category" defaultValue={sp.category ?? ""} aria-label="Type" className={selectClass}>
                  <option value="">Type: all</option>
                  {QUESTION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c] ?? c}
                    </option>
                  ))}
                </select>
                <select name="theme" defaultValue={sp.theme ?? ""} aria-label="Theme" className={selectClass}>
                  <option value="">Theme: all</option>
                  {opts.themes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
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
                <select name="role" defaultValue={sp.role ?? ""} aria-label="Job" className={selectClass}>
                  <option value="">Job: all</option>
                  {opts.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.company ? `${r.title} (${r.company})` : r.title}
                    </option>
                  ))}
                </select>
                <select name="answered" defaultValue={sp.answered ?? ""} aria-label="Answers" className={selectClass}>
                  <option value="">Answers: any</option>
                  <option value="no">No answer yet</option>
                  <option value="yes">Has an answer</option>
                </select>
                <div className="flex flex-col gap-1.5 text-sm font-semibold text-ink sm:col-span-2 lg:col-span-1">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="asked" value="2" defaultChecked={sp.asked === "2"} />
                    Asked 2+ times
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="recent" value="7" defaultChecked={sp.recent === "7"} />
                    Added this week
                  </label>
                </div>
                <div className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="detail" value="1" defaultChecked={sp.detail === "1"} />
                    Needs my detail
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="tailor" value="1" defaultChecked={sp.tailor === "1"} />
                    Tailor per company
                  </label>
                  <label className="flex items-center gap-2" title="Questions from a transcript with no answer of their own, next to one that has an answer: they may have been asked together">
                    <input type="checkbox" name="pair" value="1" defaultChecked={pairOnly} />
                    Possibly asked together{suggestions.size ? ` (${suggestions.size})` : ""}
                  </label>
                </div>
                <div className="flex items-end sm:col-span-2 lg:col-span-3">
                  <button title="Apply the filters" type="submit" className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}>
                    <Filter aria-hidden />
                    Apply filters
                  </button>
                </div>
              </div>
            </details>
            <button title="Apply the filters" type="submit" className={buttonClass("secondary")}>
              <Filter aria-hidden />
              Filter
            </button>
          </form>

          <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
            {activeFilters.length ? (
              <>
                <span className="text-muted">Active:</span>
                {activeFilters.map((f) => (
                  <Link
                    key={f.key}
                    href={f.href}
                    title={`Remove this filter: ${f.label}`}
                    className="inline-flex items-center gap-1 rounded-full bg-process-soft px-2.5 py-0.5 text-xs font-bold text-process hover:underline"
                  >
                    {f.label}
                    <X aria-hidden className="size-3" />
                  </Link>
                ))}
                <Link href={clearFilters} title="Clear every filter; keep the sort, grouping and rows per page" className="font-semibold text-accent-text hover:underline">
                  Clear all
                </Link>
              </>
            ) : (
              <span className="text-muted">No filters on.</span>
            )}
            <span className="ml-auto">
              <GroupByToggle current={groupBy} />
            </span>
          </div>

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
            texts={Object.fromEntries(matching.map((q) => [q.id, q.text]))}
            matchingIds={sorted.map((q) => q.id)}
            pageRowIds={pageRows.map((g) => g.row.id)}
            together={choices}
            aiCategories={{
              hasKey: claude.ready,
              categoryNames: categoryList.map((c) => c.name),
              categorizedIds: matching.filter((q) => q.categories.length > 0).map((q) => q.id),
              modelLabel: modelLabel((await claudeClient())?.modelFor("suggest-categories") ?? claude.model),
              lastRun: aiLastRun("bank-categories"),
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
              lastRun: { classic: aiLastRun("bank-answers:classic"), demo: aiLastRun("bank-answers:demo") },
            }}
          />
          <div className="mb-2">
            <BankPager compact page={paged.page} pages={paged.pages} total={paged.total} from={paged.from} to={paged.to} size={size} hrefFor={pageHref} sizeHref={sizeHref} />
          </div>
          <SortableTable
            id="q"
            serverSort
            caption="Questions in the bank"
            columns={[
              { key: "select", label: null, srLabel: "Select", sortable: false, thClassName: "w-10 pr-0", tdClassName: "pr-0" },
              { key: "question", label: "Question" },
              { key: "status", label: <span title="Prepared: a verified best answer. Practiced: said out loud or reviewed. Proven: scored 80 or better.">Loop</span> },
              { key: "type", label: <span title="How the question is asked and scored">Type</span> },
              { key: "categories", label: <span title="Your categories: what part of the job the question tests. Manage the list under Questions, Categories.">Categories</span> },
              { key: "company", label: "Company" },
              { key: "job", label: "Job" },
              { key: "round", label: <span title="The interview on the job page this question was asked in (from the transcript attached to it)">Round</span> },
              { key: "region", label: "Region" },
              { key: "askedBy", label: "Asked by" },
              { key: "answers", label: <span title="Your own answers, your best answer and the AI answer. Open Answers under a question to read them.">Answers</span> },
              { key: "score", label: "Best score" },
              { key: "prep", label: <span title="Set by you, with Tag selected">Prep</span> },
              { key: "actions", label: null, srLabel: "Actions", sortable: false, tdClassName: "align-middle" },
            ]}
            rows={pageRows.map(({ row: q, group, first }, i) => {
              const qa = answersOf(answers, q.id);
              const groups = together.get(q.id);
              const shared = sharedAnswerCount(q.id, groups);
              const suggestion = suggestions.get(q.id);
              const answered = hasAnyAnswer(q.id, qa, groups) || Boolean(groups?.length);
              const isOpen = openRow?.id === q.id;
              const groupTotal = group ? (sizes.get(group.key) ?? 0) : 0;
              const practicedPct = group && groupTotal ? Math.round(((practicedIn.get(group.key) ?? 0) / groupTotal) * 100) : 0;
              const showHeader = group && (first || i === 0);
              return {
                key: q.id,
                className: isOpen ? "outline-2 -outline-offset-2 outline-accent" : undefined,
                before: showHeader ? (
                  <div className="flex flex-wrap items-center gap-3 border-t-2 border-line bg-surface-2 px-4 py-2.5 text-sm">
                    <span className="font-bold text-ink">
                      {group.key === NO_GROUP ? <span className="text-muted">{group.label}</span> : group.label}
                      {first ? null : <span className="font-normal text-muted"> (continued)</span>}
                    </span>
                    <span className="text-muted">
                      {groupTotal} {groupTotal === 1 ? "question" : "questions"}
                    </span>
                    <span className="ml-auto flex items-center gap-2 text-xs text-muted">
                      {practicedPct}% practiced
                      <span aria-hidden className="h-1.5 w-24 overflow-hidden rounded-full bg-line">
                        <span className="block h-full bg-accent" style={{ width: `${practicedPct}%` }} />
                      </span>
                    </span>
                    {group.filter ? (
                      <Link
                        href={hrefWith({ [group.filter.param]: group.filter.value } as Partial<Params>)}
                        title={`Show only this group: ${group.label}`}
                        className="text-xs font-semibold text-accent-text hover:underline"
                      >
                        Only this group
                      </Link>
                    ) : null}
                  </div>
                ) : undefined,
                panels: [
                  {
                    key: "answers",
                    content: <AnswersPanel answers={qa} facts={factMap} back={here} together={groups?.length ? <TogetherAnswers questionId={q.id} groups={groups} back={here} /> : null} />,
                    defaultOpen: showAnswers && answered,
                  },
                ],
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
                    <div className="min-w-[24rem]">
                      <Link
                        href={isOpen ? closeHref : openHref(q.id)}
                        scroll={false}
                        title={isOpen ? "Close this question's panel" : "Open this question: answers, other wordings, tags and where it was asked"}
                        aria-current={isOpen ? "true" : undefined}
                        className="font-semibold text-ink hover:text-accent-text hover:underline"
                      >
                        {q.text}
                      </Link>
                      {suggestion ? <TogetherHint suggestion={suggestion} back={here} /> : null}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        <RowPanelToggle rowKey={q.id} panelKey="answers" title="Show your answers, your best answer and the AI answer for this question">
                          {answersLabel(qa, shared)}
                        </RowPanelToggle>
                        {q.wordings.length ? (
                          <span title={q.wordings.map((w) => w.text).join("\n")}>
                            · {q.wordings.length} other {q.wordings.length === 1 ? "wording" : "wordings"}
                          </span>
                        ) : null}
                        {groups?.length ? <span>· asked together</span> : null}
                        {q.timesAsked > 1 ? <span>· asked {q.timesAsked} times</span> : null}
                        {q.theme ? <span>· {q.theme}</span> : null}
                        {q.needsDetail ? <span className="font-semibold text-danger">· needs my detail</span> : null}
                        {q.tailor ? <span className="font-semibold text-product">· tailor per company</span> : null}
                        {q.hasUpgrade ? <span className="font-semibold text-people">· answer upgrade</span> : null}
                      </div>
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
                    <ul className="min-w-24 space-y-1">
                      {q.rounds.map((r) => (
                        <li key={r.roundId}>
                          <CellLink href={interviewHref(r.roleId, r.roundId)} title={`${r.name}, interview on ${r.date}`}>
                            Round {r.number}
                          </CellLink>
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
                          {a.id && a.companyId ? (
                            <CellLink href={personHref(a.companyId, a.id)} title={a.detail ?? undefined}>
                              {a.name}
                            </CellLink>
                          ) : (
                            <span title={a.detail ?? undefined}>{a.name}</span>
                          )}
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
                  status: <QuestionLadder ladder={ladderOf(q.id, q.progress)} due={q.progress.status === "due"} />,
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
                  <>
                    No questions match.{" "}
                    <Link href={clearFilters} className="font-bold text-accent-text underline">
                      Clear the filters
                    </Link>
                    .
                  </>
                ) : (
                  <>
                    Your bank is empty.{" "}
                    <Link href="/import" className="font-bold text-accent-text underline">
                      Import a transcript
                    </Link>{" "}
                    to fill it.
                  </>
                )}
              </div>
            }
          />
          <div className="mt-3">
            <BankPager page={paged.page} pages={paged.pages} total={paged.total} from={paged.from} to={paged.to} size={size} hrefFor={pageHref} sizeHref={sizeHref} />
          </div>
        </div>

        {openRow ? (
          <aside
            aria-label="Question details"
            className="xl:col-span-2 2xl:sticky 2xl:top-[calc(var(--pinned-top,0px)+1rem)] 2xl:col-span-1 2xl:max-h-[calc(100vh-var(--pinned-top,0px)-2rem)] 2xl:overflow-y-auto"
          >
            <QuestionDetail
              q={openRow}
              statusLabel={STATUSES[openRow.progress.status].label}
              answers={answersOf(answers, openRow.id)}
              together={together.get(openRow.id)}
              facts={factMap}
              back={here}
              closeHref={closeHref}
              prevHref={prevRow ? openHref(prevRow.row.id) : null}
              nextHref={nextRow ? openHref(nextRow.row.id) : null}
              position={openIndex >= 0 ? `Question ${paged.from + openIndex} of ${paged.total}` : null}
              categoryOptions={categoryOptions}
              roundChoices={opts.roundChoices}
              regionChoices={opts.regionChoices}
            />
          </aside>
        ) : null}
      </div>
    </>
  );
}
