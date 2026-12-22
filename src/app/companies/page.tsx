import { BookOpenCheck, Building2, ExternalLink, MapPin, Plus } from "lucide-react";
import { RegionChips } from "@/components/region-chips";
import Link from "next/link";
import { AddCompanyForm } from "./add-company-form";
import { CompanyBadge } from "@/components/company-badge";
import { SortableTable } from "@/components/sortable-table";
import { JobPaused } from "@/components/status-pill";
import { localIsoDate } from "@/lib/jobs/calendar";
import { jobHolds } from "@/lib/services/paused-rounds";
import { Banner, ButtonLink, Chip, CollapsibleCard, PageHeader } from "@/components/ui";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { STAGE_LABELS } from "@/lib/jobs/labels";
import { companyOptions, listCompanies } from "@/lib/services/companies";
import { packCounts } from "@/lib/services/company-pack";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const linkClass = "font-semibold text-ink hover:text-accent-text hover:underline";

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ error?: string; deleted?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const holds = jobHolds(ctx.database.db);
  const today = localIsoDate(new Date());
  const { db } = ctx.database;
  const companies = listCompanies(db);
  const packs = packCounts(db);

  return (
    <>
      <PageHeader title="Companies">
        Every company you are talking to. Each one has its own page with its jobs, the people you meet there (so you can pick
        them for interviews and questions), your notes, the interview pack it
        gives candidates, and a research brief.
      </PageHeader>
      {sp.error ? <Banner tone="error">{friendlyError(sp.error)}</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Company deleted.</Banner> : null}

      <CollapsibleCard title="Add a company" icon={<Plus />} open={companies.length === 0} className="mb-6">
        <AddCompanyForm companies={companyOptions(db)} />
      </CollapsibleCard>

      <SortableTable
        id="co"
        caption="Companies"
        empty={<p className="px-4 py-6 text-sm text-muted">No companies yet. Add one above, or add a job and pick &ldquo;Add a new company&rdquo;.</p>}
        columns={[
          { key: "company", label: "Company" },
          { key: "hq", label: "HQ" },
          { key: "jobs", label: "Jobs" },
          { key: "people", label: "People", thClassName: "text-right", tdClassName: "text-right" },
          { key: "pack", label: "Interview pack" },
          { key: "brief", label: "Research brief" },
          { key: "website", label: "Website", sortable: false },
        ]}
        rows={companies.map((c) => ({
          key: c.id,
          sort: {
            company: c.name,
            hq: c.hq,
            jobs: c.jobs.length ? c.activeJobs * 1000 + c.jobs.length : null,
            people: c.people,
            pack: packs.get(c.id) ?? null,
            brief: c.lastBriefAt ? c.lastBriefAt.getTime() : null,
          },
          cells: {
            company: (
              <Link href={`/companies/${c.id}`} className={`inline-flex items-center gap-2 ${linkClass}`}>
                <CompanyBadge look={c.look} />
                {c.name}
              </Link>
            ),
            hq: c.hq ? (
              <span className="inline-flex items-center gap-1.5 text-ink">
                <MapPin className="size-3.5 shrink-0 text-muted" aria-hidden />
                {c.hq}
              </span>
            ) : (
              <Link href={`/companies/${c.id}#about`} className="text-muted hover:text-accent-text hover:underline" title="Add the HQ on the company page">
                –
              </Link>
            ),
            jobs: c.jobs.length ? (
              <ul className="space-y-1">
                {c.jobs.map((j) => (
                  <li key={j.roleId} className="flex flex-wrap items-center gap-2">
                    <Link href={`/jobs/${j.roleId}`} className={linkClass}>
                      {j.title}
                    </Link>
                    <Chip>{STAGE_LABELS[j.stage]}</Chip>
                    <JobPaused hold={holds.get(j.roleId)} today={today} />
                    <RegionChips regions={j.regions} empty={null} />
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-muted">None yet</span>
            ),
            people: c.people ? (
              <Link href={`/companies/${c.id}#people`} className={linkClass}>
                {c.people}
              </Link>
            ) : (
              <span className="text-muted">0</span>
            ),
            pack: packs.has(c.id) ? (
              <ButtonLink
                title={`Open ${c.name}'s interview pack`}
                href={`/companies/${c.id}#pack`}
                variant="secondary"
                className="!min-h-8 !px-3"
                icon={<BookOpenCheck className="size-4" />}
              >
                Pack ({packs.get(c.id)})
              </ButtonLink>
            ) : (
              <span className="text-muted">–</span>
            ),
            brief: c.lastBriefAt ? (
              <Link href={`/companies/${c.id}#research`} className="hover:underline">
                <Chip tone="process">{dateFmt.format(c.lastBriefAt)}</Chip>
              </Link>
            ) : (
              <span className="text-muted">None yet</span>
            ),
            website: c.website ? (
              <a href={c.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-accent-text hover:underline">
                <ExternalLink className="size-3.5" aria-hidden />
                {new URL(c.website).hostname.replace(/^www\./, "")}
              </a>
            ) : (
              <span className="text-muted">–</span>
            ),
          },
        }))}
      />
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
        <Building2 className="size-3.5" aria-hidden />
        Companies are also added when you add a job or import a transcript for a new one.
      </p>
    </>
  );
}
