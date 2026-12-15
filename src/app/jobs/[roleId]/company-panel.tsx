import { Briefcase, Building2, ChevronDown, ExternalLink, Globe, MapPin, MessagesSquare, Newspaper, NotebookPen, Sparkles, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { CompanyBadge } from "@/components/company-badge";
import { PlainMarkdown } from "@/components/plain-markdown";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Chip } from "@/components/ui";
import { briefPeople, splitBriefLead } from "@/lib/companies/brief-people";
import { similarPeople } from "@/lib/companies/match";
import { addBriefPersonAction } from "../actions";
import type { AppDatabase } from "@/lib/db/client";
import { STAGE_LABELS, STAGE_TONES } from "@/lib/jobs/labels";
import { companyHref, personHref } from "@/lib/links";
import { companyKpis, getCompanyPage, groupPeopleByRole, type CompanyKpis, type CompanyPage } from "@/lib/services/companies";
import type { JobProject } from "@/lib/services/jobs";
import { getCompanyResearch, type BriefView } from "@/lib/services/research";

const DAY_MS = 86_400_000;
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** What the job page's "This company" tab shows: read from the company page, never copied. */
export interface CompanyAbout {
  page: CompanyPage;
  kpi: CompanyKpis;
  brief: BriefView | null;
  roleId: string;
}

