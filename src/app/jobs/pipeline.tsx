import { Archive, Bookmark, BriefcaseBusiness, CalendarClock, FilePlus2, FileSearch, FolderOpen, Gauge, Mic, Sparkles, Target, TriangleAlert } from "lucide-react";
import { FoldCard } from "@/components/fold-card";
import { isActiveJob, splitJobs } from "@/lib/jobs/open-closed";
import { aiLastRun } from "@/lib/app/server";
import Link from "next/link";
import { SortableTable } from "@/components/sortable-table";
import { ButtonLink, CellLink, Chip, MetricCard, tableBleedClass } from "@/components/ui";
import { JobPauseToggle } from "@/components/pause-toggle";
import { JobPaused } from "@/components/status-pill";
import { SubmitButton } from "@/components/submit-button";
import { CompanyBadge } from "@/components/company-badge";
import { JobRegionCell } from "@/components/job-region-cell";
import { regionLabels } from "@/lib/questions/regions";
import { companyHref, cvCheckHref, interviewHref, jobFitHref, jobHref, stepHref } from "@/lib/links";
import { JOB_STAGES } from "@/lib/db/schema";
import { formatDate, formatTime, relativeDay } from "@/lib/jobs/calendar";
import { OUTCOME_LABELS, STAGE_LABELS, STAGE_TONES } from "@/lib/jobs/labels";
import type { JobSummary } from "@/lib/services/jobs";
import type { JobFitSummary, JobsPageMetrics } from "@/lib/services/job-fit";
import { analyzeRoleAction } from "./fit/actions";
import { FitMeter } from "./fit/fit-meter";

const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Jobs › Job Pipeline: every job with its stage, interviews and how ready you are for its job description. */
export function JobPipeline({
  jobs,
  fits,
  metrics,
  today,
  hasKey,
  together,
}: {
  jobs: readonly JobSummary[];
  fits: ReadonlyMap<string, JobFitSummary>;
  metrics: JobsPageMetrics;
  today: string;
  hasKey: boolean;
  /** One table of every job, instead of Open and Closed apart. */
  together: boolean;
}) {
  if (!jobs.length) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8 text-center">
        <BriefcaseBusiness className="mx-auto size-8 text-accent" aria-hidden />
        <p className="mt-3 font-bold text-ink">No jobs yet.</p>
        <p className="mt-1 text-sm text-muted">Add each job you are going for. Then add its interviews on the job&apos;s page, and they show on the calendar on Home.</p>
        <ButtonLink title="Add a job you applied for, are talking to, or want to save for later" href="/jobs/new" icon={<BriefcaseBusiness />} className="mt-4">
          Add a job
        </ButtonLink>
      </div>
    );
  }
  const { saved, open, closed } = splitJobs(jobs);
  const others = [together ? `${open.length} open` : null, `${closed.length} closed`, saved.length ? `${saved.length} saved` : null].filter(Boolean).join(" · ");
  return (
    <>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard label="Jobs" value={metrics.jobs} detail={together ? others : `Open · ${others}`} icon={<BriefcaseBusiness />} />
        <MetricCard label="Interviews this week" value={metrics.interviewsThisWeek} detail="Today and the next 6 days" icon={<CalendarClock />} />
        <MetricCard label="Analyzed" value={`${metrics.analyzed} of ${metrics.jobs}`} detail="Jobs with an analyzed job description" icon={<Target />} href={jobFitHref()} />
        <MetricCard label="Average readiness" value={metrics.averageReadiness === null ? "–" : `${metrics.averageReadiness}%`} detail={together ? "Across analyzed jobs" : "Across analyzed open jobs"} icon={<Gauge />} />
        <MetricCard
          label="Competency gaps"
          value={<span className={metrics.gaps ? "text-danger" : ""}>{metrics.gaps}</span>}
          detail="Asked for, with no question yet"
          icon={<TriangleAlert />}
        />
      </div>
      {together ? (
        <JobTable id="jobs" caption="Job Pipeline" jobs={jobs} fits={fits} today={today} hasKey={hasKey} />
      ) : (
        <div className="space-y-5">
          <FoldCard storageKey="jobs:open" title={<>Open jobs <span className="ml-1 rounded-full bg-current/15 px-2 text-xs">{open.length}</span></>} icon={<FolderOpen />} padded={false}>
            <JobTable id="open" bleed caption="Open jobs" jobs={open} fits={fits} today={today} hasKey={hasKey} empty="No open jobs. Add a job, or open a closed one and change its stage." />
          </FoldCard>
          {saved.length ? (
            <FoldCard
              storageKey="jobs:saved"
              title={<>Saved, not applied yet <span className="ml-1 rounded-full bg-current/15 px-2 text-xs">{saved.length}</span></>}
              summary={saved.map((j) => j.company ?? j.title).join(", ")}
              icon={<Bookmark />}
              padded={false}
            >
              <JobTable id="saved" bleed caption="Saved jobs, not applied yet" jobs={saved} fits={fits} today={today} hasKey={hasKey} />
            </FoldCard>
          ) : null}
          <FoldCard
            storageKey="jobs:closed"
            defaultOpen={false}
            title={<>Closed jobs <span className="ml-1 rounded-full bg-current/15 px-2 text-xs">{closed.length}</span></>}
            summary={closed.length ? closed.map((j) => j.company ?? j.title).join(", ") : "None yet"}
            icon={<Archive />}
            padded={false}
          >
            <JobTable id="closed" bleed caption="Closed jobs" jobs={closed} fits={fits} today={today} hasKey={hasKey} empty="No closed jobs." />
          </FoldCard>
        </div>
      )}
    </>
  );
}

