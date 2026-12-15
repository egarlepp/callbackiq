import {
  Check,
  CircleAlert,
  Circle,
  ClipboardCheck,
  FileUp,
  Gauge,
  ListChecks,
  ListOrdered,
  type LucideIcon,
  Mic,
  MessageSquareText,
  Scale,
  Upload,
  UserRoundCheck,
  Zap,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ButtonLink, CATEGORY_LABELS, METHODOLOGY_LABELS } from "@/components/ui";
import { appConfig, claudeStatus, requireUnlocked, rubrics } from "@/lib/app/server";
import { listQuestions } from "@/lib/services/bank";
import { CALIBRATION_GATE, latestCalibration, listGradable, MIN_GRADED_ANSWERS } from "@/lib/services/grading";
import { lastScoredAnswer, upNext, type PracticeStatus } from "@/lib/services/overview";
import { listFacts } from "@/lib/services/profile";
import { getPickedSpeechModel } from "@/lib/services/settings";
import { listSources } from "@/lib/services/sources";
import { transcriberStatus } from "@/lib/speech/adapter";
import { WatermarkMark } from "@/components/brand-mark";
import { CircuitWire, HERO_TRACES } from "@/components/circuit-wire";
import { InterviewCalendar } from "@/components/interview-calendar";
import { gridRange, localIsoDate, monthParam, parseMonth, relativeDay } from "@/lib/jobs/calendar";
import { refreshCalendarsQuietlyAction, refreshHomeCalendarAction } from "./actions";
import { CalendarAutoRefresh } from "@/components/calendar-auto-refresh";
import { calendarEvents, listJobs, upcomingInterviews } from "@/lib/services/jobs";
import { HomeJobs } from "@/components/home-jobs";
import { jobsRoundProgress } from "@/lib/services/hiring-process";
import { calendarAttentionCount, calendarsStale, possibleInterviewDays } from "@/lib/services/calendar-sync";
import { PAGE_GUTTER } from "@/components/page-gutter";
import { WeekAgenda } from "@/components/week-agenda";
import { homeAgenda } from "@/lib/services/agenda";
import { HomeMetrics, type MetricPanel } from "@/components/home-metrics";
import { MOMENTUM_ASIDE, MomentumPanel } from "@/components/momentum-panel";
import { PipelinePanel, pipelineAside } from "@/components/pipeline-strip";
import { READINESS_ASIDE, ReadinessPanel } from "@/components/readiness-panel";
import { availableViews, defaultView } from "@/lib/services/home-metrics";
import { hasMomentum, momentumSummary } from "@/lib/services/momentum";
import { pipelineSummary } from "@/lib/services/pipeline";
import { readinessSummary } from "@/lib/services/readiness";

export const dynamic = "force-dynamic";

const STATUS_PILL: Record<PracticeStatus, { label: string; className: string }> = {
  new: { label: "New", className: "bg-process-soft text-process" },
  due: { label: "Review", className: "bg-product-soft text-product" },
  practiced: { label: "Practiced", className: "bg-people-soft text-people" },
};

const DOTS = ["bg-navy-2", "bg-steel", "bg-[#5D7A9C]"];

function ScoreRing({ score }: { score: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * c;
  return (
    <svg width="84" height="84" viewBox="0 0 84 84" role="img" aria-label={`Score ${score} of 100`} className="shrink-0">
      <circle cx="42" cy="42" r={r} fill="none" stroke="var(--line)" strokeWidth="8" />
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="8"
        strokeDasharray={`${filled} ${c}`}
        strokeLinecap="round"
        transform="rotate(-90 42 42)"
      />
      <text x="42" y="49" textAnchor="middle" fontSize="22" fontWeight="800" fill="var(--ink)">
        {score}
      </text>
    </svg>
  );
}

type SetupState = "done" | "todo" | "warn";

function SetupItem({ state, children }: { state: SetupState; children: ReactNode }) {
  const icon =
    state === "done" ? (
      <Check className="size-4 text-people" aria-label="Done" />
    ) : state === "warn" ? (
      <CircleAlert className="size-4 text-product" aria-label="Needs attention" />
    ) : (
      <Circle className="size-4 text-muted" aria-label="Not yet" />
    );
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5">{icon}</span>
      <span>{children}</span>
    </li>
  );
}

/** A Home card heading with its icon on the left, as on the job page cards. */
function CardHeading({ icon: Icon, children, className }: { icon: LucideIcon; children: ReactNode; className: string }) {
  return (
    <h2 className={`flex items-center gap-2 font-bold ${className}`}>
      <Icon className="size-5 shrink-0 text-accent-text" aria-hidden />
      {children}
    </h2>
  );
}