export function companyAbout(db: AppDatabase, companyId: string, roleId: string, today: string): CompanyAbout | null {
  const page = getCompanyPage(db, companyId, today);
  if (!page) return null;
  const research = getCompanyResearch(db, companyId);
  return { page, kpi: companyKpis(db, companyId, today), brief: research?.briefs[0] ?? null, roleId };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function Heading({ icon, children, aside }: { icon: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
      <span className="inline-flex items-center gap-1.5 font-bold text-ink">
        <span className="text-accent-text [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        {children}
      </span>
      {aside ? <span className="text-xs text-muted">{aside}</span> : null}
    </div>
  );
}

export function CompanyPanel({ job, about }: { job: JobProject; about: CompanyAbout | null }) {
  if (!job.companyId || !about) {
    return <p className="text-sm text-muted">This job has no company yet. Pick one under Edit details on the This job tab and its page fills this in.</p>;
  }
  const { page: c, kpi, brief } = about;
  const href = companyHref(c.id);
  const people = groupPeopleByRole(c.people).flatMap((g) => g.people);
  const otherJobs = c.jobs.filter((j) => j.roleId !== about.roleId);
  const ageDays = brief ? Math.floor((Date.now() - brief.fetchedAt.getTime()) / DAY_MS) : null;
  const met = people.filter((p) => p.rounds.length > 0).length;
  const { lead, rest } = brief ? splitBriefLead(brief.markdown) : { lead: "", rest: "" };
  // People the brief names who are not on file yet (a same or similar name counts as on file).
  const suggested = brief ? briefPeople(brief.markdown).filter((p) => similarPeople(p.name, people).length === 0) : [];

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="inline-flex items-center gap-2">
          <CompanyBadge look={c.look} size="sm" label={c.look.space} />
          <span className="font-bold text-ink">{c.look.space}</span>
        </span>
        {c.hq ? (
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="size-4 text-accent-text" aria-hidden />
            <span className="font-bold text-ink">HQ</span> {c.hq}
          </span>
        ) : null}
        {c.website ? (
          <a href={c.website} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline">
            <Globe className="size-4" aria-hidden />
            {hostOf(c.website)}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        ) : null}
        <Link href={href} title={`Open the ${c.name} company page`} className="ml-auto inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline">
          <Building2 className="size-4" aria-hidden />
          Open company page
        </Link>
      </div>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        {[
          { k: "Jobs here", v: `${kpi.openJobs} open`, d: kpi.totalJobs > kpi.openJobs ? `${kpi.totalJobs} in all` : kpi.furthestStage ? `furthest: ${STAGE_LABELS[kpi.furthestStage]}` : null },
          { k: "Interviews", v: `${kpi.interviewsDone} done`, d: `${kpi.interviewsAhead} ahead` },
          { k: "People", v: `${kpi.people} on file`, d: `${met} met so far` },
          { k: "Questions asked here", v: String(kpi.questionsAsked), d: "across all jobs" },
        ].map((m) => (
          <div key={m.k} className="bg-surface px-3.5 py-2.5">
            <dt className="text-xs font-semibold text-muted">{m.k}</dt>
            <dd className="text-base font-bold text-ink">{m.v}</dd>
            {m.d ? <dd className="text-xs text-muted">{m.d}</dd> : null}
          </div>
        ))}
      </dl>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-5">
          <div>
            <Heading icon={<NotebookPen />} aside="your notes; Claude can see them">
              About the company
            </Heading>
            {c.notes ? (
              <p className="whitespace-pre-wrap">{c.notes}</p>
            ) : (
              <p className="text-muted">
                No notes yet.{" "}
                <Link href={`${href}?edit=about#about`} className="font-semibold text-accent-text underline">
                  Add them on the company page
                </Link>
              </p>
            )}
          </div>

          <div>
            <Heading
              icon={<Newspaper />}
              aside={brief ? `${dayFmt.format(brief.fetchedAt)}${brief.roleTitle ? ` · for ${brief.roleTitle}` : ""} · ${brief.sources.length} sources` : undefined}
            >
              Research brief
            </Heading>
            {brief ? (
              <>
                {ageDays !== null && ageDays > 30 ? <Banner tone="warn">This brief is {ageDays} days old. Write a fresh one before the interview.</Banner> : null}
                <div className="rounded-lg border border-line bg-surface-2 px-4 py-3">
                  <PlainMarkdown markdown={lead} />
                  {rest ? (
                    <details className="group/more mt-3">
                      <summary
                        title="Show the rest of the research brief"
                        className="inline-flex cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-accent-text hover:underline [&::-webkit-details-marker]:hidden"
                      >
                        <ChevronDown className="size-4 transition-transform group-open/more:rotate-180" aria-hidden />
                        <span className="group-open/more:hidden">Read more</span>
                        <span className="hidden group-open/more:inline">Show less</span>
                      </summary>
                      <div className="mt-1">
                        <PlainMarkdown markdown={rest} />
                      </div>
                    </details>
                  ) : null}
                </div>
                <p className="mt-2 text-xs">
                  <Link href={`${href}#research`} className="font-semibold text-accent-text underline">
                    Sources, older briefs and a fresh brief on the company page
                  </Link>
                </p>
              </>
            ) : (
              <p className="text-muted">
                No research brief yet.{" "}
                <Link href={`${href}#research`} className="font-semibold text-accent-text underline">
                  Research the company with Claude
                </Link>
              </p>
            )}
          </div>
        </div>

        <div className="space-y-5">
          <div>
            <Heading icon={<Users />} aside={`${people.length}`}>
              People here
            </Heading>
            {people.length ? (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {people.map((p) => (
                  <li key={p.id} className="px-3 py-2">
                    <Link href={personHref(c.id, p.id)} className="font-bold text-ink hover:text-accent-text hover:underline">
                      {p.name}
                    </Link>
                    {p.title ? <span className="block text-xs text-muted">{p.title}</span> : null}
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {p.interviewRole ? <Chip>{p.interviewRole}</Chip> : null}
                      {p.rounds.length ? <Chip tone="product">Met in {p.rounds[p.rounds.length - 1]?.name}</Chip> : <Chip>Not met yet</Chip>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">No one on file yet.</p>
            )}
            {suggested.length ? (
              <div className="mt-3">
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-muted">
                  <Sparkles className="size-3.5 text-accent-text" aria-hidden />
                  Named in the research brief, not on file yet
                </div>
                <ul className="divide-y divide-line rounded-lg border border-dashed border-line-2">
                  {suggested.map((p) => (
                    <li key={p.name} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block font-bold text-ink">{p.name}</span>
                        {p.title ? <span className="block text-xs text-muted">{p.title}</span> : null}
                      </span>
                      <form action={addBriefPersonAction.bind(null, about.roleId)} className="shrink-0">
                        <input type="hidden" name="name" value={p.name} />
                        <input type="hidden" name="title" value={p.title ?? ""} />
                        <SubmitButton title={`Add ${p.name} to ${c.name}'s people`} icon={<UserPlus />} variant="secondary" pending="Adding…">
                          Add to People
                        </SubmitButton>
                      </form>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <div>
            <Heading icon={<Briefcase />} aside={`${otherJobs.length}`}>
              Other jobs here
            </Heading>
            {otherJobs.length ? (
              <ul className="space-y-1.5">
                {otherJobs.map((j) => (
                  <li key={j.roleId} className="flex items-center justify-between gap-2">
                    <Link href={`/jobs/${j.roleId}`} className="min-w-0 truncate font-semibold text-accent-text hover:underline">
                      {j.title}
                    </Link>
                    <Chip tone={STAGE_TONES[j.stage]}>{STAGE_LABELS[j.stage]}</Chip>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">Only this one.</p>
            )}
          </div>

          <p className="inline-flex items-center gap-1.5 text-xs text-muted">
            <MessagesSquare className="size-3.5" aria-hidden />
            Edits happen on the company page, so every job there stays in step.
          </p>
        </div>
      </div>
    </div>
  );
}
