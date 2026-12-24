import Link from "next/link";
import { UpgradeNote } from "@/components/upgrade-note";
import { Lightbulb, Mic, SkipForward, Square } from "lucide-react";
import { notFound } from "next/navigation";
import { endSessionAction, rerecordAction, scoreAction, skipAction } from "../actions";
import { Recorder } from "../recorder";
import { ScoringPanel } from "./scoring-panel";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_HINTS, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { scoreRunKey } from "@/lib/app/run-labels";
import { appConfig, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { runningRun } from "@/lib/services/ai-runs";
import { getLesson } from "@/lib/services/lessons";
import { ensureCurrentAttempt, getAttemptView, getSession, sessionAttempts } from "@/lib/services/practice";
import { getSpeechModelFor, getPracticeTimer, readingVoice } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";

export default async function SessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { sessionId } = await params;
  const { error } = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const session = getSession(db, sessionId);
  if (!session) notFound();
  const done = sessionAttempts(db, sessionId);
  const summary = (
    <SessionSummary
      rows={done}
      footer={
        session.endedAt ? null : (
          <form action={endSessionAction.bind(null, sessionId)}>
            <SubmitButton title="End this practice session" variant="secondary" icon={<Square />} pending="Ending…">
              End session
            </SubmitButton>
          </form>
        )
      }
    />
  );

  if (session.endedAt) {
    return (
      <>
        <PageHeader title="Session ended">
          {METHODOLOGY_LABELS[session.methodology]}
        </PageHeader>
        {summary}
        <ButtonLink title="Start a new practice session" href="/practice" icon={<Mic />}>
          Start another session
        </ButtonLink>
      </>
    );
  }

  const current = ensureCurrentAttempt(db, sessionId);
  if (current.kind === "exhausted") {
    return (
      <>
        <PageHeader title="You've been through every question in this set">
          Start a new session to go round again; questions you scored low on will come up first.
        </PageHeader>
        {summary}
      </>
    );
  }
  const view = getAttemptView(db, current.attemptId);
  if (!view) notFound();
  const config = appConfig();
  const speech = await transcriberStatus(config.speech, getSpeechModelFor(db, "practice"));
  const timer = getPracticeTimer(db);
  const voice = await readingVoice(db, config.dataDir);
  const hasKey = (await claudeStatus()).ready;
  const { attempt, question } = view;
  const scoring = runningRun(db, scoreRunKey(attempt.id));
  const best = view.history.filter((h) => h.methodology === session.methodology).map((h) => h.overallScore ?? 0);

  const focusLesson = session.filters.lessonId ? getLesson(db, session.filters.lessonId) : null;
  return (
    <>
      <PageHeader
        title={question.text}
        eyebrow={`${METHODOLOGY_LABELS[session.methodology]} · question ${done.filter((d) => d.status === "scored").length + 1}`}
      >
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={CATEGORY_TONES[question.category]}>{CATEGORY_LABELS[question.category]}</Chip>
          {question.theme ? <Chip>{question.theme}</Chip> : null}
          {view.askedBy.length ? <span>Asked by {view.askedBy.join(", ")}</span> : null}
          {attempt.attemptNo > 1 ? <span>· attempt {attempt.attemptNo}</span> : null}
          {best.length ? <span>· best so far {Math.max(...best)}</span> : null}
        </span>
      </PageHeader>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {!hasKey ? (
        <Banner tone="warn">
          Scoring needs an AI service.{" "}
          <Link href="/settings" className="font-bold underline">
            Connect one in Settings
          </Link>
          .
        </Banner>
      ) : null}
      {focusLesson ? (
        <p className="mb-4 rounded-lg border border-process/40 bg-process-soft px-4 py-3 text-sm text-ink">
          <Lightbulb className="mr-1.5 inline size-4 align-[-3px] text-process" aria-hidden />
          <span className="font-bold">Keep this lesson in mind:</span> {focusLesson.title}
          {focusLesson.keptWhen ? <span className="block text-xs text-muted">Kept when: {focusLesson.keptWhen}</span> : null}
        </p>
      ) : null}
      {view.context ? (
        <p className="mb-4 text-sm text-muted">
          <span className="font-bold text-ink">In the interview, just before this:</span> {view.context}
        </p>
      ) : null}
      <p className="mb-6 text-sm text-muted">{METHODOLOGY_HINTS[session.methodology]}</p>
      {question.upgrade ? (
        <details className="mb-6">
          <summary className="cursor-pointer text-sm font-bold text-accent-text">Show the answer upgrade for this question</summary>
          <UpgradeNote upgrade={question.upgrade} className="mt-3" />
        </details>
      ) : null}
      {question.tip ? (
        <details className="mb-6 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
          <summary className="cursor-pointer font-bold text-ink">Coaching notes from your playbook</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
            {question.tip.split("\n").map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {scoring ? (
        <ScoringPanel runId={scoring.id} question={question.text} pagePath={`/practice/${sessionId}`} />
      ) : (
        <>
          <Recorder
            warnSeconds={timer.warnSeconds}
            limitSeconds={timer.limitSeconds}
            voice={voice}
            key={attempt.id}
            attemptId={attempt.id}
            questionText={question.text}
            initialTranscript={attempt.transcript}
            initialSource={attempt.transcriptSource}
            hasAudio={attempt.audioFileId !== null}
            transcriberReady={speech.ready}
            canScore={hasKey}
            scoreAction={scoreAction.bind(null, sessionId, attempt.id)}
            rerecordAction={rerecordAction.bind(null, sessionId, attempt.id)}
          />

          <div className="mt-6 flex flex-wrap items-center gap-4">
            <form action={skipAction.bind(null, sessionId, attempt.id)}>
              <SubmitButton title="Move on without answering this question" variant="ghost" icon={<SkipForward />} pending="Skipping…">
                Skip this question
              </SubmitButton>
            </form>
          </div>
        </>
      )}

      <div className="mt-12">{summary}</div>
    </>
  );
}

function SessionSummary({
  rows,
  footer,
}: {
  rows: { id: string; question: string; status: string; overallScore: number | null; attemptNo: number }[];
  footer: React.ReactNode;
}) {
  if (rows.length === 0) return footer ? <div className="mb-6">{footer}</div> : null;
  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-2 text-lg font-bold text-ink">This session</h2>
      <ul className="mb-4 divide-y divide-line text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
            {r.status === "scored" ? (
              <Link href={`/practice/attempts/${r.id}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                {r.question}
              </Link>
            ) : (
              <span className="text-muted">{r.question}</span>
            )}
            <span className="ml-auto">
              {r.status === "scored" ? <Chip tone="process">{`${r.overallScore ?? "?"} / 100`}</Chip> : <Chip>Skipped</Chip>}
            </span>
          </li>
        ))}
      </ul>
      {footer}
    </section>
  );
}
