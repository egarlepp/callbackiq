import { BriefcaseBusiness, Plus } from "lucide-react";
import Link from "next/link";
import { SortableTable } from "@/components/sortable-table";
import { ButtonLink, CellLink, Chip } from "@/components/ui";
import { companyHref, interviewHref, jobHref, stepHref } from "@/lib/links";
import { JOB_STAGES } from "@/lib/db/schema";
import { isActiveJob, splitJobs } from "@/lib/jobs/open-closed";
import { formatDate, formatTime, relativeDay } from "@/lib/jobs/calendar";
import { ARRANGEMENT_LABELS, OUTCOME_LABELS, STAGE_LABELS, STAGE_TONES } from "@/lib/jobs/labels";
import { roundCountDetail } from "@/lib/jobs/round-count";
import type { JobSummary } from "@/lib/services/jobs";
import type { RoundProgress } from "@/lib/services/hiring-process";
import { CompanyBadge } from "@/components/company-badge";
import { JobRegionCell } from "@/components/job-region-cell";
import { regionLabels } from "@/lib/questions/regions";
import { JobPauseToggle } from "@/components/pause-toggle";
import { JobPaused } from "@/components/status-pill";
import { JobRings } from "@/components/job-rings";
import type { HomeLoop } from "@/lib/services/home-loop";

const MAX_ROWS = 8;

/** Sorts the loop column by how much of the job's loop is done. */
function loopShare(loop: HomeLoop | undefined): number | null {
  if (!loop) return null;
  const total = loop.columns.reduce((n, c) => n + c.total, 0);
  return total ? loop.columns.reduce((n, c) => n + c.done, 0) / total : null;
}

/**
 * Home's list of the jobs in play: every job not yet closed, soonest interview
 * first, so what is being applied for and interviewed for is always in view.
 */
