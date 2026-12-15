import { BriefcaseBusiness, CalendarSearch } from "lucide-react";
import { SortableTable } from "@/components/sortable-table";
import { ButtonLink, CellLink, Chip, PageHeader } from "@/components/ui";
import { CompanyBadge } from "@/components/company-badge";
import { JobRegionCell } from "@/components/job-region-cell";
import { regionLabels } from "@/lib/questions/regions";
import { companyHref, interviewHref, jobHref } from "@/lib/links";
import { JOB_STAGES } from "@/lib/db/schema";
import { requireUnlocked } from "@/lib/app/server";
import { formatDate, formatTime, localIsoDate, relativeDay } from "@/lib/jobs/calendar";
import { OUTCOME_LABELS, STAGE_LABELS, STAGE_TONES } from "@/lib/jobs/labels";
import { listJobs } from "@/lib/services/jobs";

export const dynamic = "force-dynamic";

export default async function JobsPage() {
  const ctx = await requireUnlocked();
  const today = localIsoDate(new Date());
  const jobs = listJobs(ctx.database.db, today);
  return (
    <>
      <PageHeader
        title="Jobs"
        eyebrow="Jobs"
        actions={
          <>
            <ButtonLink title="Add jobs from interview invites in your calendar" href="/jobs/calendar" variant="secondary" icon={<CalendarSearch />}>
              From my calendar
            </ButtonLink>
            <ButtonLink title="Add a job you applied for or are talking to" href="/jobs/new" icon={<BriefcaseBusiness />}>
              Add a job
            </ButtonLink>
          </>
        }
      >
        Every job you have interviewed for, with its interviews, documents and prep in one place. Upcoming interviews come first,
        then your history.
      </PageHeader>

      {jobs.length ? (
        <SortableTable
          id="jobs"
          caption="Jobs"
          columns={[
            { key: "company", label: "Company" },
            { key: "job", label: "Job" },
            { key: "region", label: "Region" },
            { key: "stage", label: "Stage" },
            { key: "next", label: "Next interview" },
            { key: "last", label: "Last interview" },
            { key: "pay", label: "Pay" },
            { key: "docs", label: "Documents", tdClassName: "text-muted" },
          ]}
          rows={jobs.map((j) => ({
            key: j.id,
            sort: {
              company: j.company,
              job: j.title,
              region: regionLabels(j.regions).join(", ") || null,
              stage: JOB_STAGES.indexOf(j.stage),
              next: j.nextRound ? `${j.nextRound.date} ${j.nextRound.time ?? ""}` : null,
              last: j.lastRound?.date ?? null,
              pay: j.pay ?? null,
              docs: [j.hasJobDescription ? "Job description" : null, j.hasCoverLetter ? "Cover letter" : null].filter(Boolean).join(", ") || null,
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
                  <Chip tone={STAGE_TONES[j.stage]}>{STAGE_LABELS[j.stage]}</Chip>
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
              pay: j.pay ?? <span className="text-muted">–</span>,
              docs:
                j.hasJobDescription || j.hasCoverLetter ? (
                  <CellLink href={`${jobHref(j.id)}#files`} className="font-normal">
                    {[j.hasJobDescription ? "Job description" : null, j.hasCoverLetter ? "Cover letter" : null].filter(Boolean).join(", ")}
                  </CellLink>
                ) : (
                  "–"
                ),
            },
          }))}
        />
      ) : (
        <div className="rounded-xl border border-line bg-surface p-8 text-center">
          <BriefcaseBusiness className="mx-auto size-8 text-accent" aria-hidden />
          <p className="mt-3 font-bold text-ink">No jobs yet.</p>
          <p className="mt-1 text-sm text-muted">Add each job you are going for. Then add its interviews on the job&apos;s page, and they show on the calendar on Home.</p>
          <ButtonLink title="Add a job you applied for or are talking to" href="/jobs/new" icon={<BriefcaseBusiness />} className="mt-4">
            Add a job
          </ButtonLink>
        </div>
      )}
    </>
  );
}
