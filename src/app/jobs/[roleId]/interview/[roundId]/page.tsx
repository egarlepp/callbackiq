import { DetailKindPill } from "@/components/person-detail-ui";
import type { PersonDetailView } from "@/lib/services/person-details";
import type { ComponentProps } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Circle,
  ClipboardList,
  Clock,
  ListTree,
  ExternalLink,
  FileText,
  Hourglass,
  Layers,
  Lightbulb,
  LayoutDashboard,
  MessagesSquare,
  MonitorPlay,
  Library,
  ListChecks,
  ListPlus,
  Plus,
  MessageSquare,
  Mic,
  NotebookPen,
  Pencil,
  Save,
  Target,
  Trash2,
  Undo2,
  Users,
  WandSparkles,
} from "lucide-react";
import Link from "next/link";
import { CopyButton } from "@/components/copy-button";
import { LiveCockpit } from "@/components/interview/live-cockpit";
import { QuestionCards, type AfterCallView } from "@/components/interview/question-cards";
import { LiveBuilder } from "@/components/interview/live-builder";
import { PillTabs } from "@/components/pill-tabs";
import { callTiming, compareQuestions, couldHaveAskedFor, liveUse, questionMatchesFor, type CallTiming, type LiveUse } from "@/lib/services/after-call";
import { callLengthPhrase } from "@/lib/jobs/call-length";
import { CARD_SOURCE_LABELS } from "@/lib/services/interview-page";
import type { CouldHaveAsked } from "@/lib/db/schema";
import { SubmitButton } from "@/components/submit-button";
import { FoldCard } from "@/components/fold-card";
import { RunOfShowCompare } from "@/components/run-of-show-compare";
import { roundShows, type TranscriptShow } from "@/lib/services/transcript-sections";
import { splitSectionsAction } from "@/app/sources/[id]/speaker-actions";
import { FollowedPercent, LessonBreakdown } from "@/components/lessons-followed";
import { roundLessonCheck, type RoundLessonCheck } from "@/lib/services/lesson-score";
import { transcriptTimes } from "@/lib/ingest/transcript-times";
import { sourceDocuments } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { PAUSED_LOOK, StatusPill } from "@/components/status-pill";
import { Banner, inputClass, MetricCard, PageHeader, selectClass } from "@/components/ui";
import { aiLastRun, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { backToJobLabel, jobCrumbs, jobFitHref } from "@/lib/links";
import { formatDate, formatTime, localIsoDate } from "@/lib/jobs/calendar";
import { countdown, offsetLabel, type PrepStepView } from "@/lib/jobs/prep";
import { MAX_SEGMENTS, timeline, totalMinutes } from "@/lib/jobs/run-of-show";
import type { InterviewPage } from "@/lib/services/interview-page";
import { askedBackFor, MAX_ASK_PER_INTERVIEW, suggestAskQuestions, unsavedAsks, type AskedBackView, type AskSuggestion, type UnsavedAsk } from "@/lib/services/ask-library";
import { DebriefPanel } from "../../debrief-panel";
import { noteRecipients } from "@/lib/services/thank-you-notes";
import { RoundPanel } from "../../round-panel";
import { pathKeeping, type BestAnswerParams } from "@/components/best-answer-panel";
import { getLibraryEntryDetails, listVerifiedFacts } from "@/lib/services/library";
import type { AppDatabase } from "@/lib/db/client";
import {
  addAskFromLibraryAction,
  addPrepStepHereAction,
  attachAskedQuestionAction,
  deletePrepStepHereAction,
  markLiveUsedAction,
  resetLiveLayoutAction,
  saveLiveLayoutAction,
  scoreLessonsAction,
  readOwnQuestionsAction,
  saveCouldAsksAction,
  resetRunOfShowAction,
  saveAskedBackAction,
  saveAskQuestionsAction,
  saveAsksToLibraryAction,
  saveLiveNotesAction,
  saveRunOfShowAction,
  togglePrepHereAction,
} from "./actions";
import { cardViews, interviewPath, liveProps, loadInterview, peopleLine, whenLine } from "./shared";

type Tab = "before" | "live" | "after";
interface AskExtras {
  suggestions: AskSuggestion[];
  unsaved: UnsavedAsk[];
  askedBack: AskedBackView[];
  couldHaveAsked: (CouldHaveAsked & { inLibrary: boolean })[];
}
type LikelyView = "during" | "compare" | undefined;
/** Each tab's part of the loop, as the job page's stage focuses it: before the round Prepare, the day of it Practice, after it Prove. */
const TABS: { id: Tab; label: string; icon: React.ReactNode; p: { name: string; chip: string; border: string } }[] = [
  { id: "before", label: "Before the call", icon: <ListChecks className="size-4" aria-hidden />, p: { name: "Prepare", chip: "bg-people-soft text-people", border: "border-people" } },
  { id: "live", label: "Live", icon: <Mic className="size-4" aria-hidden />, p: { name: "Practice", chip: "bg-process-soft text-process", border: "border-process" } },
  { id: "after", label: "After the call", icon: <NotebookPen className="size-4" aria-hidden />, p: { name: "Prove", chip: "bg-product-soft text-product", border: "border-product" } },
];
const OFFSET_CHOICES = [14, 10, 7, 5, 4, 3, 2, 1, 0, -1, -2];

function stepHref(step: PrepStepView, p: InterviewPage): string | null {
  switch (step.link) {
    case "targeting":
      return jobFitHref(p.job.id);
    case "practice":
      return jobFitHref(p.job.id, { hash: "practice" });
    case "research":
      return p.job.companyId ? `/companies/${p.job.companyId}#research` : "/companies";
    case "mock":
      return `/mock?role=${p.job.id}`;
    case "stories":
      return "/stories";
    case "cv":
      return `/jobs/${p.job.id}?docs=1#files`;
    case "debrief":
      return `${interviewPath(p.job.id, p.round.id)}?tab=after#debrief`;
    default:
      return null;
  }
}

/** C's day timeline: prep steps by due date, with the call itself in its place. */
function Days({ p }: { p: InterviewPage }) {
  const before = p.prep.filter((s) => s.offsetDays > 0);
  const after = p.prep.filter((s) => s.offsetDays <= 0);
  const done = p.prep.filter((s) => s.done).length;
  const Step = ({ s }: { s: PrepStepView }) => {
    const href = stepHref(s, p);
    return (
      <li className="grid grid-cols-[2rem_1fr_auto] items-start gap-2">
        <form action={togglePrepHereAction.bind(null, p.job.id, p.round.id, s.id, !s.done)}>
          <button title={s.done ? `Mark "${s.title}" as not done` : `Mark "${s.title}" as done`}
            type="submit"
            disabled={s.autoDone}
            aria-label={s.done ? `Mark "${s.title}" not done` : `Mark "${s.title}" done`}
            className="grid size-8 place-items-center rounded-full hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent"
          >
            {s.done ? <CheckCircle2 className="size-5 text-people" aria-hidden /> : <Circle className="size-5 text-muted" aria-hidden />}
          </button>
        </form>
        <div className="min-w-0 pb-3">
          <div className={`text-xs font-bold tracking-wide ${s.overdue && !s.done ? "text-product" : "text-accent-text"}`}>
            {formatDate(s.dueDate)} · {s.overdue && !s.done ? "Overdue" : s.dueNow ? `Do now · ${offsetLabel(s.offsetDays)}` : offsetLabel(s.offsetDays)}
          </div>
          <div className={`text-sm font-semibold ${s.done ? "text-muted line-through decoration-1" : "text-ink"}`}>{s.title}</div>
          <div className="flex flex-wrap gap-x-3 text-xs">
            {s.autoDone ? <span className="font-bold text-people">Done in the app</span> : null}
            {href && !s.done ? (
              <Link href={href} className="inline-flex items-center gap-1 font-bold text-accent-text" aria-label={`Go: ${s.title}`}>
                Go
                <ArrowRight className="size-3" aria-hidden />
              </Link>
            ) : null}
          </div>
        </div>
        {s.custom ? (
          <form action={deletePrepStepHereAction.bind(null, p.job.id, p.round.id, s.id)}>
            <button title={`Delete the step "${s.title}"`} type="submit" className="grid size-7 place-items-center rounded text-muted hover:text-danger" aria-label={`Delete "${s.title}"`}>
              <Trash2 className="size-4" aria-hidden />
            </button>
          </form>
        ) : (
          <span />
        )}
      </li>
    );
  };
  return (
    <FoldCard storageKey="interview-days"
      id="days"
      title="Your days around it"
      icon={<CalendarDays />}
      className="scroll-mt-4"
      actions={
        <span className="text-sm text-muted">
          {done} of {p.prep.length} done
        </span>
      }
    >
      <ol className="border-l-2 border-line pl-2">
        {before.map((s) => (
          <Step key={s.id} s={s} />
        ))}
        <li className="-ml-2 mb-3 rounded-lg bg-accent px-3 py-2.5 text-on-accent">
          <div className="text-xs font-bold tracking-wide">
            {whenLine(p)} · {p.paused ? "Paused" : countdown(p.today, p.round.date)}
          </div>
          <div className="font-extrabold">{p.round.name}</div>
          {p.people.length ? <div className="text-xs">with {peopleLine(p)}</div> : null}
        </li>
        {after.map((s) => (
          <Step key={s.id} s={s} />
        ))}
      </ol>
      <details className="mt-1 border-t border-line pt-3">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
          <ListPlus className="size-4" aria-hidden />
          Add your own step
        </summary>
        <form action={addPrepStepHereAction.bind(null, p.job.id, p.round.id)} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="w-full text-sm">
            <span className="font-bold text-ink">Step</span>
            <input name="title" required maxLength={200} className={`${inputClass} mt-1.5`} placeholder="Test the camera and the join link" />
          </label>
          <label className="text-sm">
            <span className="font-bold text-ink">Due</span>
            <select name="offsetDays" defaultValue="1" className={`${selectClass} mt-1.5 block`}>
              {OFFSET_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {offsetLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton title="Add this step to your prep plan" icon={<ListPlus />} variant="secondary" pending="Adding…">
            Add step
          </SubmitButton>
        </form>
      </details>
    </FoldCard>
  );
}

function RunOfShow({ p }: { p: InterviewPage }) {
  const timed = timeline(p.runOfShow);
  const rows = [...p.runOfShow, ...Array.from({ length: Math.max(0, Math.min(2, MAX_SEGMENTS - p.runOfShow.length)) }, () => ({ title: "", minutes: 10, land: "" }))];
  return (
    <FoldCard storageKey="interview-run-of-show"
      id="run-of-show"
      title={`Run of show · ${totalMinutes(p.runOfShow)} minutes`}
      icon={<Clock />}
      className="scroll-mt-4"
      padded={false}
      actions={
        <span className="text-sm text-muted">
          {p.runOfShowIsDefault ? `Suggested for "${p.round.name}"` : "Your plan"} · drives the Live timer
          {p.round.durationMinutes ? (
            <span className={p.round.durationMinutes < totalMinutes(p.runOfShow) ? "font-bold text-product" : undefined}>
              {" "}
              · the call is booked for {p.round.durationMinutes} min
              {p.round.durationMinutes < totalMinutes(p.runOfShow) ? `, ${totalMinutes(p.runOfShow) - p.round.durationMinutes} min less than this plan` : ""}
            </span>
          ) : null}
        </span>
      }
    >
      <ol>
        {timed.map((s, i) => (
          <li key={i} className="grid grid-cols-[5.5rem_1fr] border-b border-line">
            <div className="bg-surface-2 px-4 py-3">
              <div className="text-xl font-extrabold text-ink">
                {s.start}–{s.end}
              </div>
              <div className="text-xs text-muted">{s.minutes} min</div>
            </div>
            <div className="px-4 py-3">
              <div className="font-bold text-ink">{s.title}</div>
              {s.land ? (
                <p className="text-sm">
                  <strong className="text-people">Land:</strong> {s.land}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <details className="px-5 py-3">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
          <Pencil className="size-4" aria-hidden />
          Edit the plan
        </summary>
        <form action={saveRunOfShowAction.bind(null, p.job.id, p.round.id)} className="mt-3 space-y-2">
          <div className="hidden grid-cols-[1fr_6rem_2fr] gap-2 text-xs font-bold text-muted sm:grid">
            <span>Part</span>
            <span>Minutes</span>
            <span>What to land</span>
          </div>
          {rows.map((s, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_2fr]">
              <input name="title" defaultValue={s.title} maxLength={80} aria-label={`Part ${i + 1}`} className={inputClass} placeholder={i >= p.runOfShow.length ? "Add a part" : ""} />
              <input name="minutes" type="number" min={1} max={240} defaultValue={s.minutes} aria-label={`Part ${i + 1} minutes`} className={inputClass} />
              <input name="land" defaultValue={s.land} maxLength={300} aria-label={`Part ${i + 1}: what to land`} className={inputClass} />
            </div>
          ))}
          <p className="text-xs text-muted">Leave a part blank to drop it. Up to {MAX_SEGMENTS} parts.</p>
          <div className="flex flex-wrap gap-3">
            <SubmitButton title="Save the prep plan for this interview" icon={<Save />} variant="secondary" pending="Saving…">
              Save the plan
            </SubmitButton>
          </div>
        </form>
        {!p.runOfShowIsDefault ? (
          <form action={resetRunOfShowAction.bind(null, p.job.id, p.round.id)} className="mt-2">
            <SubmitButton title="Replace your plan with the suggested one" icon={<Undo2 />} variant="ghost" pending="Resetting…">
              Go back to the suggested plan
            </SubmitButton>
          </form>
        ) : null}
      </details>
    </FoldCard>
  );
}

/** The questions asked in this call beside the likely ones, for the cards' "Asked during" and "Compare" views. */
function afterCallView(db: AppDatabase, p: InterviewPage, tab: "before" | "after"): { view: AfterCallView; cameUp: number } | null {
  if (!p.recap.questions.length) return null;
  const cmp = compareQuestions(p.cards, p.recap.questions, questionMatchesFor(db, p.round.id));
  const expected = new Set(cmp.rows.flatMap((r) => r.asked.map((a) => a.asked.questionId)));
  const who = (q: { askedBy: string | null; askedByRole: string | null }) => (q.askedBy ? (q.askedByRole ? `${q.askedBy} (${q.askedByRole})` : q.askedBy) : null);
  return {
    cameUp: cmp.cameUp,
    view: {
      asked: p.recap.questions.map((q) => ({ id: q.questionId, text: q.text, askedBy: who(q), answer: q.answer, expected: expected.has(q.questionId) })),
      rows: cmp.rows.map((r) => ({
        key: r.before.key,
        question: r.before.question,
        source: r.before.source,
        sourceLabel: CARD_SOURCE_LABELS[r.before.source],
        asked: r.asked.map((a) => ({ id: a.asked.questionId, text: a.asked.text, askedBy: who(a.asked), level: a.level, percent: Math.round(a.score * 100) })),
      })),
      unexpected: cmp.unexpected.map((q) => ({ id: q.questionId, text: q.text, askedBy: who(q) })),
      attach: attachAskedQuestionAction.bind(null, p.job.id, p.round.id, tab),
    },
  };
}

function LikelyCard({ p, after, view }: { p: InterviewPage; after: AfterCallView | undefined; view: LikelyView }) {
  const name = p.people[0]?.name ?? "they";
  return (
    <FoldCard
      storageKey="interview-questions"
      id="likely"
      className="scroll-mt-4"
      title={after ? `What ${name} was likely to ask, and what was asked` : `What ${name} will likely ask`}
      icon={<Layers />}
      actions={<span className="text-sm text-muted">Click a card to turn it to your best answer</span>}
    >
      <QuestionCards key={view ?? "cards"} cards={cardViews(p)} after={after} initial={view} />
    </FoldCard>
  );
}

/** What a person on the panel told you about themselves in earlier calls: follow-ups first, at most five lines. */
function SharedLines({ details }: { details: readonly PersonDetailView[] }) {
  if (!details.length) return null;
  return (
    <ul className="mt-1.5 space-y-1">
      {details.slice(0, 5).map((d) => (
        <li key={d.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-x-2">
          <DetailKindPill kind={d.kind} />
          <span className="text-ink" title={d.quote ? `“${d.quote}”` : undefined}>
            {d.detail}
          </span>
        </li>
      ))}
      {details.length > 5 ? <li className="text-xs text-muted">and {details.length - 5} more on their card</li> : null}
    </ul>
  );
}

function Before({ p, ask, after, view }: { p: InterviewPage; ask: AskExtras; after: AfterCallView | undefined; view: LikelyView }) {
  const common = p.sheet?.content.sections.common ?? [];
  const cov = p.coverage;
  const covered = cov.filter((c) => c.verifiedAnswers.classic + c.verifiedAnswers.demo > 0).length;
  return (
    <div className="space-y-6">
      <div className="grid items-start gap-6 lg:grid-cols-[24rem_1fr]">
        <Days p={p} />
        <RunOfShow p={p} />
      </div>

      <LikelyCard p={p} after={after} view={view} />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <FoldCard storageKey="interview-meeting" title="Who you're meeting" icon={<Users />}>
          {p.people.length ? (
            <ul className="space-y-3 text-sm">
              {p.people.map((x) => (
                <li key={x.id}>
                  <div className="font-bold text-ink">
                    {x.name}
                    {x.role ? <span className="font-normal text-muted"> · {x.role}</span> : null}
                  </div>
                  <div className="text-muted">{x.profile?.headline ?? x.title ?? "No LinkedIn profile added yet"}</div>
                  <SharedLines details={p.shared[x.id] ?? []} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No interviewers on this interview yet. Add them on the job page under Edit or reschedule.</p>
          )}
          {common.length ? (
            <div className="mt-3 rounded-lg bg-people-soft p-3 text-sm text-ink">
              <strong className="text-people">Common ground:</strong> {common.map((c) => c.text || c.label).join(" · ")}
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold">
            <Link href={`${interviewPath(p.job.id, p.round.id)}/dossier#interviewer`} className="text-accent-text hover:underline">
              Full profile in the dossier
            </Link>
            <Link href={`/jobs/${p.job.id}/sheet/${p.round.id}`} className="text-accent-text hover:underline">
              Add a LinkedIn profile
            </Link>
          </div>
        </FoldCard>

        <FoldCard storageKey="interview-ask" title="Questions to ask" icon={<MessageSquare />} id="ask" className="scroll-mt-4">
          {p.askQuestions.length ? (
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink">
              {p.askQuestions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">None yet. Write three: they show on the Live view to tick off.</p>
          )}
          {p.askFromSheet ? <p className="mt-2 text-xs text-muted">From the cheat sheet. Edit to make them your own list.</p> : null}
          <a href="#ask-library" className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
            <Library className="size-4" aria-hidden />
            {ask.suggestions.length ? `Pick from your library (${ask.suggestions.length} fit)` : "Your questions-to-ask library"}
          </a>
          <details className="mt-3">
            <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
              <Pencil className="size-4" aria-hidden />
              Edit
            </summary>
            <form action={saveAskQuestionsAction.bind(null, p.job.id, p.round.id)} className="mt-2 space-y-2">
              <label htmlFor="ask-questions" className="text-xs text-muted">
                One per line. Clear it to go back to the cheat sheet&apos;s.
              </label>
              <textarea id="ask-questions" name="questions" rows={5} defaultValue={p.askQuestions.join("\n")} className={inputClass} />
              <SubmitButton title="Save the questions you expect in this interview" icon={<Save />} variant="secondary" pending="Saving…">
                Save questions
              </SubmitButton>
            </form>
          </details>
        </FoldCard>

        <FoldCard storageKey="interview-sheet" title="Cheat sheet and job match" icon={<ClipboardList />}>
          <div className="space-y-2 text-sm">
            <div>
              {p.sheet || p.roundSheet ? (
                <span className="font-bold text-people">Cheat sheet ready{p.sheet ? "" : ", attached to this round"}</span>
              ) : (
                <span className="font-bold text-product">No cheat sheet yet</span>
              )}
            </div>
            {cov.length ? (
              <div className="text-ink">
                <Target className="mr-1 inline size-4 text-accent-text" aria-hidden />
                {covered} of {cov.length} competencies have a verified best answer
              </div>
            ) : (
              <div className="text-muted">Analyze the job description under Targeting to see how your answers cover it.</div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold">
            <Link href={p.roundSheet?.href ?? `/jobs/${p.job.id}/sheet/${p.round.id}`} className="inline-flex items-center gap-1 text-accent-text hover:underline">
              <ClipboardList className="size-3.5" aria-hidden />
              {p.sheet || p.roundSheet ? "Open the cheat sheet" : "Build a cheat sheet"}
            </Link>
            {p.roundSheet ? (
              <Link href={`/jobs/${p.job.id}/sheet/${p.round.id}`} className="inline-flex items-center gap-1 text-accent-text hover:underline">
                <Plus className="size-3.5" aria-hidden />
                Build one too
              </Link>
            ) : null}
            <Link href={jobFitHref(p.job.id)} className="inline-flex items-center gap-1 text-accent-text hover:underline">
              <Target className="size-3.5" aria-hidden />
              Job Fit
            </Link>
          </div>
        </FoldCard>
      </div>
      <AskLibraryCard p={p} ask={ask} />
    </div>
  );
}

function AskLibraryCard({ p, ask }: { p: InterviewPage; ask: AskExtras }) {
  const room = MAX_ASK_PER_INTERVIEW - p.askQuestions.length;
  return (
    <FoldCard
      storageKey="interview-ask-library"
      title="Questions to ask from your library"
      icon={<Library />}
      id="ask-library"
      className="scroll-mt-4"
      actions={
        <Link href="/questions-to-ask" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
          <ExternalLink className="size-4" aria-hidden />
          Open the library
        </Link>
      }
    >
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Fits this interview</h3>
          {ask.suggestions.length ? (
            <form action={addAskFromLibraryAction.bind(null, p.job.id, p.round.id)} className="space-y-3">
              <p className="text-xs text-muted">
                Ranked by the company, {p.round.name ? `the interview (${p.round.name})` : "the interview"}, who you are meeting and the job. Room for {Math.max(0, room)} more on this interview.
              </p>
              <ul className="divide-y divide-line">
                {ask.suggestions.map((s) => (
                  <li key={s.question.id} className="flex gap-3 py-2.5 text-sm">
                    <input type="checkbox" name="askId" value={s.question.id} aria-label={`Add: ${s.question.text.slice(0, 80)}`} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                    <div className="min-w-0">
                      <div className="font-semibold text-ink">{s.question.text}</div>
                      {s.question.why ? <div className="text-xs text-muted">{s.question.why}</div> : null}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.reasons.map((r) => (
                          <span key={r} className="rounded-full bg-people-soft px-2 py-0.5 text-xs font-bold text-people">
                            {r}
                          </span>
                        ))}
                        {s.askedHere.map((a) => (
                          <span key={a.roundId} className="rounded-full bg-product-soft px-2 py-0.5 text-xs font-bold text-product" title={a.answer ?? undefined}>
                            Asked in {a.roundName}
                          </span>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <SubmitButton title="Add the ticked questions to ask to this interview" icon={<ListPlus />} variant="secondary" pending="Adding…">
                Add ticked to this interview
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">
              Nothing in your library fits that is not on the list already.{" "}
              <Link href="/questions-to-ask" className="font-semibold text-accent-text underline">
                Add questions or start with the starter set
              </Link>
              .
            </p>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Not in your library yet</h3>
          {ask.unsaved.length ? (
            <form action={saveAsksToLibraryAction.bind(null, p.job.id, p.round.id)} className="space-y-3">
              <p className="text-xs text-muted">Saved with this company, this interview as the time to ask, and the interviewers&apos; roles. Change the tags in the library.</p>
              <ul className="space-y-2">
                {ask.unsaved.map((u) => (
                  <li key={u.text}>
                    <label className="flex gap-3 text-sm">
                      <input type="checkbox" name="text" value={u.text} defaultChecked={!u.like} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                      <span className="min-w-0">
                        <span className="text-ink">{u.text}</span>
                        {u.like ? <span className="block text-xs text-product">Looks like &ldquo;{u.like.text}&rdquo;, already in the library</span> : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <SubmitButton title="Save the ticked questions to your Questions to ask library" icon={<Save />} variant="secondary" pending="Saving…">
                Save ticked to the library
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">{p.askQuestions.length ? "Every question on this interview is in your library." : "No questions on this interview yet."}</p>
          )}
        </div>
      </div>
    </FoldCard>
  );
}

function AskedBackCard({ p, ask, hasKey }: { p: InterviewPage; ask: AskExtras; hasKey: boolean }) {
  const askedRows = ask.askedBack.filter((a) => a.asked);
  const fromCall = askedRows.some((a) => a.fromTranscript) || ask.couldHaveAsked.length > 0;
  const notAsked = ask.askedBack.filter((a) => a.prepared && !a.asked);
  const save = saveAskedBackAction.bind(null, p.job.id, p.round.id);
  const pill = "rounded-full px-2 py-0.5 text-[11px] font-bold";

  const call = (
    <div className="space-y-5">
      {askedRows.length ? (
        <form action={save} className="space-y-3">
          <p className="text-xs text-muted">
            The questions you asked in the call, with what they said. Ones found in the transcript are summaries: check them against the transcript, edit what is off, then save. Untick one that was not really asked.
          </p>
          {askedRows.map((a, i) => (
            <div key={a.question} className="rounded-lg border border-line p-3">
              <input type="hidden" name="question" value={a.question} />
              <label className="flex items-start gap-2 text-sm font-semibold text-ink">
                <input type="checkbox" name="asked" value={String(i)} defaultChecked className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                <span className="min-w-0">
                  {a.question}
                  <span className="mt-1 flex flex-wrap gap-1.5 font-normal">
                    <span className={`${pill} ${a.prepared ? "bg-people-soft text-people" : "bg-product-soft text-product"}`}>{a.prepared ? "On your list" : "Asked on the spot"}</span>
                    {a.fromTranscript ? <span className={`${pill} bg-process-soft text-process`}>From the transcript</span> : null}
                    {a.answeredBy ? <span className="text-xs text-muted">Answered by {a.answeredBy}</span> : null}
                  </span>
                  {a.askedAs ? <span className="mt-1 block text-xs font-normal text-muted">You asked it as: &ldquo;{a.askedAs}&rdquo;</span> : null}
                </span>
              </label>
              <textarea name="answer" rows={3} maxLength={4000} defaultValue={a.answer} placeholder="What they said" aria-label={`What they said: ${a.question.slice(0, 80)}`} className={`${inputClass} mt-2`} />
            </div>
          ))}
          <SubmitButton title="Save what they said back to your questions" icon={<Save />} pending="Saving…">
            Save answers
          </SubmitButton>
        </form>
      ) : (
        <p className="text-sm text-muted">
          Nothing here yet. Extract the questions from this interview&apos;s transcript (Transcript and questions, below) and the questions you asked show here with what they said. You can also tick them by hand under Your prepared questions.
        </p>
      )}
      {notAsked.length ? (
        <div>
          <h3 className="mb-1.5 text-sm font-bold text-ink">Prepared, not asked ({notAsked.length})</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-text marker:text-muted">
            {notAsked.map((a) => (
              <li key={a.question}>{a.question}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {ask.couldHaveAsked.length ? (
        <form action={saveCouldAsksAction.bind(null, p.job.id, p.round.id)} className="space-y-2">
          <h3 className="text-sm font-bold text-ink">Questions you could have asked</h3>
          <p className="text-xs text-muted">Suggested from things said in the call that nobody followed up on. Tick the good ones to keep them in your Questions to ask library for the next interview.</p>
          <ul className="space-y-2">
            {ask.couldHaveAsked.map((c) => (
              <li key={c.question}>
                <label className="flex gap-3 text-sm">
                  <input type="checkbox" name="text" value={c.question} disabled={c.inLibrary} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                  <span className="min-w-0">
                    <span className="font-semibold text-ink">{c.question}</span>
                    {c.why ? <span className="block text-xs text-muted">{c.why}</span> : null}
                    {c.inLibrary ? <span className="block text-xs font-bold text-people">In your library</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <SubmitButton title="Save the ticked questions to your Questions to ask library" icon={<Library />} variant="secondary" pending="Saving…">
            Save ticked to the library
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );

  const prepared = ask.askedBack.length ? (
    <form action={save} className="space-y-4">
      <p className="text-xs text-muted">Tick the ones you asked and note what you heard. Answers show in the library next to the question, and on later interviews for this job.</p>
      {ask.askedBack.map((a, i) => (
        <div key={a.question} className="rounded-lg border border-line p-3">
          <input type="hidden" name="question" value={a.question} />
          <label className="flex items-start gap-2 text-sm font-semibold text-ink">
            <input type="checkbox" name="asked" value={String(i)} defaultChecked={a.asked} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
            {a.question}
          </label>
          <textarea name="answer" rows={2} maxLength={4000} defaultValue={a.answer} placeholder="What they said" aria-label={`What they said: ${a.question.slice(0, 80)}`} className={`${inputClass} mt-2`} />
        </div>
      ))}
      <SubmitButton title="Save what they said back to your questions" icon={<Save />} pending="Saving…">
        Save answers
      </SubmitButton>
    </form>
  ) : (
    <p className="text-sm text-muted">
      No questions to ask on this interview. Add them on the <Link href="?tab=before#ask" className="font-semibold text-accent-text underline">Before the call</Link> tab.
    </p>
  );

  return (
    <FoldCard
      storageKey="interview-asked-back"
      title="What they said to your questions"
      icon={<MessageSquare />}
      id="asked-back"
      className="scroll-mt-4"
      actions={
        p.hasTranscript ? (
          <form action={readOwnQuestionsAction.bind(null, p.job.id, p.round.id)}>
            <SubmitButton
              lastRun={aiLastRun(`own-questions:${p.round.id}`)}
              variant={fromCall ? "ghost" : "secondary"}
              disabled={!hasKey}
              icon={<WandSparkles />}
              pending="Starting…"
              title={hasKey ? "The AI reads this interview's transcript for the questions you asked, what they said, and questions you could have asked (sends the round's name, its interviewers, your prepared questions and the transcript; uses your AI service)" : "Connect an AI service in Settings first"}
            >
              {fromCall ? "Read the transcript again" : "Read my questions from the transcript"}
            </SubmitButton>
          </form>
        ) : null
      }
    >
      <PillTabs
        key={fromCall ? "call" : "prepared"}
        label="Your questions"
        initial={fromCall ? "call" : "prepared"}
        tabs={[
          { id: "call", label: `From the call${askedRows.length ? ` ${askedRows.length}` : ""}`, title: "The questions you asked in the call, what they said, and what you could have asked", content: call },
          { id: "prepared", label: `Your prepared questions ${ask.askedBack.filter((a) => a.prepared).length}`, title: "The questions you prepared before the call, to tick off by hand", content: prepared },
        ]}
      />
    </FoldCard>
  );
}

function After({
  p,
  ask,
  hasKey,
  thankYouDetails,
  best,
  shows,
  after,
  view,
  lessons,
  lessonTimes,
}: {
  p: InterviewPage;
  ask: AskExtras;
  lessons: RoundLessonCheck;
  lessonTimes: { startMs: number[]; exact: boolean };
  after: AfterCallView | undefined;
  view: LikelyView;
  hasKey: boolean;
  shows: readonly TranscriptShow[];
  thankYouDetails?: readonly (string | null)[];
  best: ComponentProps<typeof RoundPanel>["best"];
}) {
  return (
    <div className="space-y-6">
      {!p.isPast && !p.paused && p.round.date > p.today ? (
        <Banner tone="info">This interview is {countdown(p.today, p.round.date).toLowerCase()}. Come back here after the call for the debrief and thank-you notes.</Banner>
      ) : null}
      {p.liveNotes ? (
        <FoldCard storageKey="interview-live-notes" title="Your notes from the call" icon={<NotebookPen />} actions={<CopyButton targetId="live-notes-copy" label="Copy notes" />}>
          <textarea id="live-notes-copy" readOnly rows={Math.min(12, p.liveNotes.split("\n").length + 1)} value={p.liveNotes} className={`${inputClass} font-mono text-xs`} />
          <p className="mt-2 text-xs text-muted">Typed on the Live view. Copy what helps into the debrief below.</p>
        </FoldCard>
      ) : null}
      <FoldCard storageKey="interview-debrief" title="Debrief and thank-you notes" icon={<NotebookPen />} id="debrief" className="scroll-mt-4">
        <DebriefPanel roleId={p.job.id} round={p.round} hasKey={hasKey} hasTranscript={p.hasTranscript} returnTo={interviewPath(p.job.id, p.round.id)}
          thankYouBack={`${interviewPath(p.job.id, p.round.id)}?tab=after#thanks-${p.round.id}`}
          thankYouDetails={thankYouDetails}
        />
      </FoldCard>
      <ActualRunOfShow p={p} shows={shows} hasKey={hasKey} />
      <LessonsInCall p={p} lessons={lessons} times={lessonTimes} hasKey={hasKey} />
      {after ? <LikelyCard p={p} after={after} view={view} /> : null}
      <AskedBackCard p={p} ask={ask} hasKey={hasKey} />
      <FoldCard storageKey="interview-transcript" title={p.recap.sources.length ? "Transcript and questions" : "Attach a transcript"} icon={<FileText />}>
        <RoundPanel roleId={p.job.id} roundId={p.round.id} recap={p.recap} prepQuestions={p.round.prepQuestions} hasKey={hasKey} isPast={p.isPast || (!p.paused && p.round.date <= p.today)} best={best} />
      </FoldCard>
    </div>
  );
}

/** The run of show you planned beside the one each transcript of this interview shows the call had. */
function ActualRunOfShow({ p, shows, hasKey }: { p: InterviewPage; shows: readonly TranscriptShow[]; hasKey: boolean }) {
  const back = `${interviewPath(p.job.id, p.round.id)}?tab=after#actual-run-of-show`;
  return (
    <FoldCard
      storageKey="interview-actual-run-of-show"
      id="actual-run-of-show"
      className="scroll-mt-4"
      title="Run of show: planned and actual"
      icon={<Clock />}
      actions={
        <Link href={`${interviewPath(p.job.id, p.round.id)}?tab=before#run-of-show`} title="Open the plan on the Before the call tab" className="text-sm font-semibold text-accent-text hover:underline">
          Your plan · {totalMinutes(p.runOfShow)} min
        </Link>
      }
    >
      {shows.length === 0 ? (
        <p className="text-sm text-muted">
          Attach the call&apos;s transcript or recording below. Once who said what is labeled, the AI can split the call into the sections it actually had and set them beside your plan.
        </p>
      ) : (
        <div className="space-y-6">
          {shows.map((show) => (
            <div key={show.docId} className="space-y-2">
              {shows.length > 1 ? (
                <h3 className="font-bold text-ink">
                  <Link href={`/sources/${show.docId}#sections`} title={`Open ${show.title}`} className="hover:underline">
                    {show.title}
                  </Link>
                </h3>
              ) : null}
              {show.sections ? <RunOfShowCompare show={show} /> : null}
              {!show.labeled ? (
                <p className="text-sm text-muted">
                  Label who said what on{" "}
                  <Link href={`/sources/${show.docId}#speakers`} className="font-semibold text-accent-text underline">
                    the transcript
                  </Link>{" "}
                  first; the sections are made from the labeled parts.
                </p>
              ) : (
                <form action={splitSectionsAction.bind(null, show.docId, back)}>
                  <SubmitButton
                    lastRun={aiLastRun(`transcript-sections:${show.docId}`)}
                    variant={show.sections ? "ghost" : "primary"}
                    disabled={!hasKey}
                    title={hasKey ? "The AI splits the call into its sections and compares them with your plan (sends the labeled transcript, the speakers' names and the plan; uses your AI service)" : "Connect an AI service in Settings first"}
                    icon={<ListTree />}
                    pending="Starting…"
                  >
                    {show.sections ? "Split again with AI" : "Compare the call with your plan"}
                  </SubmitButton>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </FoldCard>
  );
}

/** The call checked against the lessons learned: one row per lesson, and where each was kept or missed. */
function LessonsInCall({ p, lessons, times, hasKey }: { p: InterviewPage; lessons: RoundLessonCheck; times: { startMs: number[]; exact: boolean }; hasKey: boolean }) {
  const { check, followed } = lessons;
  const stale = lessons.outdated || lessons.lessonsChanged;
  return (
    <FoldCard
      storageKey="interview-lessons"
      id="lessons"
      className="scroll-mt-4"
      title="Lessons in this interview"
      icon={<Lightbulb />}
      actions={
        <Link href="/lessons" title="Open your lessons learned and their checks" className="text-sm font-semibold text-accent-text hover:underline">
          {lessons.scoredLessons} of {lessons.lessons} lessons scored
        </Link>
      }
    >
      <div className="space-y-4">
        {check && followed ? (
          <>
            <p className="text-sm text-muted">
              <FollowedPercent percent={followed.percent} className="text-base font-extrabold" />
              {followed.percent !== null ? " of your lessons followed. " : ". "}
              From your {check.answers} answers in{" "}
              <Link href={`/sources/${check.docId}#speakers`} title={`Open ${check.title}`} className="font-semibold text-accent-text underline">
                {check.title}
              </Link>
              . Each lesson that came up counts the same; the rest are left out. {check.model
                ? `Judged by ${check.model}, not calibrated against your own grading: read the quotes before you trust a number.`
                : "Counted by the app, with no AI."}
            </p>
            {!lessons.aiChecked && lessons.aiLessons ? <Banner tone="info">Only your counted lessons show so far. Check the call to have the other {lessons.aiLessons} judged too.</Banner> : null}
            {lessons.outdated ? <Banner tone="warn">The transcript changed after this check, so times and quotes may sit a little off. Check the call again.</Banner> : null}
            {!lessons.outdated && lessons.lessonsChanged ? <Banner tone="info">Your lessons or their checks changed after this check. Check the call again to score it against them as they are now.</Banner> : null}
            <LessonBreakdown results={check.results} startMs={times.startMs} exact={times.exact} />
          </>
        ) : lessons.scoredLessons === 0 ? (
          <p className="text-sm text-muted">
            None of your lessons is scored yet. On{" "}
            <Link href="/lessons" className="font-semibold text-accent-text underline">
              Lessons learned
            </Link>
            , give a lesson a check (what counts as kept, what counts as missed) and turn scoring on. Then this card shows how the call went against each one.
          </p>
        ) : !lessons.hasTranscript ? (
          <p className="text-sm text-muted">Attach the call&apos;s transcript or recording below. Once who said what is labeled, your answers can be checked against your {lessons.scoredLessons} scored lessons.</p>
        ) : !lessons.docId ? (
          <p className="text-sm text-muted">Label who said what on the transcript first; your answers are found from the labeled parts.</p>
        ) : (
          <p className="text-sm text-muted">This call has not been checked against your lessons yet.</p>
        )}
        {lessons.aiLessons > 0 && lessons.docId ? (
          <form action={scoreLessonsAction.bind(null, p.job.id, p.round.id)}>
            <SubmitButton
              lastRun={aiLastRun(`lesson-score:${p.round.id}`)}
              variant={lessons.aiChecked && !stale ? "ghost" : "primary"}
              disabled={!hasKey}
              title={hasKey ? "Checks your answers in this call against the lessons you turned scoring on for (sends your answers, what was said just before each, and those lessons; uses your AI service)" : "Connect an AI service in Settings first"}
              icon={<Lightbulb />}
              pending="Starting…"
            >
              {lessons.aiChecked ? "Check this call again" : "Check this call against your lessons"}
            </SubmitButton>
          </form>
        ) : null}
      </div>
    </FoldCard>
  );
}

/** Best answers under the transcript's questions; their actions return to the After tab. */
function bestAnswers(db: AppDatabase, p: InterviewPage, sp: BestAnswerParams): ComponentProps<typeof RoundPanel>["best"] {
  const details = getLibraryEntryDetails(db, p.recap.questions.flatMap((q) => (q.best ? [q.best.id] : [])));
  return {
    details,
    verifiedFacts: sp.bestEdit && details.has(sp.bestEdit) ? listVerifiedFacts(db) : [],
    here: pathKeeping(interviewPath(p.job.id, p.round.id), {}, [], { tab: "after" }),
    params: { bestOpen: sp.bestOpen, bestEdit: sp.bestEdit, bestDone: sp.bestDone, bestError: sp.bestError },
  };
}

const clockTime = (d: Date) => formatTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`) ?? "";

function liveUseLine(use: LiveUse, over: boolean): string {
  if (!use.used) return over ? "The Live view was not used for this call: its timer was never started and no notes were typed here." : "";
  const parts = [use.startedAt ? `timer started ${formatDate(localIsoDate(use.startedAt))} at ${clockTime(use.startedAt)}` : null, use.notesAt ? `notes last typed at ${clockTime(use.notesAt)}` : null].filter(Boolean);
  return `The Live view was used for this call: ${parts.join(", ")}.`;
}

/** After the call: what was actually asked, what you asked, how long it ran, and whether the Live view was used. */
function AfterMetrics({ p, base, cameUp, myAsked, prepared, timing, use, lessons }: { p: InterviewPage; base: string; cameUp: number; myAsked: AskedBackView[]; prepared: number; timing: CallTiming | null; use: LiveUse; lessons: RoundLessonCheck }) {
  const followed = lessons.followed;
  const asked = p.recap.questions.length;
  const onList = myAsked.filter((a) => a.prepared).length;
  const spot = myAsked.length - onList;
  const overBy = timing?.overMinutes ?? null;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <MetricCard
        label="Questions they asked"
        value={asked || "None yet"}
        detail={asked ? `${cameUp} of your ${p.cards.length} likely ones came up` : "Extract them from the transcript"}
        icon={<MessagesSquare />}
        href={asked ? `${base}?tab=after&view=compare#likely` : `${base}?tab=after`}
      />
      <MetricCard
        label="Questions you asked"
        value={myAsked.length}
        detail={[prepared ? `${onList} of ${prepared} prepared` : "None prepared", spot ? `${spot} on the spot` : null].filter(Boolean).join(" · ")}
        icon={<MessageSquare />}
        href={`${base}?tab=after#asked-back`}
      />
      <MetricCard
        label={overBy !== null && overBy < 0 ? "Ended early by" : "Went over by"}
        value={
          timing === null ? "No timing yet" : overBy === null ? `${timing.actualMinutes} min` : overBy > 0 ? <span className="text-product">{overBy} min</span> : overBy < 0 ? `${-overBy} min` : "On time"
        }
        detail={
          timing === null
            ? "Attach the transcript and label who said what"
            : `${timing.exact ? "" : "About "}${timing.actualMinutes} min${timing.call ? ` against ${callLengthPhrase(timing.call)}` : "; set a length on the interview to compare"}`
        }
        icon={<Hourglass />}
        href={`${base}?tab=after#actual-run-of-show`}
      />
      <MetricCard label="Live view" value={use.used ? "Used" : "Not used"} detail={use.used ? liveUseLine(use, true).replace("The Live view was used for this call: ", "").replace(/\.$/, "") : "Timer never started, no notes typed"} icon={<MonitorPlay />} href={`${base}?tab=live`} />
      <MetricCard
        label="Lessons followed"
        value={followed ? <FollowedPercent percent={followed.percent} /> : "Not checked"}
        detail={
          followed
            ? followed.counted
              ? `${followed.fullyKept} of ${followed.counted} fully kept${followed.weakest ? ` · weakest: ${followed.weakest}` : ""}`
              : "None of your scored lessons applied"
            : lessons.scoredLessons
              ? `Check the call against your ${lessons.scoredLessons} scored lessons`
              : "Turn scoring on for a lesson first"
        }
        icon={<Lightbulb />}
        href={`${base}?tab=after#lessons`}
      />
    </div>
  );
}

export default async function InterviewPageView({
  params,
  searchParams,
}: {
  params: Promise<{ roleId: string; roundId: string }>;
  searchParams: Promise<{ tab?: string; view?: string; error?: string; ok?: string; saved?: string; drafted?: string; synopsis?: string } & BestAnswerParams>;
}) {
  const { roleId, roundId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const p = loadInterview(ctx.database.db, roleId, roundId);
  const hasKey = (await claudeStatus()).ready;
  const tab: Tab = sp.tab === "live" || sp.tab === "after" || sp.tab === "before" ? sp.tab : p.isPast ? "after" : "before";
  const base = interviewPath(p.job.id, p.round.id);
  const sheetSaved = (p.sheet ?? p.roundSheet)?.updatedAt;
  const prepDone = p.prep.filter((s) => s.done).length;
  const withBest = p.cards.filter((c) => c.best).length;
  const live = liveProps(p);
  const { db } = ctx.database;
  const ask: AskExtras = {
    suggestions: suggestAskQuestions(db, p.job.id, p.round.id, p.askQuestions),
    unsaved: unsavedAsks(db, p.askQuestions),
    askedBack: askedBackFor(db, p.round.id, p.askQuestions),
    couldHaveAsked: couldHaveAskedFor(db, p.round.id),
  };
  const over = p.isPast || (!p.paused && p.round.date <= p.today);
  const afterCall = afterCallView(db, p, tab === "after" ? "after" : "before");
  const view: LikelyView = sp.view === "compare" || sp.view === "during" ? sp.view : undefined;
  const use = liveUse(db, p.round.id);
  const timing = over ? callTiming(db, p.round.id) : null;
  const myAsked = ask.askedBack.filter((a) => a.asked);
  const lessons = roundLessonCheck(db, p.round.id);
  const lessonDoc = lessons.check ? db.select({ speakers: sourceDocuments.speakers }).from(sourceDocuments).where(eq(sourceDocuments.id, lessons.check.docId)).get() : undefined;
  const lessonTimes = transcriptTimes(lessonDoc?.speakers?.parts ?? []);
  const showAfterMetrics = over && (p.recap.sources.length > 0 || myAsked.length > 0 || use.used || p.isPast);

  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={jobCrumbs(p.job)}
        title={`Interview ${p.number}: ${p.round.name}`}
        icon={<CalendarDays className="size-7 text-accent-text" aria-hidden />}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Link href={`/jobs/${p.job.id}?open=round-${p.round.id}#round-${p.round.id}`} title={`Open the ${p.job.title} job page`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent-text">
              <ArrowLeft className="size-4" aria-hidden />
              {backToJobLabel(p.job.company)}
            </Link>
            <Link href={`${base}/dossier`} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line-2 bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2">
              <BookOpen className="size-4" aria-hidden />
              Read as dossier
            </Link>
            <a href={`${base}/live`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-bold text-on-accent hover:brightness-110">
              <ExternalLink className="size-4" aria-hidden />
              Open live view
            </a>
          </div>
        }
      >
        {p.paused ? (
          <span className="mr-2 align-middle">
            <StatusPill look={PAUSED_LOOK} />
          </span>
        ) : null}
        {whenLine(p)}
        {p.people.length ? ` · with ${peopleLine(p)}` : ""}
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.saved ? <Banner tone="ok">Saved.</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}
      {sp.drafted ? <Banner tone="ok">Thank-you notes drafted. Read them closely before you send them.</Banner> : null}
      {sp.synopsis ? <Banner tone="ok">Debrief filled in from the transcript. Check it, then Save debrief.</Banner> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={p.paused ? "On hold" : p.isPast ? "Took place" : "Starts"} value={p.paused ? "Paused" : countdown(p.today, p.round.date)} detail={p.paused ? `Was ${whenLine(p)}` : whenLine(p)} icon={<Clock />} />
        <MetricCard label="Prep" value={`${prepDone} of ${p.prep.length}`} detail={p.prep.some((s) => s.overdue) ? `${p.prep.filter((s) => s.overdue).length} overdue` : "On track"} icon={<ListChecks />} />
        <MetricCard label="Likely questions" value={p.cards.length} detail={`${withBest} with a best answer`} icon={<Layers />} />
        <MetricCard
          label="Cheat sheet"
          value={sheetSaved ? "Ready" : "Not yet"}
          detail={sheetSaved ? `Saved ${formatDate(sheetSaved.toISOString().slice(0, 10))}` : "Build one from this job"}
          icon={sheetSaved ? <ClipboardList /> : <AlertTriangle />}
        />
      </div>

      {showAfterMetrics ? <AfterMetrics p={p} base={base} cameUp={afterCall?.cameUp ?? 0} myAsked={myAsked} prepared={ask.askedBack.filter((a) => a.prepared).length} timing={timing} use={use} lessons={lessons} /> : null}

      <nav aria-label="Interview phase" className="flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`${base}?tab=${t.id}`}
            aria-current={t.id === tab ? "page" : undefined}
            className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-[3px] px-4 text-sm ${
              t.id === tab ? `${t.p.border} font-extrabold text-ink` : "border-transparent font-semibold text-muted hover:text-ink"
            }`}
          >
            {t.icon}
            {t.label}
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold tracking-wider uppercase ${t.p.chip}`}>{t.p.name}</span>
            {t.id === "live" && (use.used || over) ? (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${use.used ? "bg-people-soft text-people" : "bg-chip text-muted"}`}>{use.used ? "Used" : "Not used"}</span>
            ) : null}
          </Link>
        ))}
      </nav>

      {tab === "before" ? <Before p={p} ask={ask} after={afterCall?.view} view={view} /> : null}
      {tab === "live" && (use.used || over) ? (
        <Banner tone={use.used ? "ok" : "info"}>{liveUseLine(use, over)}</Banner>
      ) : null}
      {tab === "live" ? (
        <LiveCockpit
          onFirstStart={markLiveUsedAction.bind(null, p.job.id, p.round.id)}
          segments={p.runOfShow}
          columns={live.columns}
          stories={live.stories}
          ask={p.askQuestions}
          notes={p.liveNotes}
          saveNotes={saveLiveNotesAction.bind(null, p.job.id, p.round.id)}
          popOutHref={`${base}/live`}
        />
      ) : null}
      {tab === "live" ? (
        <FoldCard
          storageKey="interview-live-builder"
          id="live-builder"
          className="scroll-mt-4"
          title="Build your Live view"
          icon={<LayoutDashboard />}
          actions={<span className="text-sm text-muted">{live.isSuggested ? "Showing the suggested view" : "Showing the view you built"}</span>}
        >
          <LiveBuilder
            key={JSON.stringify(live.layout)}
            blocks={live.blocks}
            layout={live.layout}
            isSuggested={live.isSuggested}
            save={saveLiveLayoutAction.bind(null, p.job.id, p.round.id)}
            reset={resetLiveLayoutAction.bind(null, p.job.id, p.round.id)}
          />
        </FoldCard>
      ) : null}
      {tab === "after" ? (
        <After
          p={p}
          ask={ask}
          hasKey={hasKey}
          thankYouDetails={p.round.thankYou?.length ? noteRecipients(ctx.database.db, p.round.id) : undefined}
          best={bestAnswers(db, p, sp)}
          shows={roundShows(db, p.round.id)}
          after={afterCall?.view}
          view={view}
          lessons={lessons}
          lessonTimes={lessonTimes}
        />
      ) : null}
    </div>
  );
}
