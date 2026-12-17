import { ArrowDown, ArrowUp, CalendarClock, Check, ExternalLink, Infinity as AnyIcon, ListChecks, Plus, Route, UserRound, X } from "lucide-react";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Chip, selectClass } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { interviewHref } from "@/lib/links";
import { ANY_STAGE, groupByAudience, onList, questionsForStage, themeGaps } from "@/lib/questions/ask-views";
import { scoreAskQuestion, tagMatches, type AskQuestionView, type InterviewMatchContext, type UpcomingInterview } from "@/lib/services/ask-library";
import { MAX_ASK_PER_INTERVIEW } from "@/lib/services/ask-library";
import { addToRoundAction, editRoundListAction } from "./actions";

export interface StageInterview extends UpcomingInterview {
  list: string[];
  context: InterviewMatchContext;
}

const ICON_BTN = "inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30 [&_svg]:size-4";

export const interviewLabel = (i: UpcomingInterview) => `${i.company ?? i.jobTitle} · ${i.name} · ${formatDate(i.date)}`;

/**
 * The By stage look: the stages across the top, the questions for the chosen
 * stage grouped by who to ask, and the list of the next interview of that
 * stage beside them, built with Add buttons.
 */
export function StageView({
  questions,
  library,
  stages,
  stage,
  interview,
  interviews,
  back,
  stageHref,
  roundFormKeep,
}: {
  /** The questions after the search and filters. */
  questions: readonly AskQuestionView[];
  /** The whole library, to work out the themes the list leaves out. */
  library: readonly AskQuestionView[];
  /** The stages in use, in process order. */
  stages: readonly string[];
  stage: string;
  interview: StageInterview | null;
  interviews: readonly UpcomingInterview[];
  back: string;
  stageHref: (stage: string) => string;
  /** Parameters the interview picker keeps. */
  roundFormKeep: Record<string, string | undefined>;
}) {
  const strip = [...stages, ANY_STAGE];
  const forStage = questionsForStage(questions, stage);
  // A question tied to another company has no place on this interview's list.
  const fits = interview ? forStage.filter((q) => scoreAskQuestion(q, interview.context) !== null) : forStage;
  const hidden = forStage.length - fits.length;
  const anyStage = stage === ANY_STAGE ? [] : questionsForStage(questions, ANY_STAGE).filter((q) => !interview || scoreAskQuestion(q, interview.context) !== null);
  const people = interview?.context.people ?? [];
  const groups = groupByAudience(fits, (a) => people.some((p) => [p.role, p.title, p.headline].some((v) => v && tagMatches(a, v))));
  const full = interview ? interview.list.length >= MAX_ASK_PER_INTERVIEW : false;
  const stageName = stage === ANY_STAGE ? "Any stage" : stage;

  const row = (q: AskQuestionView) => {
    const last = q.asked.find((a) => a.answer);
    const listed = interview ? onList(q.text, interview.list) : false;
    return (
      <li key={q.id} className="flex items-start gap-3 border-t border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-ink">{q.text}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {q.theme ? <Chip>{q.theme}</Chip> : null}
            {q.company ? <span>Only {q.company}</span> : null}
            <span>{q.asked.length ? `Asked ${q.asked.length}×` : "Never asked"}</span>
          </div>
          {last ? (
            <p className="mt-1.5 border-l-2 border-line pl-2 text-xs text-muted italic">
              {last.company ?? last.jobTitle}, {formatDate(last.date)}: “{last.answer}”{last.useful ? " ★" : ""}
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
                title={full ? `This interview already has ${MAX_ASK_PER_INTERVIEW} questions: take one off first` : `Add this question to the end of ${interview.name}'s list`}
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

  const gaps = interview ? themeGaps(library, interview.list) : [];

  return (
    <>
      <nav aria-label="Stages of the process" className="mb-4 flex flex-wrap gap-2">
        {strip.map((s) => {
          const list = questionsForStage(questions, s);
          const asked = list.filter((q) => q.asked.length).length;
          const on = s.toLowerCase() === stage.toLowerCase();
          return (
            <Link
              key={s}
              href={stageHref(s)}
              title={s === ANY_STAGE ? "Questions with no stage: they fit any interview" : `Questions to ask in a ${s}`}
              aria-current={on ? "true" : undefined}
              className={`flex min-w-36 flex-1 basis-36 flex-col rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                on ? "border-accent bg-accent text-on-accent" : s === ANY_STAGE ? "border-dashed border-line bg-surface hover:bg-surface-2" : "border-line bg-surface hover:bg-surface-2"
              }`}
            >
              <span className="flex items-center gap-1.5 font-bold [&_svg]:size-4">
                {s === ANY_STAGE ? <AnyIcon aria-hidden /> : <Route aria-hidden />}
                {s === ANY_STAGE ? "Any stage" : s}
              </span>
              <span className={`text-xs ${on ? "opacity-85" : "text-muted"}`}>
                {list.length} {list.length === 1 ? "question" : "questions"}
                {list.length ? ` · ${asked ? `${asked} asked` : "never asked"}` : ""}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-surface-2 px-4 py-3 text-sm">
        <CalendarClock aria-hidden className="size-5 shrink-0 text-accent-text" />
        {interview ? (
          <div className="min-w-0 flex-1">
            <div className="font-bold text-ink">
              Building the list for {interview.company ?? interview.jobTitle} · {interview.name}
            </div>
            <div className="text-xs text-muted">
              {formatDate(interview.date)} · {interview.jobTitle} · {interview.list.length} of {MAX_ASK_PER_INTERVIEW} questions on its list
            </div>
          </div>
        ) : (
          <div className="min-w-0 flex-1 text-muted">
            {interviews.length ? `No ${stageName} interview coming up. Pick any interview to build its list.` : "No interviews coming up. Add one on a job's page to build its list here."}
          </div>
        )}
        {interviews.length ? (
          <form className="flex flex-wrap items-center gap-2">
            {Object.entries(roundFormKeep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
            <select name="round" defaultValue={interview?.roundId ?? ""} aria-label="Interview to build the list for" className={`${selectClass} min-h-9 py-1 text-[13px]`}>
              {interview ? null : <option value="">Pick an interview</option>}
              {interviews.map((i) => (
                <option key={i.roundId} value={i.roundId}>
                  {interviewLabel(i)}
                </option>
              ))}
            </select>
            <button type="submit" title="Build the list for the interview picked" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
              <CalendarClock aria-hidden />
              Switch
            </button>
          </form>
        ) : null}
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-label={`Questions for ${stageName}`} className="overflow-hidden rounded-xl border border-line bg-surface">
          {groups.length || anyStage.length ? null : (
            <p className="p-5 text-sm text-muted">
              No questions for {stageName}
              {questions.length !== library.length ? " match the search and filters" : ""}. Tag one with this stage in the Table look, or add a question.
            </p>
          )}
          {groups.map((g) => (
            <div key={g.audience}>
              <h2 className="flex items-center gap-2 px-4 pt-3.5 pb-2 text-sm font-bold text-ink">
                <UserRound aria-hidden className="size-4 text-accent-text" />
                {g.audience === "Anyone" ? "Ask anyone" : `Ask the ${g.audience.toLowerCase()}`}
                <span className="font-normal text-muted">{g.questions.length}</span>
              </h2>
              <ul>{g.questions.map(row)}</ul>
            </div>
          ))}
          {anyStage.length ? (
            <div>
              <h2 className="flex items-center gap-2 border-t border-line px-4 pt-3.5 pb-2 text-sm font-bold text-ink">
                <AnyIcon aria-hidden className="size-4 text-accent-text" />
                Also fits: any stage
                <span className="font-normal text-muted">{anyStage.length}</span>
              </h2>
              <ul>{anyStage.map(row)}</ul>
            </div>
          ) : null}
          {hidden ? <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{hidden} more for {stageName} are tied to another company, so they are left out for this interview.</p> : null}
        </section>

        {interview ? (
          <aside aria-label="This interview's list" className="rounded-xl border border-line bg-surface xl:sticky xl:top-[calc(var(--pinned-top,0px)+1rem)]">
            <h2 className="flex items-center gap-2 border-b border-line px-4 py-3 font-bold text-ink">
              <ListChecks aria-hidden className="size-5 text-accent-text" />
              List for {interview.name}
              <span className="ml-auto text-xs font-semibold text-muted">
                {interview.list.length} of {MAX_ASK_PER_INTERVIEW}
              </span>
            </h2>
            {interview.list.length ? (
              <ol className="px-4">
                {interview.list.map((line, i) => (
                  <li key={line} className="flex items-start gap-2 border-t border-line py-2.5 text-sm first:border-t-0">
                    <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-extrabold text-on-accent">{i + 1}</span>
                    <span className="min-w-0 flex-1 font-semibold text-ink">{line}</span>
                    <form action={editRoundListAction} className="flex shrink-0">
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="roundId" value={interview.roundId} />
                      <input type="hidden" name="index" value={i} />
                      <button type="submit" name="op" value="up" disabled={i === 0} title="Move this question up one place" className={ICON_BTN}>
                        <ArrowUp aria-hidden />
                        <span className="sr-only">Move up</span>
                      </button>
                      <button type="submit" name="op" value="down" disabled={i === interview.list.length - 1} title="Move this question down one place" className={ICON_BTN}>
                        <ArrowDown aria-hidden />
                        <span className="sr-only">Move down</span>
                      </button>
                      <button type="submit" name="op" value="remove" title="Take this question off the interview's list (it stays in your library)" className={`${ICON_BTN} hover:text-danger`}>
                        <X aria-hidden />
                        <span className="sr-only">Remove</span>
                      </button>
                    </form>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-4 py-3 text-sm text-muted">Nothing on its list yet. Add questions from the left.</p>
            )}
            <div className="space-y-3 border-t border-line px-4 py-3 text-sm">
              <p className="text-xs text-muted">Saved on the interview as you go: it shows on the Before tab and in the live pop-out.</p>
              <Link href={`${interviewHref(interview.roleId, interview.roundId)}#ask`} title="Open this interview's page" className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}>
                <ExternalLink aria-hidden />
                Open the interview
              </Link>
              {gaps.length ? (
                <div>
                  <div className="mb-1.5 text-[11px] font-extrabold tracking-widest text-muted uppercase">Themes not on the list yet</div>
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
