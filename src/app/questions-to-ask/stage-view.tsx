import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  ExternalLink,
  Infinity as AnyIcon,
  Layers,
  ListChecks,
  PenLine,
  Plus,
  Save,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { RoundKindIcon } from "@/components/round-kind-icon";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Chip, inputClass } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { BADGE_INK } from "@/lib/jobs/company-look";
import { roundKind } from "@/lib/jobs/round-catalog";
import { interviewHref } from "@/lib/links";
import {
  ANY_STAGE,
  ANY_STAGE_COLOR,
  groupByAudience,
  onList,
  questionsForRound,
  questionsForStage,
  stageColor,
  themeGaps,
} from "@/lib/questions/ask-views";
import { MAX_STAGE_NAME } from "@/lib/services/ask-stages";
import {
  scoreAskQuestion,
  tagMatches,
  type AskQuestionView,
  type InterviewMatchContext,
  type UpcomingInterview,
} from "@/lib/services/ask-library";
import { MAX_ASK_PER_INTERVIEW } from "@/lib/services/ask-library";
import {
  addToRoundAction,
  editRoundListAction,
  renameStageAction,
} from "./actions";

export interface StageInterviewItem extends UpcomingInterview {
  list: string[];
}

export interface StageInterview extends StageInterviewItem {
  context: InterviewMatchContext;
}

const ICON_BTN =
  "inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30 [&_svg]:size-4";
/** A soft lift with a little overshoot, so a card bounces up on hover. */
const BOUNCE =
  "transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:-translate-y-1 hover:shadow-lg motion-reduce:transition-none motion-reduce:hover:translate-y-0";

export const interviewLabel = (i: UpcomingInterview) =>
  `${i.company ?? i.jobTitle} · ${i.name} · ${formatDate(i.date)}`;

const tint = (color: string, pct: number) =>
  `color-mix(in srgb, ${color} ${pct}%, var(--surface))`;

/**
 * The By stage look: colored stage cards across the top; below them the
 * interviews of every job that fall in the chosen stage on the left, all of
 * the stage's questions in the middle (or the ones that fit the interview
 * picked), and the picked interview's list on the right, built with Add
 * buttons.
 */
