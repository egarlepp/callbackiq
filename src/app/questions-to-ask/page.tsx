import {
  CircleDashed,
  ClipboardList,
  Download,
  FileText,
  Globe,
  Inbox,
  MessageSquarePlus,
  MessageSquareReply,
  PenLine,
  Plus,
  Save,
  Sparkles,
  Star,
  Tag,
  CalendarDays,
  X,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  buttonClass,
  ButtonLink,
  Card,
  PageHeader,
} from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { localIsoDate } from "@/lib/jobs/calendar";
import {
  ANY_STAGE,
  ASK_VIEW_COOKIE,
  buildStageMap,
  DEFAULT_ASK_VIEW,
  onList,
  orderStages,
  parseAskView,
  type AskView,
} from "@/lib/questions/ask-views";
import { stageKindOf, stageKindPins } from "@/lib/services/ask-stages";
import {
  DEFAULT_PAGE_SIZE,
  paginate,
  parsePage,
  parsePageSize,
} from "@/lib/questions/bank-view";
import {
  allInterviews,
  askTagChoices,
  getAskQuestion,
  interviewContext,
  listAskQuestions,
  parseAskedFilter,
  sheetAskCandidates,
  STARTER_ASK_QUESTIONS,
  upcomingInterviews,
  type AskQuestionView,
} from "@/lib/services/ask-library";
import { askListFor } from "@/lib/services/interview-page";
import { normalizeText, rankSimilar } from "@/lib/services/similar";
import {
  compareSortValues,
  parseTableSort,
  type SortValue,
} from "@/lib/table/sort";
import { BankPager } from "../questions/bank-pager";
import {
  addAskQuestionAction,
  addStarterAction,
  importSheetAsksAction,
  updateAskQuestionAction,
} from "./actions";
import { AskBulkBar } from "./bulk-bar";
import { AskFilters } from "./filters";
import {
  AskDetail,
  AskRail,
  CompactAskTable,
  type AskRailLink,
} from "./lists-view";
import { QuestionFields } from "./question-fields";
import { StageView, type StageInterview } from "./stage-view";
import { TickAll } from "./tick-all";
import { AskTable, OtherDirection, ThemeCards } from "./table-view";
import { AskViewSwitch } from "./view-switch";

export const dynamic = "force-dynamic";

type Params = {
  view?: string;
  q?: string;
  company?: string;
  stage?: string;
  audience?: string;
  role?: string;
  theme?: string;
  asked?: string;
  /** Lists: where questions came from. */
  origin?: string;
  /** Lists: only questions on an upcoming interview's list. */
  next?: string;
  /** By stage: the interview whose list is being built. */
  round?: string;
  /** By stage: the rename box is open. */
  renaming?: string;
  renamed?: string;
  /** Lists: the question open in the side panel. */
  open?: string;
  page?: string;
  size?: string;
  add?: string;
  import?: string;
  edit?: string;
  error?: string;
  added?: string;
  saved?: string;
  deleted?: string;
  tagged?: string;
  starter?: string;
  imported?: string;
  toRound?: string;
  listChanged?: string;
  useful?: string;
  askSort?: string;
  askDir?: string;
};

/** Parameters that describe what is shown, kept across links and after a save. */
const KEEP = [
  "view",
  "q",
  "company",
  "stage",
  "audience",
  "role",
  "theme",
  "asked",
  "origin",
  "next",
  "round",
  "open",
  "page",
  "size",
  "askSort",
  "askDir",
] as const;
type KeepKey = (typeof KEEP)[number];
const ORIGINS = ["starter", "mine", "cheat_sheet", "interview"] as const;
const COMPANY_DOTS = [
  "#2F7F94",
  "#C2410C",
  "#7C3AED",
  "#15803D",
  "#B45309",
  "#BE185D",
  "#1D4ED8",
];

const LIST_SORT_KEYS = ["question", "theme", "when", "asked"] as const;
const listSortValue = (q: AskQuestionView, key: string): SortValue =>
  key === "question"
    ? q.text
    : key === "theme"
      ? q.theme
      : key === "when"
        ? (q.stages[0] ?? null)
        : key === "asked"
          ? q.asked.length
          : key === "who"
            ? (q.audiences[0] ?? null)
            : key === "company"
              ? (q.company ?? null)
              : key === "job"
                ? (q.roleTags[0] ?? null)
                : key === "last"
                  ? (q.asked[0]?.date ?? null)
                  : null;
