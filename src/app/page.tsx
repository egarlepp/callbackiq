import { CalendarPlus, CalendarSearch, Mic, Upload } from "lucide-react";
import { cookies } from "next/headers";
import { IconLink } from "@/components/icon-link";
import { requireUnlocked, rubrics } from "@/lib/app/server";
import { SETUP_ASIDE, SetupDoIt, SetupPanel, SetupRow } from "@/components/setup-panel";
import { guideSnapshot } from "@/lib/guide/snapshot";
import { guideCounts, guideProgress, homeSetupCardShown, nextSteps } from "@/lib/guide/steps";
import { HomeCrossLoop } from "@/components/home-cross-loop";
import { dueAcrossJobs } from "@/lib/services/home-due";
import { crossLoop, generalLoop, jobLoops, loopBase } from "@/lib/services/job-loops";
import { lastAnswerCard } from "@/lib/services/last-answer";
import { hasEnded, roundEnds } from "@/lib/services/finished-interviews";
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

export default async function HomePage({ searchParams }: { searchParams: Promise<{ month?: string; calError?: string; week?: string; setup?: string; layout?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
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
  // MOCKUP ONLY: ?setup=left|done forces the guide's state, ?layout=b shows the always-visible row.
  const snap = await guideSnapshot();
  const guideSteps = guideProgress(
    sp.setup
      ? { ...snap, claudeKey: true, speechModel: "Parakeet", jobs: 3, sources: 4, sourcesWaiting: 0, facts: 40, verifiedFacts: 40, analyzedRoles: 2, briefs: 2, libraryAnswers: 70, verifiedLibraryAnswers: sp.setup === "done" ? 12 : 0, scoredAnswers: true, finishedMocks: 0, pastInterviews: 2, debriefedInterviews: 2 }
      : snap,
  );
  const setupLeft = homeSetupCardShown(guideSteps);
  const rowLayout = sp.layout === "b";
  const setupCounts = guideCounts(guideSteps);
  const setupNext = nextSteps(guideSteps)[0];
  const metricsAvailability = {
    setupLeft: setupLeft && !rowLayout,
    nextInterviewInDays: readiness.interviews[0]?.inDays ?? null,
    hasJobs: pipeline.total > 0,
    hasMomentum: hasMomentum(momentum),
  };
  const metricPanels: MetricPanel[] = availableViews(metricsAvailability).map((view) =>
    view === "setup"
      ? { view, aside: SETUP_ASIDE, panel: <SetupPanel steps={guideSteps} /> }
      : view === "readiness"
      ? { view, aside: READINESS_ASIDE, panel: <ReadinessPanel readiness={readiness} today={todayIso} /> }
      : view === "pipeline"
        ? { view, aside: pipelineAside(pipeline), panel: <PipelinePanel pipeline={pipeline} /> }
        : { view, aside: MOMENTUM_ASIDE, panel: <MomentumPanel momentum={momentum} /> },
  );
  const firstMetricView = defaultView(metricsAvailability);
  const metricLines = {
    setup: `Next: ${setupNext?.title ?? "all done"}`,
    readiness: readinessLine(readiness, CHECK_NAMES),
    pipeline: pipelineAside(pipeline),
    momentum: momentumLine(momentum),
  };
  const metricsOpen = (await cookies()).get(METRICS_OPEN_COOKIE)?.value;
  const metricsShown = metricsOpen === undefined ? setupLeft && !rowLayout : metricsOpen === "1";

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
              open={metricsShown}
              pinned={rowLayout && setupLeft ? <SetupRow steps={guideSteps} /> : null}
              action={!rowLayout && setupLeft && setupNext ? <SetupDoIt step={setupNext} /> : null}
              summary={
                <>
                  <span className="flex items-center gap-3 font-bold text-white">
                    {metricPanels.map(({ view }) => {
                      const Icon = METRIC_META[view].icon;
                      return (
                        <span key={view} className="flex items-center gap-1.5" title={`${METRIC_META[view].name}: ${metricLines[view]}`}>
                          <Icon className="size-4 text-teal" aria-hidden />
                          {METRIC_META[view].name}
                          {view === "setup" ? (
                            <span className="rounded-full bg-[#F2C46B] px-2 text-xs leading-5 font-extrabold text-navy">
                              {setupCounts.done}/{setupCounts.required}
                            </span>
                          ) : null}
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
      </div>
    </>
  );
}
