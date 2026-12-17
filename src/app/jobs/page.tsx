import { BriefcaseBusiness, CalendarSearch, FilePlus2 } from "lucide-react";
import { cookies } from "next/headers";
import { pathWithout, type BestAnswerParams } from "@/components/best-answer-panel";
import { ButtonLink, PageHeader } from "@/components/ui";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { METHODOLOGIES } from "@/lib/db/schema";
import { addDays, localIsoDate } from "@/lib/jobs/calendar";
import { DEFAULT_FIT_VIEW, FIT_VIEW_COOKIE, parseFitView, type FitView } from "@/lib/jobs/fit";
import { FIT_QUESTION_KEYS, fitQuestionPage, fitQuestionParams, parseFitQuestionState, type FitQuestionKey } from "@/lib/jobs/fit-questions";
import { jobFitSummaries, jobsPageMetrics } from "@/lib/services/job-fit";
import { jobOptions, listJobs } from "@/lib/services/jobs";
import { getLibraryEntryDetails, listVerifiedFacts } from "@/lib/services/library";
import { getRoleTargeting } from "@/lib/services/targeting";
import { FitTab } from "./fit/fit-tab";
import { JD_TABS, type JdTab } from "./fit/jd-card";
import { JobPipeline } from "./pipeline";
import { JobsTabs } from "./jobs-tabs";

export const dynamic = "force-dynamic";

type Params = {
  tab?: string;
  job?: string;
  view?: string;
  comp?: string;
  mx?: string;
  add?: string;
  error?: string;
  analyzed?: string;
  saved?: string;
  added?: string;
  organized?: string;
  jd?: string;
} & BestAnswerParams &
  Record<string, string | string[] | undefined>;


export default async function JobsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const today = localIsoDate(new Date());
  const jobs = listJobs(db, today);
  const fits = jobFitSummaries(db);
  const metrics = jobsPageMetrics(db, fits, today, addDays(today, 6));
  const hasKey = (await claudeStatus()).ready;
  const tab = sp.tab === "fit" ? "fit" : "pipeline";

  const header = (
    <PageHeader
      title="Jobs"
      eyebrow="Jobs"
      actions={
        <>
          <ButtonLink title="Add a job description to one of your jobs" href="/jobs?tab=fit&add=1" variant="secondary" icon={<FilePlus2 />}>
            Add a job description
          </ButtonLink>
          <ButtonLink title="Add jobs from interview invites in your calendar" href="/jobs/calendar" variant="secondary" icon={<CalendarSearch />}>
            From my calendar
          </ButtonLink>
          <ButtonLink title="Add a job you applied for or are talking to" href="/jobs/new" icon={<BriefcaseBusiness />}>
            Add a job
          </ButtonLink>
        </>
      }
    >
      Job Pipeline is where each job stands. Job Fit is what each job description asks for and how ready you are for it.
    </PageHeader>
  );

  if (tab === "pipeline") {
    return (
      <>
        {header}
        <JobsTabs active="pipeline" jobs={jobs.length} analyzed={metrics.analyzed} />
        <JobPipeline jobs={jobs} fits={fits} metrics={metrics} today={today} hasKey={hasKey} />
      </>
    );
  }

  const jar = await cookies();
  const view = parseFitView(sp.view) ?? parseFitView(jar.get(FIT_VIEW_COOKIE)?.value) ?? DEFAULT_FIT_VIEW;
  const adding = sp.add === "1";
  const selected =
    jobs.find((j) => j.id === sp.job) ?? jobs.find((j) => fits.get(j.id)?.readiness) ?? jobs.find((j) => fits.get(j.id)?.state !== "none") ?? jobs[0] ?? null;
  const t = selected && !adding ? getRoleTargeting(db, selected.id) : null;
  const details = getLibraryEntryDetails(db, (t?.questions ?? []).flatMap((q) => METHODOLOGIES.flatMap((m) => (q.library[m] ? [q.library[m].id] : []))));
  const verifiedFacts = sp.bestEdit && details.has(sp.bestEdit) ? listVerifiedFacts(db) : [];
  const qState = parseFitQuestionState(sp as Partial<Record<FitQuestionKey | "mx", string>>);
  const paged = t ? fitQuestionPage(t.questions, qState, t.coverage.map((c) => c.name)) : null;
  const jdTab: JdTab | null = JD_TABS.find((x) => x === sp.jd) ?? null;

  /** The Job Fit URL: job, view, then the question list's state with `changes` applied (undefined drops a key). */
  const fitHref = (view: FitView, changes: Partial<Record<FitQuestionKey, string | undefined>> = {}, hash?: string) => {
    const q = new URLSearchParams({ tab: "fit" });
    if (selected) q.set("job", selected.id);
    q.set("view", view);
    const params: Partial<Record<FitQuestionKey, string | undefined>> = { ...fitQuestionParams(qState), ...changes };
    for (const k of FIT_QUESTION_KEYS) {
      const v = params[k];
      if (v) q.set(k, v);
    }
    return `/jobs?${q.toString()}${hash ? `#${hash}` : ""}`;
  };
  const kept = fitQuestionParams(qState);
  const questionHidden: Record<string, string> = { tab: "fit", view, ...(selected ? { job: selected.id } : {}) };
  for (const k of ["list", "group", "ans", "size"] as const) if (kept[k]) questionHidden[k] = kept[k];

  return (
    <>
      {header}
      <JobsTabs active="fit" jobs={jobs.length} analyzed={metrics.analyzed} />
      <FitTab
        jobs={jobs}
        fits={fits}
        selected={selected}
        t={t}
        view={view}
        adding={adding}
        hasKey={hasKey}
        jobOptions={jobOptions(db)}
        details={details}
        verifiedFacts={verifiedFacts}
        here={pathWithout("/jobs", { ...sp, job: selected?.id }, ["error", "analyzed", "saved", "added", "add", "organized", "jd"])}
        viewHref={(v) => fitHref(v)}
        questions={qState}
        paged={paged}
        questionHref={(changes, hash) => fitHref(view, changes, hash)}
        questionHidden={questionHidden}
        jdTab={jdTab}
        panelParams={{ bestOpen: sp.bestOpen, bestEdit: sp.bestEdit, bestDone: sp.bestDone, bestError: sp.bestError }}
        notices={{ error: sp.error, analyzed: !!sp.analyzed, saved: !!sp.saved, added: !!sp.added, organized: sp.organized === "1" || sp.organized === "0" ? sp.organized : undefined, deleted: sp.bestDone === "deleted" }}
      />
    </>
  );
}