export function StageView({
  questions,
  library,
  stages,
  stage,
  stageOfTag,
  stageKind,
  interviews,
  interviewCounts,
  interview,
  today,
  back,
  stageHref,
  roundHref,
  renaming,
  renameHref,
}: {
  /** The questions after the search and filters. */
  questions: readonly AskQuestionView[];
  /** The whole library, to work out the themes the list leaves out. */
  library: readonly AskQuestionView[];
  /** The stages, in process order. */
  stages: readonly string[];
  stage: string;
  stageOfTag: (tag: string) => string;
  /** The kind of round each stage stands for, for its icon. */
  stageKind: (stage: string) => string | null;
  /** The interviews in this stage: coming up first, then past ones. */
  interviews: readonly StageInterviewItem[];
  /** How many interviews each stage has, by stage (lower case). */
  interviewCounts: ReadonlyMap<string, number>;
  /** The interview picked on the left; null shows the whole stage. */
  interview: StageInterview | null;
  today: string;
  back: string;
  stageHref: (stage: string) => string;
  roundHref: (roundId: string | undefined) => string;
  /** The rename box is open. */
  renaming: boolean;
  /** Opens the rename box, or closes it when it is open. */
  renameHref: string;
}) {
  const strip = [...stages, ANY_STAGE];
  const forStage = questionsForStage(questions, stage, stageOfTag);
  const own = interview ? questionsForRound(forStage, interview.name) : [];
  const ownIds = new Set(own.map((q) => q.id));
  const rest = forStage.filter((q) => !ownIds.has(q.id));
  // A question tied to another company has no place on this interview's list.
  const fits = interview
    ? rest.filter((q) => scoreAskQuestion(q, interview.context) !== null)
    : rest;
  const hidden = rest.length - fits.length;
  const anyStage =
    stage === ANY_STAGE
      ? []
      : questionsForStage(questions, ANY_STAGE).filter(
          (q) => !interview || scoreAskQuestion(q, interview.context) !== null,
        );
  const people = interview?.context.people ?? [];
  const groups = groupByAudience(fits, (a) =>
    people.some((p) =>
      [p.role, p.title, p.headline].some((v) => v && tagMatches(a, v)),
    ),
  );
  const full = interview
    ? interview.list.length >= MAX_ASK_PER_INTERVIEW
    : false;
  const stageName = stage === ANY_STAGE ? "Any stage" : stage;
  const stageIndex = strip.findIndex(
    (s) => s.toLowerCase() === stage.toLowerCase(),
  );
  const color =
    stage === ANY_STAGE ? ANY_STAGE_COLOR : stageColor(Math.max(stageIndex, 0));
  // A stage is the tag on its questions: one with no question tagged yet has nothing to rename.
  const renamable =
    stage !== ANY_STAGE &&
    library.some((q) =>
      q.stages.some((t) => t.toLowerCase() === stage.toLowerCase()),
    );
  const coming = interviews.filter((i) => i.date >= today);
  const past = interviews.filter((i) => i.date < today);

  const row = (q: AskQuestionView) => {
    const last = q.asked.find((a) => a.answer);
    const listed = interview ? onList(q.text, interview.list) : false;
    // Tags naming one interview, such as a cheat sheet import's, say which interview a question was written for.
    const forRounds = interview
      ? []
      : q.stages.filter(
          (t) =>
            t.toLowerCase() !== stage.toLowerCase() &&
            stageOfTag(t).toLowerCase() === stage.toLowerCase(),
        );
    return (
      <li
        key={q.id}
        className="flex items-start gap-3 border-t border-line px-4 py-3"
      >
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-ink">{q.text}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {q.theme ? <Chip>{q.theme}</Chip> : null}
            {forRounds.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-ink"
                style={{ background: tint(color, 35) }}
              >
                <CalendarClock aria-hidden className="size-3" />
                For {t}
              </span>
            ))}
            {q.company ? <span>Only {q.company}</span> : null}
            <span>
              {q.asked.length ? `Asked ${q.asked.length}×` : "Never asked"}
            </span>
          </div>
          {last ? (
            <p className="mt-1.5 border-l-2 border-line pl-2 text-xs text-muted italic">
              {last.company ?? last.jobTitle}, {formatDate(last.date)}: “
              {last.answer}”{last.useful ? " ★" : ""}
            </p>
          ) : null}
        </div>
        {interview ? (
          listed ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-people-soft px-2.5 py-1.5 text-xs font-bold text-people">
              <Check aria-hidden className="size-3.5" />
              On the list
            </span>
          ) : (
            <form action={addToRoundAction} className="shrink-0">
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="roundId" value={interview.roundId} />
              <input type="hidden" name="askId" value={q.id} />
              <SubmitButton
                title={
                  full
                    ? `This interview already has ${MAX_ASK_PER_INTERVIEW} questions: take one off first`
                    : `Add this question to the end of ${interview.name}'s list`
                }
                icon={<Plus />}
                variant="secondary"
                pending="Adding…"
                disabled={full}
              >
                Add to list
              </SubmitButton>
            </form>
          )
        ) : null}
      </li>
    );
  };

  const group = (
    key: string,
    icon: React.ReactNode,
    title: string,
    list: readonly AskQuestionView[],
  ) => (
    <div key={key}>
      <h2 className="flex items-center gap-2 border-t border-line px-4 pt-3.5 pb-2 text-sm font-bold text-ink first:border-t-0 [&_svg]:size-4 [&_svg]:text-accent-text">
        {icon}
        {title}
        <span className="font-normal text-muted">{list.length}</span>
      </h2>
      <ul>{list.map(row)}</ul>
    </div>
  );

  const gaps = interview ? themeGaps(library, interview.list) : [];

  const interviewLink = (i: StageInterviewItem) => {
    const on = interview?.roundId === i.roundId;
    return (
      <li key={i.roundId}>
        <Link
          href={roundHref(i.roundId)}
          title={`Show the ${stageName} questions that fit this interview, and build its list`}
          aria-current={on ? "true" : undefined}
          className={`block rounded-lg border px-3 py-2 text-sm ${BOUNCE} ${on ? "text-ink" : "border-transparent hover:border-line hover:bg-surface-2"}`}
          style={
            on ? { background: tint(color, 30), borderColor: color } : undefined
          }
        >
          <span className="block font-bold text-ink">
            {i.company ?? i.jobTitle}
          </span>
          <span className="block truncate text-[13px] text-text">{i.name}</span>
          <span className="block text-xs text-muted">
            {formatDate(i.date)} ·{" "}
            {i.list.length
              ? `${i.list.length} on its list`
              : "nothing on its list"}
          </span>
        </Link>
      </li>
    );
  };

  return (
    <>
      <nav
        aria-label="Stages of the process"
        className="mb-4 flex flex-wrap gap-2.5"
      >
        {strip.map((s, i) => {
          const list = questionsForStage(questions, s, stageOfTag);
          const asked = list.filter((q) => q.asked.length).length;
          const on = s.toLowerCase() === stage.toLowerCase();
          const c = s === ANY_STAGE ? ANY_STAGE_COLOR : stageColor(i);
          const kind = s === ANY_STAGE ? null : roundKind(stageKind(s));
          const count =
            s === ANY_STAGE ? 0 : (interviewCounts.get(s.toLowerCase()) ?? 0);
          const style: CSSProperties = on
            ? { background: tint(c, 30), borderColor: c, borderTopColor: c }
            : { borderTopColor: c };
          return (
            <Link
              key={s}
              href={stageHref(s)}
              title={
                s === ANY_STAGE
                  ? "Questions with no stage: they fit any interview"
                  : `Questions to ask in a ${s}, and the interviews of every job at this stage`
              }
              aria-current={on ? "true" : undefined}
              style={style}
              className={`flex min-w-40 flex-1 basis-40 items-start gap-2.5 rounded-xl border border-t-4 px-3 py-2.5 text-sm ${BOUNCE} ${on ? "shadow-md" : s === ANY_STAGE ? "border-dashed border-line bg-surface" : "border-line bg-surface"}`}
            >
              <span
                className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-4"
                style={{ background: c, color: BADGE_INK }}
              >
                {s === ANY_STAGE ? (
                  <AnyIcon aria-hidden />
                ) : (
                  <RoundKindIcon icon={kind?.icon} />
                )}
              </span>
              <span className="min-w-0">
                <span className="block leading-tight font-bold text-ink">
                  {s === ANY_STAGE ? "Any stage" : s}
                </span>
                <span className="block text-xs text-muted">
                  {list.length} {list.length === 1 ? "question" : "questions"}
                  {list.length
                    ? ` · ${asked ? `${asked} asked` : "never asked"}`
                    : ""}
                  {count
                    ? ` · ${count} ${count === 1 ? "interview" : "interviews"}`
                    : ""}
                </span>
              </span>
            </Link>
          );
        })}
      </nav>

      {renaming && renamable ? (
        <form
          action={renameStageAction}
          className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm"
        >
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="from" value={stage} />
          <label htmlFor="stage-name" className="font-bold text-ink">
            Rename “{stage}” to
          </label>
          <input
            id="stage-name"
            name="to"
            defaultValue={stage}
            required
            maxLength={MAX_STAGE_NAME}
            autoFocus
            className={`${inputClass} min-h-9 w-72 py-1`}
          />
          <SubmitButton
            title="Rename this stage on every question tagged with it"
            icon={<Save />}
            pending="Renaming…"
          >
            Rename
          </SubmitButton>
          <Link
            href={renameHref}
            title="Keep the name as it is"
            className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
          >
            <X aria-hidden />
            Cancel
          </Link>
          <p className="basis-full text-xs text-muted">
            Changes the tag on every question in this stage. Interviews of the
            same kind still land here, and a name that is already a stage joins
            the two.
          </p>
        </form>
      ) : null}

      <div className={`grid items-start gap-5 lg:grid-cols-[17rem_minmax(0,1fr)] ${interview ? "2xl:grid-cols-[17rem_minmax(0,1fr)_23rem]" : ""}`}>
        <aside
          aria-label={`Interviews at the ${stageName} stage`}
          className="rounded-xl border border-line bg-surface p-2 lg:sticky lg:top-[calc(var(--pinned-top,0px)+1rem)]"
        >
          <div className="flex items-center gap-2 px-2 pt-1 pb-2">
            <span
              className="h-4 w-1.5 rounded-full"
              style={{ background: color }}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">
              {stageName}
            </span>
            {renamable ? (
              <Link
                href={renameHref}
                title={`Rename the ${stageName} stage`}
                className={ICON_BTN}
              >
                <PenLine aria-hidden />
                <span className="sr-only">Rename stage</span>
              </Link>
            ) : null}
          </div>
          <Link
            href={roundHref(undefined)}
            title={`Every ${stageName} question, across all its interviews`}
            aria-current={interview ? undefined : "true"}
            className={`mb-1 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold ${BOUNCE} ${interview ? "border-transparent text-ink hover:border-line hover:bg-surface-2" : "text-ink"}`}
            style={
              interview
                ? undefined
                : { background: tint(color, 30), borderColor: color }
            }
          >
            <Layers aria-hidden className="size-4 text-accent-text" />
            <span className="flex-1">All of {stageName}</span>
            <span className="text-xs font-semibold text-muted">
              {forStage.length}
            </span>
          </Link>
          {coming.length ? (
            <>
              <div className="px-3 pt-2 pb-1 text-[11px] font-extrabold tracking-widest text-muted uppercase">
                Coming up
              </div>
              <ul className="space-y-0.5">{coming.map(interviewLink)}</ul>
            </>
          ) : null}
          {past.length ? (
            <>
              <div className="px-3 pt-2 pb-1 text-[11px] font-extrabold tracking-widest text-muted uppercase">
                Past
              </div>
              <ul className="space-y-0.5">{past.map(interviewLink)}</ul>
            </>
          ) : null}
          {interviews.length ? null : (
            <p className="px-3 py-2 text-xs text-muted">
              No interview of any job is at this stage yet. Add one on a
              job&apos;s page; it lands here when its round is this kind.
            </p>
          )}
        </aside>

        <div className="min-w-0 space-y-4">
          <div
            className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm"
            style={{ borderColor: color, background: tint(color, 14) }}
          >
            <CalendarClock
              aria-hidden
              className="size-5 shrink-0 text-accent-text"
            />
            {interview ? (
              <div className="min-w-0 flex-1">
                <div className="font-bold text-ink">
                  Building the list for{" "}
                  {interview.company ?? interview.jobTitle} · {interview.name}
                </div>
                <div className="text-xs text-muted">
                  {formatDate(interview.date)}
                  {interview.date < today ? " (past)" : ""} ·{" "}
                  {interview.jobTitle} · {interview.list.length} of{" "}
                  {MAX_ASK_PER_INTERVIEW} questions on its list
                </div>
              </div>
            ) : (
              <div className="min-w-0 flex-1 text-text">
                <span className="font-bold text-ink">
                  Every {stageName} question
                </span>
                {interviews.length
                  ? `, across ${interviews.length} ${interviews.length === 1 ? "interview" : "interviews"}. Pick one on the left to see the questions that fit it and build its list.`
                  : "."}
              </div>
            )}
          </div>

          <section
            aria-label={`Questions for ${stageName}`}
            className="overflow-hidden rounded-xl border border-line bg-surface"
          >
            {own.length || groups.length || anyStage.length ? null : (
              <p className="p-5 text-sm text-muted">
                No questions for {stageName}
                {questions.length !== library.length
                  ? " match the search and filters"
                  : ""}
                . Tag one with this stage in the Table look, or add a question.
              </p>
            )}
            {own.length
              ? group(
                  "own",
                  <CalendarClock aria-hidden />,
                  "Written for this interview",
                  own,
                )
              : null}
            {groups.map((g) =>
              group(
                g.audience,
                <UserRound aria-hidden />,
                g.audience === "Anyone"
                  ? "Ask anyone"
                  : `Ask the ${g.audience.toLowerCase()}`,
                g.questions,
              ),
            )}
            {anyStage.length
              ? group(
                  "any",
                  <AnyIcon aria-hidden />,
                  "Also fits: any stage",
                  anyStage,
                )
              : null}
            {hidden ? (
              <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
                {hidden} more for {stageName} are tied to another company, so
                they are left out for this interview.
              </p>
            ) : null}
          </section>
        </div>

        {interview ? (
          <aside
            aria-label="This interview's list"
            className="card overflow-hidden rounded-xl border border-line bg-surface lg:col-start-2 2xl:sticky 2xl:col-start-auto 2xl:top-[calc(var(--pinned-top,0px)+1rem)]"
          >
            <h2 className="card-bar flex items-center gap-2 border-b border-line px-4 py-3 font-bold text-ink">
              <ListChecks aria-hidden className="size-5 text-accent-text" />
              List for {interview.name}
              <span className="ml-auto text-xs font-semibold text-muted">
                {interview.list.length} of {MAX_ASK_PER_INTERVIEW}
              </span>
            </h2>
            {interview.list.length ? (
              <ol className="px-4">
                {interview.list.map((line, i) => (
                  <li
                    key={line}
                    className="flex items-start gap-2 border-t border-line py-2.5 text-sm first:border-t-0"
                  >
                    <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-extrabold text-on-accent">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 font-semibold text-ink">
                      {line}
                    </span>
                    <form
                      action={editRoundListAction}
                      className="flex shrink-0"
                    >
                      <input type="hidden" name="back" value={back} />
                      <input
                        type="hidden"
                        name="roundId"
                        value={interview.roundId}
                      />
                      <input type="hidden" name="index" value={i} />
                      <button
                        type="submit"
                        name="op"
                        value="up"
                        disabled={i === 0}
                        title="Move this question up one place"
                        className={ICON_BTN}
                      >
                        <ArrowUp aria-hidden />
                        <span className="sr-only">Move up</span>
                      </button>
                      <button
                        type="submit"
                        name="op"
                        value="down"
                        disabled={i === interview.list.length - 1}
                        title="Move this question down one place"
                        className={ICON_BTN}
                      >
                        <ArrowDown aria-hidden />
                        <span className="sr-only">Move down</span>
                      </button>
                      <button
                        type="submit"
                        name="op"
                        value="remove"
                        title="Take this question off the interview's list (it stays in your library)"
                        className={`${ICON_BTN} hover:text-danger`}
                      >
                        <X aria-hidden />
                        <span className="sr-only">Remove</span>
                      </button>
                    </form>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-4 py-3 text-sm text-muted">
                Nothing on its list yet. Add questions with their Add to list
                buttons.
              </p>
            )}
            <div className="space-y-3 border-t border-line px-4 py-3 text-sm">
              <p className="text-xs text-muted">
                Saved on the interview as you go: it shows on the Before tab and
                in the live pop-out.
              </p>
              <Link
                href={`${interviewHref(interview.roleId, interview.roundId)}#ask`}
                title="Open this interview's page"
                className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}
              >
                <ExternalLink aria-hidden />
                Open the interview
              </Link>
              {gaps.length ? (
                <div>
                  <div className="mb-1.5 text-[11px] font-extrabold tracking-widest text-muted uppercase">
                    Themes not on the list yet
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {gaps.map((g) => (
                      <Chip key={g} tone="product">
                        {g}
                      </Chip>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
    </>
  );
}
