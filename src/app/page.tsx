import {
  CalendarPlus,
  CalendarSearch,
  Check,
  CircleAlert,
  Circle,
  ClipboardCheck,
  type LucideIcon,
  Mic,
  Upload,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { IconLink } from "@/components/icon-link";
import { appConfig, claudeStatus, requireUnlocked, rubrics } from "@/lib/app/server";
import { CALIBRATION_GATE, latestCalibration } from "@/lib/services/grading";
import { HomeCrossLoop } from "@/components/home-cross-loop";
import { dueAcrossJobs } from "@/lib/services/home-due";
import { crossLoop, generalLoop, jobLoops, loopBase } from "@/lib/services/job-loops";
import { lastAnswerCard } from "@/lib/services/last-answer";
import { hasEnded, roundEnds } from "@/lib/services/finished-interviews";
import { listFacts } from "@/lib/services/profile";
import { getSpeechModelFor } from "@/lib/services/settings";
import { listSources } from "@/lib/services/sources";
import { transcriberStatus } from "@/lib/speech/adapter";
import { WatermarkMark } from "@/components/brand-mark";
import { CircuitWire, HERO_TRACES } from "@/components/circuit-wire";
import { InterviewCalendar } from "@/components/interview-calendar";
import { gridRange, isValidIsoDate, localIsoDate, monthParam, parseMonth, relativeDay } from "@/lib/jobs/calendar";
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
import { META as METRIC_META } from "@/components/metric-meta";
import { MetricsDisclosure } from "@/components/metrics-disclosure";
import { MOMENTUM_ASIDE, MomentumPanel } from "@/components/momentum-panel";
import { PipelinePanel, pipelineAside } from "@/components/pipeline-strip";
import { READINESS_ASIDE, ReadinessPanel } from "@/components/readiness-panel";
import { availableViews, defaultView, METRICS_OPEN_COOKIE, momentumLine, readinessLine } from "@/lib/services/home-metrics";
import { hasMomentum, momentumSummary } from "@/lib/services/momentum";
import { pipelineSummary } from "@/lib/services/pipeline";
import { CHECK_NAMES, readinessSummary } from "@/lib/services/readiness";

export const dynamic = "force-dynamic";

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

export default async function HomePage({ searchParams }: { searchParams: Promise<{ month?: string; calError?: string; week?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const config = appConfig();
  const claude = await claudeStatus();
  const { db } = ctx.database;
  const speech = await transcriberStatus(config.speech, getSpeechModelFor(db, "practice"));
  const now = new Date();
  const todayIso = localIsoDate(now);
  const month = parseMonth(sp.month, todayIso);
  const visible = gridRange(month);
  const monthEvents = calendarEvents(db, visible.from, visible.to);
  // A round that has already ended today is no longer "next": the How did it go? banner asks about it instead.
  const soon = upcomingInterviews(db, todayIso, 8);
  const soonEnds = roundEnds(db, soon);
  const upcoming = soon.filter((e) => !hasEnded(soonEnds.get(e.id) ?? null, now)).slice(0, 3);
  const invites = {
    connected: (await ctx.calendars.list()).length > 0,
    changed: calendarAttentionCount(db),
    possible: await possibleInterviewDays(ctx, visible.from, visible.to),
  };
  const nextInterview = upcoming[0];
  const jobs = listJobs(db, todayIso);
  const roundProgressByJob = jobsRoundProgress(db, jobs.filter((j) => j.stage !== "closed").map((j) => j.id), todayIso);
  const agenda = homeAgenda(db, now);
  // A day picked on the calendar shows its week (Sunday to Saturday) in the card beside it; relative days still count from today.
  const picked = sp.week && isValidIsoDate(sp.week) ? sp.week : null;
  const pickedStart = picked ? new Date(`${picked}T12:00`) : null;
  if (pickedStart) pickedStart.setDate(pickedStart.getDate() - pickedStart.getDay());
  const shownWeek = pickedStart ? { ...homeAgenda(db, pickedStart), today: todayIso } : agenda;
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
  const metricLines = {
    readiness: readinessLine(readiness, CHECK_NAMES),
    pipeline: pipelineAside(pipeline),
    momentum: momentumLine(momentum),
  };
  const metricsOpen = (await cookies()).get(METRICS_OPEN_COOKIE)?.value === "1";

  const sources = listSources(db);
  const waiting = sources.filter((s) => s.status === "parsed").length;
  const calibration = latestCalibration(db);
  const facts = listFacts(db);
  const verifiedFacts = facts.filter((f) => f.verified).length;
  const lastCard = lastAnswerCard(db, rubrics());
  const base = loopBase(db, lastCard, now);
  const loops = jobLoops(db, jobs, base, todayIso, now);
  const general = generalLoop(db, base, todayIso, now);
  const loop = crossLoop({
    jobs,
    loops,
    due: dueAcrossJobs(agenda.thisWeek.catchUp),
    general: general.loop,
    bankNext: general.bankNext,
    today: todayIso,
  });
  const loopsByJob = new Map(loops.map((l) => [l.focus.job?.roleId ?? "", l.loop]));
  const today = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  // Only the setup steps still to do; the card disappears once there are none. The Guide keeps the full list.
  const setup: { key: string; state: SetupState; content: ReactNode }[] = [
    { key: "vault", state: "done", content: `Vault created, auto-lock ${Math.round(config.idleLockMs / 60_000)} min` },
    {
      key: "claude",
      state: claude.ready ? "done" : "warn",
      content: (
        <>
          No AI model connected (a Claude key or another service).{" "}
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
      <section className="relative overflow-hidden bg-navy text-on-brand">
        <CircuitWire width={420} height={300} traces={HERO_TRACES} className="top-0 right-0 hidden md:block" />
        {/* Faint brand mark, turned left and cut off by the banner's bottom-right corner, under the calendar card. */}
        <WatermarkMark className="-right-24 -bottom-28 size-[380px] text-white opacity-[0.06]" />
        <div className={`relative pt-6 pb-6 ${PAGE_GUTTER}`}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[12px] font-bold tracking-[0.14em] text-teal uppercase">
                {today} ·{" "}
                {nextInterview
                  ? `Next interview: ${nextInterview.company ?? nextInterview.title}, ${relativeDay(todayIso, nextInterview.date).toLowerCase()}`
                  : "Ready for your next callback?"}
              </div>
              <h1 className="mt-1.5 text-3xl leading-tight font-extrabold tracking-tight text-white">
                Practice the answers <span className="text-teal">that win.</span>
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <IconLink href="/practice" label="Start practicing out loud" icon={<Mic />} primary />
              <IconLink href="/import" label="Import a transcript or notes" icon={<Upload />} />
              <IconLink href="/jobs/interview" label="Add an interview" icon={<CalendarPlus />} />
              <IconLink
                href={invites.connected ? "/jobs/calendar" : "/settings/calendars"}
                label={invites.connected ? "Pick from my calendar" : "Connect my calendar"}
                icon={<CalendarSearch />}
              />
            </div>
          </div>
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
            <div className="min-w-0 [&>*]:!mt-0">
              <WeekAgenda agenda={shownWeek} picked={picked} />
            </div>
            <InterviewCalendar
              compact
              selectedWeek={{ from: shownWeek.thisWeek.from, to: shownWeek.thisWeek.to }}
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
          {firstMetricView ? (
            <MetricsDisclosure
              open={metricsOpen}
              summary={
                <>
                  <span className="flex items-center gap-3 font-bold text-white">
                    {metricPanels.map(({ view }) => {
                      const Icon = METRIC_META[view].icon;
                      return (
                        <span key={view} className="flex items-center gap-1.5" title={`${METRIC_META[view].name}: ${metricLines[view]}`}>
                          <Icon className="size-4 text-teal" aria-hidden />
                          {METRIC_META[view].name}
                        </span>
                      );
                    })}
                  </span>
                  <span className="min-w-0 text-on-brand-muted">{metricLines[firstMetricView]}</span>
                </>
              }
            >
              <HomeMetrics panels={metricPanels} initial={firstMetricView} today={todayIso} />
            </MetricsDisclosure>
          ) : null}
        </div>
      </section>

      <div className={`pt-9 pb-14 ${PAGE_GUTTER}`}>
        <HomeJobs jobs={jobs} today={todayIso} progress={roundProgressByJob} loops={loopsByJob} />
        <HomeCrossLoop loop={loop} last={lastCard} />
        <div className="mt-6 grid gap-5 lg:grid-cols-2">
        {setupLeft.length ? (
          <section className="card self-start overflow-hidden rounded-xl border border-line bg-surface p-5">
            <div className="card-bar -mx-5 -mt-5 mb-4 border-b border-line px-5 py-3.5">
              <CardHeading icon={ClipboardCheck} className="text-[17px]">
                Setup
              </CardHeading>
            </div>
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
    </>
  );
}