function LoopCard({ title, body, href, icon: Icon }: { title: string; body: string; href: string; icon: LucideIcon }) {
  return (
    <Link href={href} className="block rounded-lg bg-surface px-4 py-3.5 hover:ring-2 hover:ring-line-2">
      <div className="flex items-center gap-2 font-bold text-ink">
        <Icon className="size-4 shrink-0 text-accent-text" aria-hidden />
        {title}
      </div>
      <div className="mt-1 text-sm">{body}</div>
    </Link>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ month?: string; calError?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const config = appConfig();
  const claude = await claudeStatus();
  const { db } = ctx.database;
  const speech = await transcriberStatus(config.speech, getPickedSpeechModel(db));
  const now = new Date();
  const todayIso = localIsoDate(now);
  const month = parseMonth(sp.month, todayIso);
  const visible = gridRange(month);
  const monthEvents = calendarEvents(db, visible.from, visible.to);
  const upcoming = upcomingInterviews(db, todayIso, 3);
  const invites = {
    connected: (await ctx.calendars.list()).length > 0,
    changed: calendarAttentionCount(db),
    possible: await possibleInterviewDays(ctx, visible.from, visible.to),
  };
  const nextInterview = upcoming[0];
  const jobs = listJobs(db, todayIso);
  const roundProgressByJob = jobsRoundProgress(db, jobs.filter((j) => j.stage !== "closed").map((j) => j.id), todayIso);
  const agenda = homeAgenda(db, now);
  const pipeline = pipelineSummary(db, todayIso);
  const readiness = readinessSummary(db, todayIso, now);
  const momentum = momentumSummary(db, now);
  const metricsAvailability = {
    nextInterviewInDays: readiness.interviews[0]?.inDays ?? null,
    hasJobs: pipeline.total > 0,
    hasMomentum: hasMomentum(momentum),
  };
  const metricPanels: MetricPanel[] = availableViews(metricsAvailability).map((view) =>
    view === "readiness"
      ? { view, aside: READINESS_ASIDE, panel: <ReadinessPanel readiness={readiness} today={todayIso} /> }
      : view === "pipeline"
        ? { view, aside: pipelineAside(pipeline), panel: <PipelinePanel pipeline={pipeline} /> }
        : { view, aside: MOMENTUM_ASIDE, panel: <MomentumPanel momentum={momentum} /> },
  );
  const firstMetricView = defaultView(metricsAvailability);

  const sources = listSources(db);
  const waiting = sources.filter((s) => s.status === "parsed").length;
  const bank = listQuestions(db);
  const next = upNext(db, 3, now);
  const neverPracticed = next.filter((q) => q.progress.status === "new").length;
  const due = next.filter((q) => q.progress.status === "due").length;
  const gradable = listGradable(db);
  const graded = gradable.filter((g) => g.grades !== null).length;
  const calibration = latestCalibration(db);
  const facts = listFacts(db);
  const verifiedFacts = facts.filter((f) => f.verified).length;
  const hasLinkedIn = listSources(db, ["linkedin"]).length > 0;
  const last = lastScoredAnswer(db);
  const dimName = (key: string | undefined) => {
    if (!key || !last?.rubricId) return key;
    return rubrics().find((r) => r.id === last.rubricId)?.dimensions.find((d) => d.key === key)?.name ?? key;
  };
  const curveballs = bank.filter((q) => q.category === "curveball").length;
  const today = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  // Only the setup steps still to do; the card disappears once there are none. The Guide keeps the full list.
  const setup: { key: string; state: SetupState; content: ReactNode }[] = [
    { key: "vault", state: "done", content: `Vault created, auto-lock ${Math.round(config.idleLockMs / 60_000)} min` },
    {
      key: "claude",
      state: claude.keySource ? "done" : "warn",
      content: (
        <>
          Claude API key missing.{" "}
          <Link href="/settings" className="font-bold text-accent-text underline">
            Add it
          </Link>
        </>
      ),
    },
    {
      key: "sources",
      state: sources.length ? (waiting ? "warn" : "done") : "todo",
      content: sources.length ? (
        <Link href="/sources" className="underline">
          {waiting} {waiting === 1 ? "source" : "sources"} waiting for question review
        </Link>
      ) : (
        <Link href="/import" className="underline">
          Import a transcript or notes
        </Link>
      ),
    },
    {
      key: "facts",
      state: facts.length && verifiedFacts === facts.length ? "done" : facts.length ? "warn" : "todo",
      content: (
        <Link href="/profile" className="underline">
          {facts.length ? `CV facts: ${verifiedFacts} of ${facts.length} verified` : "Upload your CV and verify its facts"}
        </Link>
      ),
    },
    {
      key: "speech",
      state: speech.ready ? "done" : "todo",
      content: (
        <Link href="/settings/speech" className="underline">
          Pick a speech model (now using browser captions)
        </Link>
      ),
    },
    ...(calibration && !calibration.passed
      ? [
          {
            key: "calibration",
            state: "warn" as const,
            content: `Agreement check: ${Math.round(calibration.answerAgreement * 100)}% within one point (gate ${Math.round(CALIBRATION_GATE * 100)}%)`,
          },
        ]
      : []),
  ];
  const setupLeft = setup.filter((item) => item.state !== "done");

  return (
    <>
      <section className="relative overflow-hidden bg-navy text-[#C9D6E3]">
        <CircuitWire width={420} height={300} traces={HERO_TRACES} className="top-0 right-0 hidden md:block" />
        {/* Faint brand mark, turned left and cut off by the banner's bottom-right corner, under the calendar card. */}
        <WatermarkMark className="-right-24 -bottom-28 size-[380px] text-white opacity-[0.06]" />
        <div className={`relative pt-12 pb-9 ${PAGE_GUTTER}`}>
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_620px]">
            <div className="min-w-0">
              <div className="text-[13px] font-bold tracking-[0.14em] text-teal uppercase">
                {today} ·{" "}
                {nextInterview
                  ? `Next interview: ${nextInterview.company ?? nextInterview.title}, ${relativeDay(todayIso, nextInterview.date).toLowerCase()}`
                  : "Ready for your next callback?"}
              </div>
              <h1 className="mt-3.5 max-w-3xl text-4xl leading-tight font-extrabold tracking-tight text-white sm:text-[46px]">
                Practice the answers <span className="text-teal">that win.</span>
              </h1>
              {/* No max width: the line uses the whole left column (the grid stops it at the calendar),
                  so it stays on one line when there is room and wraps to at most two when the window narrows. */}
              <p
                className={`mt-3.5 text-[17px] leading-relaxed ${next[0] ? "line-clamp-2" : "max-w-2xl"}`}
                title={next[0] ? next[0].text : undefined}
              >
                {next[0] ? (
                  <>Up next: “{next[0].text}”</>
                ) : (
                  <>Import an interview transcript or your notes, and CallbackIQ pulls out every question you were asked.</>
                )}
              </p>
              <div className="mt-6 flex flex-wrap gap-2.5">
                <ButtonLink title="Go to Practice out loud" href="/practice" icon={<Mic />} className="!bg-teal !text-navy">
                  Start practicing
                </ButtonLink>
                <Link
                  href="/import"
                  className="inline-flex min-h-11 items-center gap-2 rounded-md border border-navy-trace px-4 text-sm font-semibold text-white hover:bg-navy-line"
                >
                  <Upload className="size-4" aria-hidden />
                  Import a transcript
                </Link>
                <Link
                  href="/questions"
                  className="inline-flex min-h-11 items-center gap-2 rounded-md border border-navy-trace px-4 text-sm font-semibold text-white hover:bg-navy-line"
                >
                  <ListChecks className="size-4" aria-hidden />
                  Question bank
                </Link>
              </div>
              <WeekAgenda agenda={agenda} />
            </div>
            <InterviewCalendar
              month={month}
              today={todayIso}
              events={monthEvents}
              upcoming={upcoming}
              invites={invites}
              refresh={refreshHomeCalendarAction.bind(null, monthParam(month))}
              refreshFailed={Number(sp.calError) || 0}
            />
            {(await calendarsStale(ctx, now)) ? <CalendarAutoRefresh action={refreshCalendarsQuietlyAction} /> : null}
          </div>
          {firstMetricView ? <HomeMetrics panels={metricPanels} initial={firstMetricView} today={todayIso} /> : null}
        </div>
      </section>

      <div className={`pt-9 pb-14 ${PAGE_GUTTER}`}>
        <HomeJobs jobs={jobs} today={todayIso} progress={roundProgressByJob} />
        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <section className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5.5 py-4.5">
              <CardHeading icon={ListOrdered} className="text-[19px]">Up next in practice</CardHeading>
              <span className="text-[13px]">
                {METHODOLOGY_LABELS.classic} · {METHODOLOGY_LABELS.demo}
              </span>
            </div>
            {next.length ? (
              <ol>
                {next.map((q, i) => (
                  <li key={q.id} className="flex items-center gap-4 px-5.5 py-4">
                    <span className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-extrabold text-white dark:border dark:border-navy-trace ${DOTS[i]}`}>
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink">{q.text}</div>
                      <div className="mt-0.5 text-[13px]">
                        {CATEGORY_LABELS[q.category]}
                        {q.askedBy.length ? ` · ${q.askedBy.join(", ")}` : ""}
                        {q.progress.lastScore !== null ? ` · last score ${q.progress.lastScore}` : " · never practiced"}
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-bold ${STATUS_PILL[q.progress.status].className}`}>
                      {STATUS_PILL[q.progress.status].label}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-5.5 py-6 text-sm">
                No questions yet. <Link href="/import" className="font-bold text-accent-text underline">Import a transcript</Link> to fill your bank.
              </p>
            )}
            <div className="bg-steel px-3 py-3 text-center text-sm font-bold text-white">Unpracticed, low-scoring and due questions come up first</div>
          </section>

          <div className="flex flex-col gap-4">
            <section className="rounded-xl border border-line bg-surface p-5">
              <CardHeading icon={Gauge} className="mb-3 text-[17px]">Last answer</CardHeading>
              {last ? (
                <div className="flex items-center gap-4">
                  <ScoreRing score={last.score} />
                  <div className="min-w-0">
                    <div className="font-bold text-ink">{last.questionText}</div>
                    <div className="mt-0.5 mb-1.5 text-[13px]">
                      {METHODOLOGY_LABELS[last.methodology]}
                      {last.best ? ` · ${dimName(last.best.key)} ${last.best.score}/5` : ""}
                    </div>
                    <Link href={`/practice/attempts/${last.attemptId}`} className="text-sm font-bold text-accent-text underline">
                      See feedback
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="text-sm">Your first scored answer shows up here.</p>
              )}
            </section>
            {setupLeft.length ? (
              <section className="rounded-xl border border-line bg-surface p-5">
                <CardHeading icon={ClipboardCheck} className="mb-1 text-[17px]">
                  Setup
                </CardHeading>
                <p className="mb-3 text-[13px] text-muted">
                  {setupLeft.length} {setupLeft.length === 1 ? "step" : "steps"} left. Finished steps drop off; the card goes once setup is done.
                </p>
                <ul className="flex flex-col gap-2.5 text-sm">
                  {setupLeft.map((item) => (
                    <SetupItem key={item.key} state={item.state}>
                      {item.content}
                    </SetupItem>
                  ))}
                </ul>
                <Link href="/guide" className="mt-4 inline-block text-sm font-bold text-accent-text underline">
                  Open the setup and usage guide
                </Link>
              </section>
            ) : null}
          </div>
        </div>

        <section className="mt-9">
          <div className="text-[13px] font-bold tracking-[0.14em] text-accent-text uppercase">The loop</div>
          <h2 className="mt-2 mb-5 text-3xl font-extrabold">
            Prepare<span className="text-accent">.</span> Practice<span className="text-accent">.</span> Prove<span className="text-accent">.</span>
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl bg-people-soft p-4.5">
              <div className="mb-3 text-sm font-extrabold tracking-widest text-people">PREPARE</div>
              <div className="flex flex-col gap-2.5">
                <LoopCard
                  icon={UserRoundCheck}
                  href={hasLinkedIn ? "/profile" : "/profile#linkedin"}
                  title={hasLinkedIn ? "Check your profile facts" : "Add your LinkedIn export"}
                  body={facts.length ? `${verifiedFacts} of ${facts.length} facts verified so far.` : "Suggested answers only cite facts you verify."}
                />
                <LoopCard icon={FileUp} href="/import" title="Import your next interview" body="A transcript or your notes, as text, Markdown, Word or PDF." />
              </div>
            </div>
            <div className="rounded-xl bg-process-soft p-4.5">
              <div className="mb-3 text-sm font-extrabold tracking-widest text-process">PRACTICE</div>
              <div className="flex flex-col gap-2.5">
                <LoopCard
                  icon={Mic}
                  href="/practice"
                  title={next.length ? `${next.length} questions up next` : "Nothing to practice yet"}
                  body={next.length ? `${neverPracticed} never practiced, ${due} due for review.` : "Import a transcript first."}
                />
                <LoopCard
                  icon={Zap}
                  href="/practice"
                  title="Curveball warm-up"
                  body={curveballs ? `${curveballs} estimation and curveball ${curveballs === 1 ? "question" : "questions"} in your bank.` : "No curveball questions in your bank yet."}
                />
              </div>
            </div>
            <div className="rounded-xl bg-product-soft p-4.5">
              <div className="mb-3 text-sm font-extrabold tracking-widest text-product">PROVE</div>
              <div className="flex flex-col gap-2.5">
                <LoopCard
                  icon={Scale}
                  href="/grading"
                  title={graded >= MIN_GRADED_ANSWERS ? "Run the agreement check" : `Grade ${MIN_GRADED_ANSWERS - graded} more answers`}
                  body={graded >= MIN_GRADED_ANSWERS ? "See how closely the scorer matches your grades." : "Unlocks the agreement check."}
                />
                <LoopCard
                  icon={MessageSquareText}
                  href={last ? `/practice/attempts/${last.attemptId}` : "/practice"}
                  title={last ? "Review your last feedback" : "Score your first answer"}
                  body={last ? `“${last.questionText.length > 60 ? `${last.questionText.slice(0, 57)}…` : last.questionText}” scored ${last.score}.` : "Answer one question out loud."}
                />
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