export function HomeJobs({
  jobs,
  today,
  progress,
  loops,
}: {
  jobs: readonly JobSummary[];
  today: string;
  /** Planned-rounds progress by job id; see JobsTable. */
  progress: ReadonlyMap<string, RoundProgress>;
  /** Each open job's loop, for its Prepare, Practice and Prove rings. */
  loops?: ReadonlyMap<string, HomeLoop>;
}) {
  // Jobs in play first; the ones only saved so far go last.
  const { saved, open, closed: closedJobs } = splitJobs(jobs);
  const active = [...open, ...saved];
  const closed = closedJobs.length;
  return (
    <section className="card mb-5 overflow-hidden rounded-xl border border-line bg-surface">
      <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5.5 py-4">
        <h2 className="flex items-center gap-2 text-[19px] font-bold">
          <BriefcaseBusiness className="size-5 text-accent-text" aria-hidden />
          Your jobs
        </h2>
        <div className="flex items-center gap-4 text-sm">
          <Link href="/jobs" className="font-bold text-accent-text underline">
            All jobs{closed ? ` (${closed} closed)` : ""}
          </Link>
          <ButtonLink title="Add a job you applied for, are talking to, or want to save for later" href="/jobs/new" variant="secondary" icon={<Plus />}>
            Add a job
          </ButtonLink>
        </div>
      </div>
      {active.length ? (
        <div className="relative overflow-x-auto">
          <JobsTable id="home" caption="Your jobs" jobs={active.slice(0, MAX_ROWS)} today={today} progress={progress} loops={loops} />
          {active.length > MAX_ROWS ? (
            <p className="border-t border-line px-5.5 py-3 text-sm">
              <Link href="/jobs" className="font-bold text-accent-text underline">
                {active.length - MAX_ROWS} more
              </Link>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="px-5.5 py-6 text-sm">
          No open jobs. <Link href="/jobs/new" className="font-bold text-accent-text underline">Add the job you are applying for</Link> and it
          shows here with its interviews.
        </p>
      )}
    </section>
  );
}

/**
 * The jobs table as Home shows it: company, job, region, stage, next and last
 * interview, rounds. The company page reuses it for its own jobs, without the
 * Company column.
 *
 * Rounds reads "current / planned" (such as 2 / 5) for a job with rounds
 * planned, the current number opening that round on the job page. A job with
 * no rounds planned shows how many it has had, as before.
 */
export function JobsTable({
  id,
  caption,
  jobs,
  today,
  progress,
  loops,
  showCompany = true,
}: {
  id: string;
  caption: string;
  jobs: readonly JobSummary[];
  today: string;
  progress: ReadonlyMap<string, RoundProgress>;
  /** When given, adds the Prepare · Practice · Prove column. */
  loops?: ReadonlyMap<string, HomeLoop>;
  showCompany?: boolean;
}) {
  return (
      <SortableTable
        id={id}
        caption={caption}
        wrapClassName=""
        tableClassName="w-full border-collapse text-sm [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_tbody_tr]:align-top"
        headRowClassName="bg-surface-2 text-left text-[13px] text-muted"
        thClassName="py-2.5 font-bold"
        tdClassName="py-3"
        columns={[
          ...(showCompany ? [{ key: "company", label: "Company", thClassName: "px-5.5", tdClassName: "px-5.5" }] : []),
          { key: "job", label: "Job", thClassName: showCompany ? "px-3" : "px-5.5", tdClassName: showCompany ? "px-3" : "px-5.5" },
          { key: "region", label: "Region", thClassName: "px-3", tdClassName: "px-3" },
          { key: "stage", label: "Stage", thClassName: "px-3", tdClassName: "px-3" },
          ...(loops
            ? [{ key: "loop", label: <span title="Prepare, Practice and Prove for this job, and its one next step">Prepare · Practice · Prove</span>, thClassName: "px-3", tdClassName: "px-3" }]
            : []),
          { key: "next", label: "Next interview", thClassName: "px-3", tdClassName: "px-3" },
          { key: "last", label: "Last interview", thClassName: "px-3", tdClassName: "px-3" },
          { key: "rounds", label: "Rounds", thClassName: "px-5.5 text-right", tdClassName: "px-5.5 text-right" },
        ]}
        rows={jobs.map((j) => {
          const p = progress.get(j.id);
          return {
          key: j.id,
          sort: {
            company: j.company,
            job: j.title,
            region: regionLabels(j.regions).join(", ") || null,
            stage: JOB_STAGES.indexOf(j.stage),
            loop: loopShare(loops?.get(j.id)),
            next: j.nextRound ? `${j.nextRound.date} ${j.nextRound.time ?? ""}` : null,
            last: j.lastRound?.date ?? null,
            rounds: p ? p.current : j.roundCount.total,
          },
          cells: {
            company: (
              <span className="flex items-center gap-2">
                <CompanyBadge look={j.look} />
                {j.company && j.companyId ? (
                  <CellLink href={companyHref(j.companyId)}>{j.company}</CellLink>
                ) : (
                  <span className="text-muted">No company</span>
                )}
              </span>
            ),
            job: (
              <>
                <CellLink href={jobHref(j.id)} className="font-bold">
                  {j.title}
                </CellLink>
                {j.workArrangement ? <div className="text-[13px] text-muted">{ARRANGEMENT_LABELS[j.workArrangement]}</div> : null}
              </>
            ),
            loop: <JobRings roleId={j.id} loop={loops?.get(j.id)} />,
            region: <JobRegionCell roleId={j.id} job={j.title} regions={j.regions} />,
            stage: (
              <>
                <span className="inline-flex items-center gap-2">
                  <Chip tone={STAGE_TONES[j.stage]}>{STAGE_LABELS[j.stage]}</Chip>
                  {isActiveJob(j) ? <JobPauseToggle compact roleId={j.id} job={j.title} hold={j.hold} today={today} /> : null}
                </span>
                {j.hold ? <div className="mt-1"><JobPaused hold={j.hold} today={today} /></div> : null}
                {j.outcome ? <div className="mt-1 text-xs text-muted">{OUTCOME_LABELS[j.outcome]}</div> : null}
              </>
            ),
            next: j.nextRound ? (
              <>
                <CellLink href={interviewHref(j.id, j.nextRound.id)}>{j.nextRound.name}</CellLink>
                <div className="text-[13px] text-muted">
                  {formatDate(j.nextRound.date)}
                  {j.nextRound.time ? ` at ${formatTime(j.nextRound.time)}` : ""} · {relativeDay(today, j.nextRound.date)}
                </div>
              </>
            ) : j.hold ? (
              <>
                <CellLink href={j.hold.round ? stepHref(j.id, j.hold.round.stepId) : jobHref(j.id)}>{j.hold.round?.name ?? "Whole job"}</CellLink>
                <div className="text-[13px] text-muted">On hold</div>
              </>
            ) : (
              <span className="text-muted">None booked</span>
            ),
            last: j.lastRound ? (
              <>
                <CellLink href={interviewHref(j.id, j.lastRound.id)}>{j.lastRound.name}</CellLink>
                <div className="text-[13px] text-muted">{formatDate(j.lastRound.date)}</div>
              </>
            ) : (
              <span className="text-muted">Not interviewed yet</span>
            ),
            rounds: p ? (
              <span className="whitespace-nowrap">
                <CellLink
                  href={stepHref(j.id, p.step.id)}
                  className="font-bold"
                  title={`Open round ${p.current}: ${p.step.name} (${p.step.stateLabel.toLowerCase()})`}
                >
                  {p.current}
                </CellLink>
                <span className="text-muted" title={`${p.total} ${p.total === 1 ? "round" : "rounds"} planned, skipped ones left out`}>
                  {" "}/ {p.total}
                </span>
              </span>
            ) : (
              <>
                <CellLink href={`${jobHref(j.id)}#interviews`} className="font-bold" title="Open this job's interviews">
                  {j.roundCount.total}
                </CellLink>
                {j.roundCount.fromTranscripts ? (
                  <div className="text-xs whitespace-nowrap text-muted" title="Rounds found in transcripts and notes linked to this job that aren't on its interviews table">
                    {roundCountDetail(j.roundCount)}
                  </div>
                ) : null}
              </>
            ),
          },
          };
        })}
      />
  );
}