/** One table of jobs: the pipeline shows one per group (Open, Saved, Closed), or one for all. */
function JobTable({
  id,
  caption,
  bleed = false,
  jobs,
  fits,
  today,
  hasKey,
  empty,
}: {
  id: string;
  caption: string;
  jobs: readonly JobSummary[];
  fits: ReadonlyMap<string, JobFitSummary>;
  today: string;
  hasKey: boolean;
  empty?: string;
  /** Inside a card: the table runs edge to edge under the card's title bar, with no border of its own. */
  bleed?: boolean;
}) {
  return (
    <SortableTable
      id={id}
      caption={caption}
      empty={empty}
      wrapClassName={bleed ? tableBleedClass : undefined}
      columns={[
        { key: "company", label: "Company" },
        { key: "job", label: "Job" },
        { key: "region", label: "Region" },
        { key: "stage", label: "Stage" },
        { key: "next", label: "Next interview" },
        { key: "last", label: "Last interview" },
        { key: "fit", label: "Job description · readiness" },
        { key: "action", label: "", srLabel: "Next step", sortable: false },
      ]}
      rows={jobs.map((j) => {
        const fit = fits.get(j.id);
        const r = fit?.readiness ?? null;
        return {
          key: j.id,
          sort: {
            company: j.company,
            job: j.title,
            region: regionLabels(j.regions).join(", ") || null,
            stage: JOB_STAGES.indexOf(j.stage),
            next: j.nextRound ? `${j.nextRound.date} ${j.nextRound.time ?? ""}` : null,
            last: j.lastRound?.date ?? null,
            fit: r ? r.percent : fit?.state === "added" ? -1 : null,
          },
          cells: {
            company: (
              <span className="flex items-center gap-2">
                <CompanyBadge look={j.look} />
                {j.company && j.companyId ? <CellLink href={companyHref(j.companyId)}>{j.company}</CellLink> : <span className="text-muted">No company</span>}
              </span>
            ),
            job: (
              <CellLink href={jobHref(j.id)} className="font-bold">
                {j.title}
              </CellLink>
            ),
            region: <JobRegionCell roleId={j.id} job={j.title} regions={j.regions} />,
            stage: (
              <>
                <span className="inline-flex items-center gap-2">
                  <Chip tone={STAGE_TONES[j.stage]}>{STAGE_LABELS[j.stage]}</Chip>
                  {isActiveJob(j) ? <JobPauseToggle compact roleId={j.id} job={j.title} hold={j.hold} today={today} /> : null}
                </span>
                {j.hold ? <div className="mt-1"><JobPaused hold={j.hold} today={today} /></div> : null}
                {j.outcome ? <span className="ml-2 text-muted">{OUTCOME_LABELS[j.outcome]}</span> : null}
              </>
            ),
            next: j.nextRound ? (
              <>
                <CellLink href={interviewHref(j.id, j.nextRound.id)}>
                  {formatDate(j.nextRound.date)}
                  {j.nextRound.time ? `, ${formatTime(j.nextRound.time)}` : ""}
                </CellLink>
                <span className="block text-muted">
                  {j.nextRound.name} · {relativeDay(today, j.nextRound.date)}
                </span>
              </>
            ) : j.hold ? (
              <>
                <CellLink href={j.hold.round ? stepHref(j.id, j.hold.round.stepId) : jobHref(j.id)}>{j.hold.round?.name ?? "Whole job"}</CellLink>
                <span className="block text-muted">On hold</span>
              </>
            ) : (
              <span className="text-muted">–</span>
            ),
            last: j.lastRound ? (
              <>
                <CellLink href={interviewHref(j.id, j.lastRound.id)}>{formatDate(j.lastRound.date, true)}</CellLink>
                <span className="block text-muted">{j.lastRound.name}</span>
              </>
            ) : (
              <span className="text-muted">–</span>
            ),
            fit: r ? (
              <Link
                href={jobFitHref(j.id)}
                title="Open this job in Job Fit: what the job description asks for and how ready you are"
                className="-m-1.5 block min-w-52 rounded-lg p-1.5 hover:bg-surface-2"
              >
                <FitMeter percent={r.percent} label={`${j.title} readiness`} />
                <span className="mt-1 block text-xs text-muted">
                  {r.covered}/{r.total} competencies covered
                  {r.gaps.length ? <span className="font-bold text-danger"> · {plural(r.gaps.length, "gap")}</span> : null}
                </span>
              </Link>
            ) : fit?.state === "added" ? (
              <Link href={jobFitHref(j.id)} title="Open this job in Job Fit" className="block hover:underline">
                <Chip tone="product">Not analyzed</Chip>
                {fit.addedAt ? <span className="mt-1 block text-xs text-muted">Added {dateFmt.format(fit.addedAt)}</span> : null}
              </Link>
            ) : (
              <span className="text-muted">No job description</span>
            ),
            action:
              j.stage === "saved" && fit ? (
                <ButtonLink title="Compare your CV with this job's description before you apply" href={cvCheckHref(j.id)} variant="secondary" icon={<FileSearch />}>
                  Check CV
                </ButtonLink>
              ) : fit?.state === "analyzed" ? (
                <ButtonLink title="Practice the questions this job's description tests" href={jobFitHref(j.id, { hash: "practice" })} variant="secondary" icon={<Mic />}>
                  Practice
                </ButtonLink>
              ) : fit?.state === "added" ? (
                <form action={analyzeRoleAction.bind(null, j.id)}>
                  <SubmitButton
                    lastRun={aiLastRun(`analyze-job:${j.id}`)}
                    title={
                      hasKey
                        ? "The AI reads the job description and lists its competencies (uses your AI service)"
                        : "Connect an AI service in Settings to analyze"
                    }
                    variant="secondary"
                    icon={<Sparkles />}
                    pending="Starting…"
                    disabled={!hasKey}
                  >
                    Analyze
                  </SubmitButton>
                </form>
              ) : (
                <ButtonLink title="Add this job's description in Job Fit" href={jobFitHref(j.id)} variant="secondary" icon={<FilePlus2 />}>
                  Add JD
                </ButtonLink>
              ),
          },
        };
      })}
    />
  );
}
