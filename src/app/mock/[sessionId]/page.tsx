import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Award, Hand, CornerDownRight, Flag, Gauge, ListChecks, MessageSquareWarning, Pause, Presentation, RefreshCw, SkipForward, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { finishMockAction, rerecordMockAction, skipMockAction, submitMockAnswerAction } from "../actions";
import { Recorder } from "@/app/practice/recorder";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Card,
  CATEGORY_LABELS,
  CATEGORY_TONES,
  Chip,
  CornerIcon,
  METHODOLOGY_HINTS,
  MetricCard,
  METHODOLOGY_LABELS,
  PageHeader,
  SectionLabel,
  } from "@/components/ui";
import { appConfig, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { getAttemptView } from "@/lib/services/practice";
import { cutInPlan, deliverySummary, ensureMockTurn, followUpChain, getMock, upcomingQuestion, type ConversationTurn, type MockView } from "@/lib/services/mock";
import { thanksLine } from "@/lib/services/mock-style";
import { partOfQuestion, partTimes } from "@/lib/services/mock-round";
import { runningRun } from "@/lib/services/ai-runs";
import { getSpeechModelFor, getPracticeTimer, readingVoice } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";

export default async function MockSessionPage({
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
  const mock = getMock(db, sessionId);
  if (!mock) notFound();
  const hasKey = (await claudeStatus()).ready;
  const jobLabel = mock.role ? (mock.role.company ? `${mock.role.title} at ${mock.role.company}` : mock.role.title) : "Any role";
  const round = mock.plan.round ?? null;
  const forLabel = round ? `${jobLabel} · ${round.name}` : jobLabel;

  if (mock.debrief || mock.endedAt) return <Debrief mock={mock} error={error ?? null} hasKey={hasKey} forLabel={forLabel} />;

  // Asking for the next turn would add a question to an interview that is already being scored.
  if (runningRun(db, `mock-debrief:${sessionId}`)) {
    return (
      <>
        <PageHeader title="Writing your debrief" eyebrow={forLabel}>
          Every answer is being scored, then the debrief reads the whole conversation. This takes a few minutes and carries on if you leave the page.
        </PageHeader>
        <Transcript turns={mock.turns.filter((t) => t.status !== "pending")} />
      </>
    );
  }

  const turn = ensureMockTurn(db, sessionId);
  const finishForm = (label: string, variant: "primary" | "secondary") => (
    <form action={finishMockAction.bind(null, sessionId)}>
      <SubmitButton title="Score every answer and write the debrief (uses your AI service)" icon={<Flag />} variant={variant} disabled={!hasKey} pending="Scoring every answer and writing the debrief… (a few minutes)">
        {label}
      </SubmitButton>
    </form>
  );

  if (turn.kind === "finished") {
    return (
      <>
        <PageHeader title="That's the end of the interview" eyebrow={`${forLabel}`}>
          Every answer is scored against its rubric, then the debrief reads the whole conversation. This takes a few minutes.
        </PageHeader>
        {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
        {!hasKey ? (
          <Banner tone="warn">
            The debrief needs an AI service. <Link href="/settings" className="font-bold underline">Connect one in Settings</Link>, then come back.
          </Banner>
        ) : null}
        <div className="mb-10">{finishForm("Score my answers and debrief me", "primary")}</div>
        <Transcript turns={mock.turns} />
      </>
    );
  }

  const view = getAttemptView(db, turn.attemptId);
  if (!view) notFound();
  const { attempt, question } = view;
  const isFollowUp = attempt.followUpOfAttemptId !== null;
  const mainsAsked = mock.turns.filter((t) => !t.isFollowUp && t.status !== "pending").length;
  const position = isFollowUp ? mainsAsked : mainsAsked + 1;
  const config = appConfig();
  const speech = await transcriberStatus(config.speech, getSpeechModelFor(db, "practice"));
  const timer = getPracticeTimer(db);
  // A follow-up sits in the part of the answer it probes, on the usual clock.
  const parentQuestion = isFollowUp ? mock.turns.find((t) => t.attemptId === attempt.followUpOfAttemptId)?.questionId : undefined;
  const where = round ? partOfQuestion(mock.plan, parentQuestion ?? question.id) : null;
  const budget = !isFollowUp ? (where?.budgetSeconds ?? null) : null;
  const limitSeconds = budget ?? timer.limitSeconds;
  const warnSeconds = budget ? Math.round(budget * 0.8) : timer.warnSeconds;
  const pressure = mock.plan.pressure ?? "standard";
  const voice = await readingVoice(db, config.dataDir);
  const cutIn = hasKey ? cutInPlan(db, attempt.id, limitSeconds) : null;
  const next = upcomingQuestion(db, sessionId);
  const cutOff = mock.plan.cutIns?.find((c) => c.used && c.attemptId === attempt.followUpOfAttemptId && c.line === question.text);
  const onTopic = isFollowUp ? mock.turns.filter((t) => t.followUpOf === attempt.followUpOfAttemptId).length : 0;
  const mayFollowUp = hasKey && mock.plan.maxFollowUps > 0 && onTopic < followUpChain(pressure);
  const thanks = thanksLine(mock.turns.length);
  const isPrompt = round?.promptIds.includes(question.id) ?? false;

  return (
    <>
      <PageHeader
        title={question.text}
        eyebrow={`${forLabel} · ${round ? "turn" : "question"} ${Math.min(position, mock.plannedQuestions)} of ${mock.plannedQuestions}`}
      >
        <span className="flex flex-wrap items-center gap-2">
          {isFollowUp ? (
            <Chip tone="product">{cutOff ? "Interrupted" : pressure === "standard" ? "Follow-up" : "Pushback"}</Chip>
          ) : isPrompt ? (
            <Chip tone="process">{where?.part.name ?? "Your turn"}</Chip>
          ) : (
            <Chip tone={CATEGORY_TONES[question.category]}>{CATEGORY_LABELS[question.category]}</Chip>
          )}
          <span>{METHODOLOGY_LABELS[mock.methodology]}</span>
        </span>
      </PageHeader>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {round && where ? <RoundParts parts={round.parts} current={where.index} /> : <ProgressDots planned={mock.plannedQuestions} done={mainsAsked} />}
      <p className="mb-6 text-sm text-muted">
        {isFollowUp
          ? cutOff
            ? "The interviewer cut in. Answer what they asked, in a sentence or two, before adding anything."
            : pressure === "standard"
              ? "The interviewer is probing your last answer. Keep it short and specific."
              : "The interviewer is pushing back. Stay calm, give the specific they are after, then stop."
          : isPrompt && question.category === "closing"
            ? "Ask what you would ask in the room. Say your questions out loud; the debrief reads them."
            : isPrompt
              ? `Speak to this part as you would in the room${budget ? `: about ${Math.round(budget / 60)} ${Math.round(budget / 60) === 1 ? "minute" : "minutes"}` : ""}. It is not scored against a question rubric; the debrief reads it.`
              : budget
                ? `About ${budget >= 120 ? `${Math.round(budget / 60)} minutes` : `${budget} seconds`} for this answer, from the round's agenda. ${METHODOLOGY_HINTS[mock.methodology]}`
                : METHODOLOGY_HINTS[mock.methodology]}
      </p>

      <Recorder
        warnSeconds={warnSeconds}
        limitSeconds={limitSeconds}
        voice={voice}
        interview={{
          upcoming: [thanks, ...(cutIn ? [cutIn.time.line] : []), ...(next ? [next] : [])],
          thanks,
          keepMoving: pressure !== "standard",
          cutIn: cutIn ? { checkUrl: `/api/mock/attempts/${attempt.id}/interrupt`, ...cutIn } : null,
        }}
        key={attempt.id}
        attemptId={attempt.id}
        questionText={question.text}
        initialTranscript={attempt.transcript}
        initialSource={attempt.transcriptSource}
        hasAudio={attempt.audioFileId !== null}
        transcriberReady={speech.ready}
        canScore
        needsClaude={false}
        submitLabel="Save and continue"
        submitPending={mayFollowUp ? "Saving… the interviewer is thinking" : "Saving…"}
        submitIcon={<ArrowRight />}
        scoreAction={submitMockAnswerAction.bind(null, sessionId, attempt.id)}
        rerecordAction={rerecordMockAction.bind(null, sessionId, attempt.id)}
      />

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <form action={skipMockAction.bind(null, sessionId, attempt.id)}>
          <SubmitButton title="Move on without answering this question" variant="ghost" icon={<SkipForward />} pending="Skipping…">
            Skip this question
          </SubmitButton>
        </form>
        {mainsAsked > 0 ? finishForm("End early and debrief", "secondary") : null}
      </div>
    </>
  );
}

/** The round's parts, the current one picked out. */
function RoundParts({ parts, current }: { parts: readonly { name: string; minutes: number | null }[]; current: number }) {
  return (
    <ol aria-label={`Part ${current + 1} of ${parts.length}`} className="mb-4 flex flex-wrap gap-1.5">
      {parts.map((p, i) => (
        <li
          key={`${p.name}-${i}`}
          aria-current={i === current ? "step" : undefined}
          className={`rounded-full px-3 py-1 text-xs font-bold ${
            i < current ? "bg-surface-2 text-muted" : i === current ? "bg-teal text-navy" : "border border-line-2 text-muted"
          }`}
        >
          {i + 1}. {p.name}
          {p.minutes ? <span className="font-normal"> · {p.minutes} min</span> : null}
        </li>
      ))}
    </ol>
  );
}

function ProgressDots({ planned, done }: { planned: number; done: number }) {
  return (
    <ol aria-label={`${done} of ${planned} questions done`} className="mb-4 flex gap-1.5">
      {Array.from({ length: planned }, (_, i) => (
        <li key={i} className={`h-1.5 w-10 rounded-full ${i < done ? "bg-accent" : i === done ? "bg-teal" : "bg-line-2"}`} />
      ))}
    </ol>
  );
}

const SHOWN_LABELS = { strong: "Shown", partial: "Partly shown", missing: "Not shown" } as const;
const SHOWN_TONES = { strong: "people", partial: "product", missing: "danger" } as const;

function Debrief({ mock, error, hasKey, forLabel }: { mock: MockView; error: string | null; hasKey: boolean; forLabel: string }) {
  const d = mock.debrief;
  const delivery = deliverySummary(mock.turns);
  const uncalibrated = mock.turns.some((t) => t.calibrated === false);
  const aliasOf = new Map(mock.turns.map((t, i) => [t.attemptId, i + 1]));
  const pausesMeasured = delivery.longPausesPerAnswer !== null;

  return (
    <>
      <PageHeader title="Debrief" eyebrow={`${forLabel} · ${METHODOLOGY_LABELS[mock.methodology]}`}>
        {d?.model ? `Written by ${d.model}.` : null}
      </PageHeader>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {d && d.unscored.length ? (
        <Banner tone="warn">
          <span className="flex flex-wrap items-center gap-3">
            {d.unscored.length === 1 ? "One answer" : `${d.unscored.length} answers`} could not be scored, so the debrief left them out.
            <form action={finishMockAction.bind(null, mock.id)}>
              <SubmitButton title="Answer this question again" variant="secondary" icon={<RefreshCw />} disabled={!hasKey} pending="Scoring…">Try again</SubmitButton>
            </form>
          </span>
        </Banner>
      ) : null}
      {!d ? <Banner tone="info">This interview ended without a debrief.</Banner> : null}

      {d ? (
        <section className="mb-8 grid gap-6 lg:grid-cols-[220px_1fr]">
          <div className="relative overflow-hidden rounded-xl border border-line bg-surface p-6 text-center [&>*:not([aria-hidden])]:relative">
            <CornerIcon icon={<Award />} big />
            <SectionLabel>Overall</SectionLabel>
            <div className="text-5xl font-extrabold text-ink">{d.overall ?? "–"}</div>
            <div className="text-sm text-muted">out of 100, mean of answers</div>
            {uncalibrated ? (
              <div className="mt-3">
                <Chip tone="product">Uncalibrated</Chip>
                <p className="mt-1 text-xs text-muted">No agreement check has passed for this rubric and model yet.</p>
              </div>
            ) : null}
          </div>
          <Card title="How it would land">
            <p className="text-sm leading-relaxed">{d.impression}</p>
          </Card>
        </section>
      ) : null}

      {d ? (
        <section className="mb-8 grid gap-6 md:grid-cols-2">
          <Card title="Fix next time">
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              {d.fixes.map((f) => <li key={f}>{f}</li>)}
            </ol>
          </Card>
          <Card title="Keep doing">
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {d.strengths.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </Card>
        </section>
      ) : null}

      {d?.underPressure ? (
        <section className="mb-8">
          <Card title="Under pressure" icon={<Hand />}>
            <p className="text-sm leading-relaxed">{d.underPressure}</p>
          </Card>
        </section>
      ) : null}
      {mock.plan.slowReplies ? (
        <Banner tone="info">
          The AI took too long to follow up on {mock.plan.slowReplies === 1 ? "one answer" : `${mock.plan.slowReplies} answers`}, so the interview moved on.
          A faster model for mock follow-ups helps: <Link href="/settings" className="font-bold underline">Settings, AI models</Link>.
        </Banner>
      ) : null}

      {d && d.competencies.length ? (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-bold text-ink">{mock.plan.round ? "What this round judges" : "Competencies"}</h2>
          <SortableTable
            id="comp"
            caption={mock.plan.round ? "What this round judges, in this mock" : "Competencies in this interview"}
            columns={[
              { key: "name", label: mock.plan.round ? "They judge" : "Competency", tdClassName: "font-bold text-ink" },
              { key: "shown", label: "In this interview" },
              { key: "answers", label: "Answers" },
              { key: "note", label: "Note", tdClassName: "text-muted" },
            ]}
            rows={d.competencies.map((c) => ({
              key: c.name,
              sort: { name: c.name, shown: ["strong", "partial", "missing"].indexOf(c.shown), answers: c.attemptIds.length || null, note: c.note || null },
              cells: {
                name: c.name,
                shown: <Chip tone={SHOWN_TONES[c.shown]}>{SHOWN_LABELS[c.shown]}</Chip>,
                answers: c.attemptIds.map((id) => `A${aliasOf.get(id) ?? "?"}`).join(", ") || "–",
                note: c.note,
              },
            }))}
          />
        </section>
      ) : null}

      {mock.plan.round ? <PartTimesTable mock={mock} /> : null}

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-bold text-ink">Delivery</h2>
        {delivery.spokenAnswers === 0 ? (
          <p className="text-sm text-muted">No spoken answers with timings, so there are no delivery figures.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat label="Speaking time" icon={<Timer />} value={delivery.totalSeconds !== null ? `${Math.floor(delivery.totalSeconds / 60)}:${String(delivery.totalSeconds % 60).padStart(2, "0")}` : "–"} />
              <Stat label="Words per minute" icon={<Gauge />} value={delivery.wordsPerMinute ?? "–"} />
              <Stat label="Fillers per minute" icon={<MessageSquareWarning />} value={delivery.fillersPerMinute ?? "not counted"} />
              <Stat label="Long pauses per answer" icon={<Pause />} value={pausesMeasured ? delivery.longPausesPerAnswer ?? "–" : "not measured"} />
            </div>
            <p className="mt-2 text-xs text-muted">
              From {delivery.spokenAnswers} spoken {delivery.spokenAnswers === 1 ? "answer" : "answers"}
              {delivery.transcribers.length ? `, transcribed by ${delivery.transcribers.join(", ")}` : ""}. Parakeet times every
              word; Whisper only times sentences, so it counts pauses between sentences; Qwen3-ASR gives no timings, so pauses
              are not measured. Every model undercounts fillers.
            </p>
          </>
        )}
      </section>

      <Transcript turns={mock.turns} links />

      <div className="mt-8">
        {mock.plan.round && mock.role ? (
          <ButtonLink
            title="Back to this round on the job page, to run it again or change what it asks"
            href={`/jobs/${encodeURIComponent(mock.role.id)}?step=${encodeURIComponent(mock.plan.round.stepId)}&req=${encodeURIComponent(mock.plan.round.stepId)}&sec=questions#step-${mock.plan.round.stepId}`}
            icon={<Presentation />}
          >
            Back to the round
          </ButtonLink>
        ) : (
          <ButtonLink title="Start a new mock interview" href="/mock" icon={<Presentation />}>Start another mock interview</ButtonLink>
        )}
      </div>
    </>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Time spoken in each part of the round against the minutes its agenda gives it. */
function PartTimesTable({ mock }: { mock: MockView }) {
  const rows = partTimes(mock.plan, mock.turns);
  if (!rows.length) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-ink">
        <ListChecks className="size-5 text-accent-text" aria-hidden />
        Time per part
      </h2>
      <SortableTable
        id="parts"
        caption="Time spoken per part of the round"
        columns={[
          { key: "part", label: "Part", tdClassName: "font-bold text-ink" },
          { key: "planned", label: "Planned" },
          { key: "spoken", label: "You spoke" },
          { key: "answered", label: "Answered" },
        ]}
        rows={rows.map((r, i) => {
          const over = r.minutes && r.spokenSeconds !== null ? r.spokenSeconds > r.minutes * 60 * 1.15 : false;
          return {
            key: `${r.name}-${i}`,
            sort: { part: i, planned: r.minutes, spoken: r.spokenSeconds, answered: r.answered },
            cells: {
              part: `${i + 1}. ${r.name}`,
              planned: r.minutes ? `${r.minutes} min` : "–",
              spoken: r.spokenSeconds === null ? <span className="text-muted">not timed</span> : over ? <Chip tone="danger">{`${clock(r.spokenSeconds)} (over)`}</Chip> : clock(r.spokenSeconds),
              answered: `${r.answered} of ${r.turns}`,
            },
          };
        })}
      />
      <p className="mt-2 text-xs text-muted">
        Speaking time only, follow-ups counted in the part they probe. The interviewer&apos;s own talking takes part of each
        part&apos;s minutes in the real round, so running close to the planned time means running long.
      </p>
    </section>
  );
}

function Stat({ label, value, icon }: { label: string; value: string | number; icon: ReactNode }) {
  return <MetricCard label={label} value={value} icon={icon} />;
}

function Transcript({ turns, links = false }: { turns: readonly ConversationTurn[]; links?: boolean }) {
  if (turns.length === 0) return null;
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-ink">The conversation</h2>
      <ol className="space-y-3">
        {turns.map((t, i) => (
          <li key={t.attemptId} className={`rounded-xl border border-line bg-surface p-4 ${t.isFollowUp ? "ml-8" : ""}`}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-bold text-muted">A{i + 1}</span>
              {t.isFollowUp ? <CornerDownRight className="size-4 text-muted" aria-label="Follow-up" /> : null}
              {links && t.status === "scored" ? (
                <Link href={`/practice/attempts/${t.attemptId}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                  {t.question}
                </Link>
              ) : (
                <span className="font-semibold text-ink">{t.question}</span>
              )}
              {t.cutShort ? <Chip tone="product">{t.cutShort === "time" ? "Ran over, cut off" : "Cut short"}</Chip> : null}
              <span className="ml-auto">
                {t.status === "scored" ? (
                  <Chip tone="process">{`${t.overallScore ?? "?"} / 100`}</Chip>
                ) : t.status === "skipped" ? (
                  <Chip>Skipped</Chip>
                ) : t.status === "answered" ? (
                  <Chip>Answered</Chip>
                ) : null}
              </span>
            </div>
            {t.transcript && t.status !== "skipped" ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-bold text-accent-text">Your answer</summary>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{t.transcript}</p>
              </details>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
