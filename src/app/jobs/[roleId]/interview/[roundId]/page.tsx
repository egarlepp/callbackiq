import type { ComponentProps } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarDays,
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
  MessageSquare,
  Mic,
  NotebookPen,
  Save,
  WandSparkles,
} from "lucide-react";
import Link from "next/link";
import { CopyButton } from "@/components/copy-button";
import { LiveCockpit } from "@/components/interview/live-cockpit";
import type { AfterCallView } from "@/components/interview/question-cards";
import { LiveBuilder } from "@/components/interview/live-builder";
import { PillTabs } from "@/components/pill-tabs";
import { callTiming, compareQuestions, couldHaveAskedFor, liveUse, questionMatchesFor, type CallTiming, type LiveUse } from "@/lib/services/after-call";
import { callLengthPhrase } from "@/lib/jobs/call-length";
import { CARD_SOURCE_LABELS } from "@/lib/services/interview-page";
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
import { Banner, inputClass, MetricCard, PageHeader } from "@/components/ui";
import { aiLastRun, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { backToJobLabel, jobCrumbs } from "@/lib/links";
import { formatDate, formatTime, localIsoDate } from "@/lib/jobs/calendar";
import { countdown } from "@/lib/jobs/prep";
import { totalMinutes } from "@/lib/jobs/run-of-show";
import type { InterviewPage } from "@/lib/services/interview-page";
import { askedBackFor, suggestAskQuestions, unsavedAsks, type AskedBackView } from "@/lib/services/ask-library";
import { DebriefPanel } from "../../debrief-panel";
import { noteRecipients } from "@/lib/services/thank-you-notes";
import { RoundPanel } from "../../round-panel";
import { pathKeeping, type BestAnswerParams } from "@/components/best-answer-panel";
import { getLibraryEntryDetails, listVerifiedFacts } from "@/lib/services/library";
import type { AppDatabase } from "@/lib/db/client";
import {
  attachAskedQuestionAction,
  markLiveUsedAction,
  resetLiveLayoutAction,
  saveLiveLayoutAction,
  scoreLessonsAction,
  readOwnQuestionsAction,
  saveCouldAsksAction,
  saveAskedBackAction,
  saveLiveNotesAction,
} from "./actions";
import { Before, LikelyCard, type AskExtras, type LikelyView } from "./before";
import { interviewPath, liveProps, loadInterview, peopleLine, whenLine } from "./shared";

type Tab = "before" | "live" | "after";
/** Each tab's part of the loop, as the job page's stage focuses it: before the round Prepare, the day of it Practice, after it Prove. */
const TABS: { id: Tab; label: string; icon: React.ReactNode; p: { name: string; chip: string; border: string } }[] = [
  { id: "before", label: "Before the call", icon: <ListChecks className="size-4" aria-hidden />, p: { name: "Prepare", chip: "bg-people-soft text-people", border: "border-people" } },
  { id: "live", label: "Live", icon: <Mic className="size-4" aria-hidden />, p: { name: "Practice", chip: "bg-process-soft text-process", border: "border-process" } },
  { id: "after", label: "After the call", icon: <NotebookPen className="size-4" aria-hidden />, p: { name: "Prove", chip: "bg-product-soft text-product", border: "border-product" } },
];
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

      {tab === "before" ? <Before db={db} hasKey={hasKey} p={p} ask={ask} after={afterCall?.view} view={view} /> : null}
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