const TABLE_SORT_KEYS = ["question", "theme", "when", "who", "company", "job", "asked", "last"] as const;

/** Sorts on the server so every page follows the sort, not just the one in view. */
function sortAsks(rows: readonly AskQuestionView[], sp: { askSort?: string; askDir?: string }, keys: readonly string[]): readonly AskQuestionView[] {
  const params = new URLSearchParams(Object.entries({ askSort: sp.askSort ?? "", askDir: sp.askDir ?? "" }).filter(([, v]) => v));
  const sort = parseTableSort(params, "ask", keys);
  if (!sort) return rows;
  return [...rows].sort((a, b) => compareSortValues(listSortValue(a, sort.key), listSortValue(b, sort.key)) * (sort.dir === "asc" ? 1 : -1));
}

export default async function QuestionsToAskPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const jar = await cookies();
  const view: AskView =
    parseAskView(sp.view) ??
    parseAskView(jar.get(ASK_VIEW_COOKIE)?.value) ??
    DEFAULT_ASK_VIEW;

  const state: Partial<Record<KeepKey, string>> = { view };
  for (const k of KEEP) if (k !== "view" && sp[k]) state[k] = sp[k];
  const build = (
    s: Partial<Record<KeepKey, string>>,
    extra: Record<string, string> = {},
  ) => {
    const p = new URLSearchParams();
    for (const k of KEEP) if (s[k]) p.set(k, s[k] as string);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return `/questions-to-ask?${p.toString()}`;
  };
  /** This page with some parameters changed (undefined drops one). */
  const hrefWith = (
    changes: Partial<Record<KeepKey, string | undefined>>,
    extra?: Record<string, string>,
  ) => build({ ...state, ...changes }, extra);
  const here = hrefWith({});

  const today = localIsoDate(new Date());
  const all = listAskQuestions(db);
  const asked = parseAskedFilter(sp.asked);
  const origin = (ORIGINS as readonly string[]).includes(sp.origin ?? "")
    ? (sp.origin as (typeof ORIGINS)[number])
    : undefined;
  const filtered = listAskQuestions(db, {
    q: sp.q || undefined,
    companyId: sp.company && sp.company !== "any" ? sp.company : undefined,
    company: sp.company === "any" ? "any" : undefined,
    stage: view === "stages" ? undefined : sp.stage || undefined,
    audience: sp.audience || undefined,
    role: sp.role || undefined,
    theme: sp.theme || undefined,
    asked,
    origin: view === "lists" ? origin : undefined,
  });
  const choices = askTagChoices(db);
  const candidates = sheetAskCandidates(db);
  const sheetGroups: { label: string; items: typeof candidates }[] = [];
  for (const c of candidates) {
    const g = sheetGroups.find((x) => x.label === c.sheetLabel);
    if (g) g.items.push(c);
    else sheetGroups.push({ label: c.sheetLabel, items: [c] });
  }
  const have = new Set(all.map((q) => normalizeText(q.text)));
  const startersLeft = STARTER_ASK_QUESTIONS.filter(
    (s) => !have.has(normalizeText(s.text)),
  ).length;
  const editing =
    sp.edit && view !== "table" ? getAskQuestion(db, sp.edit) : null;

  // Upcoming interviews and what is on their lists (the interview's own list, else its cheat sheet's).
  const upcoming = upcomingInterviews(db, today).map((i) => ({
    ...i,
    list: askListFor(db, i.roleId, i.roundId),
  }));
  const interviewOptions = upcoming.map((i) => ({
    id: i.roundId,
    label: `${i.company ?? i.jobTitle} · ${i.name} · ${i.date}`,
  }));
  const planned = (q: AskQuestionView) =>
    upcoming.filter((i) => onList(q.text, i.list));

  const pins = stageKindPins(db);
  const kindOf = (stage: string) => stageKindOf(pins, stage);
  const usedStages = orderStages(
    all.flatMap((q) => q.stages),
    kindOf,
  );
  const usedAudiences = [...new Set(all.flatMap((q) => q.audiences))].sort(
    (a, b) => a.localeCompare(b),
  );
  const usedRoles = [...new Set(all.flatMap((q) => q.roleTags))].sort((a, b) =>
    a.localeCompare(b),
  );
  const usedThemes = [
    ...new Set(all.flatMap((q) => (q.theme ? [q.theme] : []))),
  ].sort((a, b) => a.localeCompare(b));
  const filterChoices = {
    stages: usedStages,
    audiences: usedAudiences,
    companies: choices.companies,
    roles: usedRoles,
    themes: usedThemes,
  };
  const askedCount = all.filter((q) => q.asked.length).length;
  const usefulCount = all.filter((q) => q.asked.some((a) => a.useful)).length;
  const filtersOn = Boolean(
    sp.q ||
    sp.company ||
    sp.audience ||
    sp.role ||
    sp.theme ||
    sp.asked ||
    (view !== "stages" && sp.stage) ||
    (view === "lists" && (sp.origin || sp.next)),
  );
  const clearHref = build({
    view,
    askSort: sp.askSort,
    askDir: sp.askDir,
    round: sp.round,
  });

  const emptyTable = all.length ? (
    <p className="p-5 text-sm text-muted">No questions match these filters.</p>
  ) : (
    <p className="p-5 text-sm text-muted">
      No questions yet. Start with the starter set, import the ones on your
      cheat sheets, or add your own.
    </p>
  );

  // ── By stage ──
  let stageBody: React.ReactNode = null;
  if (view === "stages") {
    const interviewsAll = allInterviews(db);
    const map = buildStageMap(
      all.flatMap((q) => q.stages),
      interviewsAll,
      today,
      kindOf,
    );
    const stageOfRound = (roundId: string) => map.roundStage.get(roundId) ?? "";
    const has = (s: string | undefined) =>
      s
        ? map.stages.find((x) => x.toLowerCase() === s.toLowerCase())
        : undefined;
    const roundGiven = sp.round
      ? interviewsAll.find((i) => i.roundId === sp.round)
      : undefined;
    const nextUp = interviewsAll.find((i) => i.date >= today);
    const stage =
      sp.stage === ANY_STAGE
        ? ANY_STAGE
        : (has(sp.stage) ??
          has(roundGiven && stageOfRound(roundGiven.roundId)) ??
          has(nextUp && stageOfRound(nextUp.roundId)) ??
          map.stages[0] ??
          ANY_STAGE);
    const inStage = interviewsAll.filter((i) =>
      stage === ANY_STAGE
        ? i.date >= today
        : stageOfRound(i.roundId).toLowerCase() === stage.toLowerCase(),
    );
    const ordered = [
      ...inStage.filter((i) => i.date >= today),
      ...inStage.filter((i) => i.date < today).reverse(),
    ].map((i) => ({ ...i, list: askListFor(db, i.roleId, i.roundId) }));
    const picked = sp.round
      ? ordered.find((i) => i.roundId === sp.round)
      : undefined;
    const interview: StageInterview | null = picked
      ? {
          ...picked,
          context: interviewContext(db, picked.roleId, picked.roundId),
        }
      : null;
    const interviewCounts = new Map<string, number>();
    for (const i of interviewsAll) {
      const key = stageOfRound(i.roundId).toLowerCase();
      interviewCounts.set(key, (interviewCounts.get(key) ?? 0) + 1);
    }
    stageBody = (
      <StageView
        questions={filtered}
        library={all}
        stages={map.stages}
        stage={stage}
        stageOfTag={map.stageOfTag}
        stageKind={(s) => kindOf(s) ?? null}
        interviews={ordered}
        interviewCounts={interviewCounts}
        interview={interview}
        today={today}
        back={hrefWith({ stage, round: interview?.roundId })}
        stageHref={(s) => hrefWith({ stage: s, round: undefined })}
        roundHref={(roundId) => hrefWith({ stage, round: roundId })}
        renaming={sp.renaming === "1"}
        renameHref={
          sp.renaming === "1"
            ? hrefWith({ stage, round: interview?.roundId })
            : hrefWith({ stage, round: interview?.roundId }, { renaming: "1" })
        }
      />
    );
  }

  // ── Lists ──
  let listsBody: React.ReactNode = null;
  if (view === "lists") {
    const nextOnly = sp.next === "1";
    const shown = nextOnly
      ? filtered.filter((q) => planned(q).length > 0)
      : filtered;
    const sort = parseTableSort(
      new URLSearchParams(
        Object.entries({
          askSort: sp.askSort ?? "",
          askDir: sp.askDir ?? "",
        }).filter(([, v]) => v),
      ),
      "ask",
      LIST_SORT_KEYS,
    );
    const sorted = sort
      ? [...shown].sort(
          (a, b) =>
            compareSortValues(
              listSortValue(a, sort.key),
              listSortValue(b, sort.key),
            ) * (sort.dir === "asc" ? 1 : -1),
        )
      : shown;
    const size = parsePageSize(sp.size);
    const paged = paginate(sorted, parsePage(sp.page), size);
    const open = sp.open ? all.find((q) => q.id === sp.open) : undefined;
    const idx = open ? sorted.findIndex((q) => q.id === open.id) : -1;
    const near = (d: number) => {
      const t = idx >= 0 ? sorted[idx + d] : undefined;
      return t
        ? hrefWith({
            open: t.id,
            page: String(Math.floor((idx + d) / size) + 1),
          })
        : null;
    };
    const rail = (
      key: string,
      label: string,
      icon: React.ReactNode,
      count: number,
      changes: Partial<Record<KeepKey, string | undefined>>,
      active: boolean,
      title: string,
    ): AskRailLink => ({
      key,
      label,
      icon,
      count,
      href: hrefWith({ ...changes, page: undefined, open: undefined }),
      active,
      title,
    });
    const noList = { asked: undefined, next: undefined };
    const companyIds = [
      ...new Set(all.flatMap((q) => (q.companyId ? [q.companyId] : []))),
    ];
    const sections = [
      {
        title: "Lists",
        links: [
          rail(
            "all",
            "All questions",
            <Inbox />,
            all.length,
            noList,
            !sp.asked && !nextOnly,
            "Every question in your library",
          ),
          rail(
            "never",
            "Never asked",
            <CircleDashed />,
            all.length - askedCount,
            { asked: "never", next: undefined },
            asked === "never" && !nextOnly,
            "Questions you have not asked in an interview yet",
          ),
          rail(
            "asked",
            "Asked",
            <MessageSquareReply />,
            askedCount,
            { asked: "asked", next: undefined },
            asked === "asked" && !nextOnly,
            "Questions you have asked at least once",
          ),
          rail(
            "useful",
            "Useful answers",
            <Star />,
            usefulCount,
            { asked: "useful", next: undefined },
            asked === "useful" && !nextOnly,
            "Questions with an answer you starred as useful",
          ),
          rail(
            "next",
            "On upcoming interviews",
            <CalendarDays />,
            all.filter((q) => planned(q).length).length,
            { asked: undefined, next: "1" },
            nextOnly,
            "Questions on the list of an interview coming up",
          ),
        ],
      },
      {
        title: "Themes",
        links: usedThemes.map((t) =>
          rail(
            `t-${t}`,
            t,
            <Tag />,
            all.filter((q) => q.theme?.toLowerCase() === t.toLowerCase())
              .length,
            {
              theme:
                sp.theme?.toLowerCase() === t.toLowerCase() ? undefined : t,
            },
            sp.theme?.toLowerCase() === t.toLowerCase(),
            `Only ${t} questions (click again to show every theme)`,
          ),
        ),
      },
      {
        title: "Companies",
        links: [
          rail(
            "c-any",
            "Any company",
            <Globe />,
            all.filter((q) => !q.companyId).length,
            { company: sp.company === "any" ? undefined : "any" },
            sp.company === "any",
            "Questions worth asking at any company",
          ),
          ...companyIds.map((id, i) => {
            const name =
              choices.companies.find((c) => c.id === id)?.name ?? "Company";
            return {
              ...rail(
                `c-${id}`,
                name,
                null,
                all.filter((q) => q.companyId === id).length,
                { company: sp.company === id ? undefined : id },
                sp.company === id,
                `Only questions for ${name}`,
              ),
              dot: COMPANY_DOTS[i % COMPANY_DOTS.length],
            };
          }),
        ],
      },
      {
        title: "Source",
        links: ORIGINS.map((o) => {
          const label =
            o === "starter"
              ? "Starter"
              : o === "mine"
                ? "Yours"
                : o === "cheat_sheet"
                  ? "From cheat sheets"
                  : "From interviews";
          const icon =
            o === "starter" ? (
              <Sparkles />
            ) : o === "mine" ? (
              <PenLine />
            ) : o === "cheat_sheet" ? (
              <FileText />
            ) : (
              <MessageSquareReply />
            );
          return rail(
            `o-${o}`,
            label,
            icon,
            all.filter((q) => q.origin === o).length,
            { origin: origin === o ? undefined : o },
            origin === o,
            `Only questions ${label.toLowerCase()}`,
          );
        }).filter((l) => l.count > 0),
      },
    ];
    const lookalikes = open
      ? rankSimilar(
          open.text,
          all.filter((q) => q.id !== open.id),
          (q) => q.text,
          { limit: 3 },
        ).map((r) => ({ id: r.item.id, text: r.item.text }))
      : [];
    listsBody = (
      <div
        className={`grid items-start gap-5 ${open ? "lg:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)] xl:grid-cols-[14rem_minmax(0,1fr)_minmax(22rem,28rem)]" : "xl:grid-cols-[15rem_minmax(0,1fr)]"}`}
      >
        <div className={open ? "hidden xl:block" : ""}>
          <AskRail sections={sections} />
        </div>
        <div className="min-w-0 space-y-3">
          <BankPager
            compact
            page={paged.page}
            pages={paged.pages}
            total={paged.total}
            from={paged.from}
            to={paged.to}
            size={size}
            hrefFor={(n) => hrefWith({ page: String(n) })}
            sizeHref={(s) =>
              hrefWith({
                size: s === DEFAULT_PAGE_SIZE ? undefined : String(s),
                page: undefined,
              })
            }
          />
          <CompactAskTable
            rows={paged.items}
            openId={open?.id}
            openHref={(id) => hrefWith({ open: id })}
            empty={emptyTable}
          />
          <BankPager
            page={paged.page}
            pages={paged.pages}
            total={paged.total}
            from={paged.from}
            to={paged.to}
            size={size}
            hrefFor={(n) => hrefWith({ page: String(n) })}
            sizeHref={(s) =>
              hrefWith({
                size: s === DEFAULT_PAGE_SIZE ? undefined : String(s),
                page: undefined,
              })
            }
          />
        </div>
        {open ? (
          <div>
            <AskDetail
              q={open}
              back={here}
              closeHref={hrefWith({ open: undefined })}
              prevHref={near(-1)}
              nextHref={near(1)}
              editHref={hrefWith({}, { edit: open.id })}
              openHref={(id) => hrefWith({ open: id })}
              plannedIn={planned(open)}
              lookalikes={lookalikes}
              interviews={upcoming}
            />
          </div>
        ) : null}
      </div>
    );
  }

  const panelOpen = sp.add ? "add" : sp.import ? "import" : null;

  const tableSize = parsePageSize(sp.size);
  const tablePaged = view === "table" ? paginate(sortAsks(filtered, sp, TABLE_SORT_KEYS), parsePage(sp.page), tableSize) : null;
  const tablePager = {
    page: tablePaged?.page ?? 1,
    pages: tablePaged?.pages ?? 1,
    total: tablePaged?.total ?? 0,
    from: tablePaged?.from ?? 0,
    to: tablePaged?.to ?? 0,
    size: tableSize,
    hrefFor: (n: number) => hrefWith({ page: String(n) }),
    sizeHref: (sz: number) => hrefWith({ size: sz === DEFAULT_PAGE_SIZE ? undefined : String(sz), page: undefined }),
  };

  return (
    <>
      <PageHeader
        title="Questions to ask"
        eyebrow="Interviews"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AskViewSwitch
              current={view}
              hrefs={{
                table: hrefWith({
                  view: "table",
                  open: undefined,
                  page: undefined,
                }),
                stages: hrefWith({
                  view: "stages",
                  open: undefined,
                  page: undefined,
                }),
                lists: hrefWith({ view: "lists" }),
              }}
            />
            {startersLeft ? (
              <form action={addStarterAction}>
                <SubmitButton
                  title="Add the starter questions you do not have yet"
                  icon={<Sparkles />}
                  variant="secondary"
                  pending="Adding…"
                >
                  {all.length
                    ? `Add ${startersLeft} starters`
                    : "Start with 18 starter questions"}
                </SubmitButton>
              </form>
            ) : null}
            {candidates.length ? (
              <ButtonLink
                title="Questions on your cheat sheets that are not in the library yet"
                href={
                  panelOpen === "import" ? here : hrefWith({}, { import: "1" })
                }
                variant="secondary"
                icon={<Download />}
              >
                Import from cheat sheets ({candidates.length})
              </ButtonLink>
            ) : null}
            <ButtonLink
              title="Write a question to ask, with when and whom to ask it"
              href={panelOpen === "add" ? here : hrefWith({}, { add: "1" })}
              icon={<MessageSquarePlus />}
            >
              Add a question
            </ButtonLink>
          </div>
        }
      >
        {all.length} questions you ask the interviewer back
        {askedCount ? `. ${askedCount} asked in an interview` : ""}
        {usefulCount ? `, ${usefulCount} with a useful answer` : ""}. Each
        interview page suggests the ones that fit and keeps what they said.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.added ? <Banner tone="ok">Question added.</Banner> : null}
      {sp.saved ? <Banner tone="ok">Question saved.</Banner> : null}
      {sp.deleted ? (
        <Banner tone="ok">
          {sp.deleted === "1"
            ? "Question deleted."
            : `${sp.deleted} questions deleted.`}
        </Banner>
      ) : null}
      {sp.tagged ? (
        <Banner tone="ok">
          Tagged {sp.tagged} {sp.tagged === "1" ? "question" : "questions"}.
        </Banner>
      ) : null}
      {sp.starter ? (
        <Banner tone="ok">
          Added {sp.starter} starter questions. They suit any job: edit, retag
          or delete them freely.
        </Banner>
      ) : null}
      {sp.renamed ? (
        <Banner tone="ok">
          {sp.renamed === "merged"
            ? `Stage renamed: it joined the ${sp.stage ?? ""} stage that was already there.`
            : `Stage renamed to ${sp.stage ?? ""}.`}
        </Banner>
      ) : null}
      {sp.imported ? (
        <Banner tone="ok">
          Imported {sp.imported}{" "}
          {sp.imported === "1" ? "question" : "questions"} from your cheat
          sheets.
        </Banner>
      ) : null}
      {sp.toRound ? (
        <Banner tone="ok">
          {sp.toRound === "0"
            ? "Those questions were already on that interview's list."
            : `Added ${sp.toRound} ${sp.toRound === "1" ? "question" : "questions"} to the interview's list.`}
        </Banner>
      ) : null}
      {sp.listChanged === "remove" ? (
        <Banner tone="ok">
          Taken off the interview&apos;s list. It stays in your library.
        </Banner>
      ) : null}

      {panelOpen === "add" ? (
        <Card
          id="add"
          title="Add a question"
          icon={<Plus />}
          className="mb-6 scroll-mt-4"
          actions={<CloseLink href={here} />}
        >
          <form action={addAskQuestionAction} className="max-w-4xl space-y-4">
            <input type="hidden" name="back" value={here} />
            <QuestionFields q={null} choices={choices} idPrefix="add" />
            <SubmitButton
              title="Add this question to your library"
              icon={<Plus />}
              pending="Adding…"
            >
              Add question
            </SubmitButton>
          </form>
        </Card>
      ) : null}

      {panelOpen === "import" ? (
        <Card
          id="import"
          title="Import from cheat sheets"
          icon={<ClipboardList />}
          className="mb-6 scroll-mt-4"
          actions={<CloseLink href={here} />}
        >
          {candidates.length ? (
            <form action={importSheetAsksAction} className="space-y-3">
              <p className="text-sm text-muted">
                Questions to ask on your saved cheat sheets that are not in the
                library yet. Each keeps the sheet&apos;s company, its interview
                as the time to ask, and the interviewers&apos; roles. Tick
                &ldquo;Any company&rdquo; for ones worth asking everywhere.
              </p>
              <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2 text-sm">
                <span className="font-semibold text-ink">
                  {candidates.length}{" "}
                  {candidates.length === 1 ? "question" : "questions"} from{" "}
                  {sheetGroups.length}{" "}
                  {sheetGroups.length === 1 ? "cheat sheet" : "cheat sheets"}
                </span>
                <TickAll />
              </div>
              {sheetGroups.map((g) => (
                <section key={g.label} aria-label={`From ${g.label}`}>
                  <h3 className="flex flex-wrap items-center gap-2 pt-1 text-sm font-bold text-ink">
                    <FileText aria-hidden className="size-4 text-accent-text" />
                    {g.label}
                    <span className="font-normal text-muted">
                      {g.items.length}
                    </span>
                    <TickAll group={g.label} label={g.label} />
                  </h3>
                  <ul className="divide-y divide-line">
                    {g.items.map((c) => (
                      <li key={c.key} className="flex gap-3 py-2.5 text-sm">
                        <input
                          type="checkbox"
                          name="pick"
                          value={c.key}
                          data-group={g.label}
                          defaultChecked={!c.like}
                          aria-label={`Import: ${c.text.slice(0, 80)}`}
                          className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-ink">{c.text}</div>
                          <div className="text-xs text-muted">
                            {c.sheetLabel}
                          </div>
                          {c.like ? (
                            <div className="mt-1 text-xs text-product">
                              Looks like one you have, so it starts unticked:
                              &ldquo;{c.like.text}&rdquo;
                            </div>
                          ) : null}
                        </div>
                        {c.companyId ? (
                          <label className="flex shrink-0 items-start gap-1.5 text-xs text-muted">
                            <input
                              type="checkbox"
                              name="general"
                              value={c.key}
                              className="mt-0.5 size-4 accent-[var(--accent)]"
                            />
                            Any company
                          </label>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              <SubmitButton
                title="Add the ticked questions to your library"
                icon={<Download />}
                pending="Importing…"
              >
                Import ticked questions
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">
              Nothing to import: every question to ask on your{" "}
              <Link
                href="/cheat-sheets"
                className="font-semibold text-accent-text underline"
              >
                cheat sheets
              </Link>{" "}
              is in the library already.
            </p>
          )}
        </Card>
      ) : null}

      {editing ? (
        <Card
          id="edit"
          title="Edit question"
          icon={<PenLine />}
          className="mb-6 scroll-mt-4"
          actions={<CloseLink href={here} />}
        >
          <form
            action={updateAskQuestionAction.bind(null, editing.id)}
            className="max-w-4xl space-y-4"
          >
            <input type="hidden" name="back" value={here} />
            <QuestionFields q={editing} choices={choices} idPrefix="edit" />
            <SubmitButton
              title="Save your edits to this question"
              icon={<Save />}
              pending="Saving…"
            >
              Save
            </SubmitButton>
          </form>
        </Card>
      ) : null}

      {view === "table" ? (
        <ThemeCards
          all={all}
          theme={sp.theme}
          hrefFor={(t) => hrefWith({ theme: t, page: undefined })}
        />
      ) : null}

      <AskFilters
        view={view}
        values={{
          q: sp.q,
          stage: view === "stages" ? undefined : sp.stage,
          audience: sp.audience,
          company: sp.company,
          role: sp.role,
          theme: sp.theme,
          asked: sp.asked,
        }}
        choices={filterChoices}
        show={
          view === "table"
            ? ["stage", "audience", "company", "role", "asked"]
            : view === "stages"
              ? ["audience", "company", "theme", "asked"]
              : ["stage", "audience"]
        }
        keep={
          view === "stages"
            ? { stage: sp.stage, round: sp.round }
            : view === "lists"
              ? {
                  origin: sp.origin,
                  next: sp.next,
                  size: sp.size,
                  open: sp.open,
                  theme: sp.theme,
                  company: sp.company,
                  asked: sp.asked,
                }
              : { theme: sp.theme, size: sp.size, askSort: sp.askSort, askDir: sp.askDir }
        }
        clearHref={clearHref}
        on={filtersOn}
      />

      {view !== "stages" ? (
        <AskBulkBar
          back={here}
          interviews={interviewOptions}
          themes={choices.themes}
          stages={choices.stages}
          audiences={choices.audiences}
          roles={choices.roles}
          companies={choices.companies}
        />
      ) : null}

      {tablePaged ? (
        <div className="mb-3">
          <BankPager compact {...tablePager} />
        </div>
      ) : null}
      {view === "table" ? (
        <AskTable
          rows={tablePaged ? tablePaged.items : filtered}
          empty={emptyTable}
          choices={choices}
          back={here}
          editId={sp.edit}
          editHref={(id) => `${hrefWith({}, { edit: id })}#edit`}
          closeEditHref={here}
        />
      ) : null}
      {tablePaged ? (
        <div className="mt-3">
          <BankPager {...tablePager} />
        </div>
      ) : null}
      {stageBody}
      {listsBody}

      <OtherDirection />
    </>
  );
}

function CloseLink({ href }: { href: string }) {
  return (
    <Link
      href={href}
      title="Close this panel"
      className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}
    >
      <X aria-hidden />
      Close
    </Link>
  );
}
