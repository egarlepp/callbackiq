import { SortableTable } from "@/components/sortable-table";
import { ArrowLeft, Download, History } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUnlocked } from "@/lib/app/server";
import { backToJobLabel, jobCrumbs } from "@/lib/links";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import { AUDIT_FILTER_LABELS, AUDIT_FILTERS, AUDIT_KIND_LABELS, jobAudit, parseAuditFilter } from "@/lib/services/job-activity";
import { getJob, type TimelineKind } from "@/lib/services/jobs";
import { ButtonLink, buttonClass, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const DOT: Record<TimelineKind, string> = {
  interview: "bg-accent",
  meeting: "bg-process",
  stage: "bg-product",
  outcome: "bg-people",
  activity: "bg-muted",
};

/** The whole audit trail for one job, newest first, with filters and a CSV export. */
export default async function JobAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ roleId: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const { roleId } = await params;
  const { kind } = await searchParams;
  const ctx = await requireUnlocked();
  const job = getJob(ctx.database.db, roleId);
  if (!job) notFound();
  const filter = parseAuditFilter(kind);
  const entries = jobAudit(ctx.database.db, job.id, filter);
  const base = `/jobs/${encodeURIComponent(job.id)}`;
  const exportHref = `/api/jobs/${encodeURIComponent(job.id)}/audit${filter === "all" ? "" : `?kind=${filter}`}`;

  return (
    <>
      <PageHeader
        title="Full audit"
        crumbs={jobCrumbs(job)}
        actions={
          <>
            <ButtonLink title="Return to the job page" href={base} icon={<ArrowLeft />} variant="secondary">
              {backToJobLabel(job.company)}
            </ButtonLink>
            <a title="Download this audit as a CSV file" href={exportHref} download className={buttonClass("primary")}>
              <Download aria-hidden />
              Export CSV
            </a>
          </>
        }
      >
        Everything on this job: interviews, meetings, stage and outcome changes, and what you did. Activity from before
        v0.21.0 is not in it. Notes, answers, pay and cover letters are never written here.
      </PageHeader>

      <nav aria-label="Filter" className="mb-4 flex flex-wrap gap-2">
        {AUDIT_FILTERS.map((f) => (
          <Link
            key={f}
            href={f === "all" ? `${base}/audit` : `${base}/audit?kind=${f}`}
            aria-current={f === filter ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm font-bold ${
              f === filter ? "border-accent bg-accent text-white" : "border-line text-ink hover:bg-surface-2"
            }`}
          >
            {AUDIT_FILTER_LABELS[f]}
          </Link>
        ))}
      </nav>

      {entries.length ? (
        <SortableTable
          id="log"
          caption="Job history"
          columns={[
            { key: "when", label: "When", tdClassName: "whitespace-nowrap" },
            { key: "type", label: "Type", tdClassName: "whitespace-nowrap" },
            { key: "what", label: "What", tdClassName: "font-semibold text-ink" },
            { key: "detail", label: "Detail", tdClassName: "text-muted" },
          ]}
          rows={entries.map((e) => ({
            key: `${e.kind}-${e.id}`,
            sort: { when: `${e.date} ${e.time ?? ""}`, type: AUDIT_KIND_LABELS[e.kind], what: e.title, detail: e.detail ?? null },
            cells: {
              when: (
                <>
                  {formatDate(e.date, true)}
                  {e.time ? <span className="text-muted"> · {formatTime(e.time)}</span> : null}
                </>
              ),
              type: (
                <span className="inline-flex items-center gap-2">
                  <span className={`size-2 rounded-full ${DOT[e.kind]}`} aria-hidden />
                  {AUDIT_KIND_LABELS[e.kind]}
                </span>
              ),
              what:
                e.kind === "interview" ? (
                  <Link href={`${base}#round-${e.id}`} className="underline">
                    {e.title}
                  </Link>
                ) : (
                  e.title
                ),
              detail: e.detail ?? "",
            },
          }))}
        />
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted">
          <History className="size-4" aria-hidden />
          Nothing here yet.
        </p>
      )}
    </>
  );
}
