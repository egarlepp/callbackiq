import { Briefcase, Building2, CalendarDays, ExternalLink, Globe, MapPin, MessageCircleQuestion, MessagesSquare, Newspaper, NotebookPen, Sparkles, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { CompanyBadge } from "@/components/company-badge";
import { SubmitButton } from "@/components/submit-button";
import { JobPaused } from "@/components/status-pill";
import { localIsoDate } from "@/lib/jobs/calendar";
import { Banner, Chip, MetricCard } from "@/components/ui";
import { briefPeople } from "@/lib/companies/brief-people";
import { BriefSections } from "@/components/brief-sections";
import { similarPeople } from "@/lib/companies/match";
import { eq } from "drizzle-orm";
import { addBriefPersonAction } from "../actions";
import { setBriefSectionUseAction } from "../prep-actions";
import { roles } from "@/lib/db/schema";
import type { AppDatabase } from "@/lib/db/client";
import { STAGE_LABELS, STAGE_TONES } from "@/lib/jobs/labels";
import { companyHref, personHref } from "@/lib/links";
import { companyKpis, getCompanyPage, groupPeopleByRole, type CompanyKpis, type CompanyPage } from "@/lib/services/companies";
import type { JobProject } from "@/lib/services/jobs";
import { addedNote, getCompanyResearch, type BriefView } from "@/lib/services/research";

const DAY_MS = 86_400_000;
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** What the job page's "This company" tab shows: read from the company page, never copied. */
export interface CompanyAbout {
  page: CompanyPage;
  kpi: CompanyKpis;
  brief: BriefView | null;
  roleId: string;
  /** The brief sections this job leaves out of what Claude sees, and out of its cheat sheets. */
  claudeOff: string[];
  sheetOff: string[];
}

export function companyAbout(db: AppDatabase, companyId: string, roleId: string, today: string): CompanyAbout | null {
  const page = getCompanyPage(db, companyId, today);
  if (!page) return null;
  const research = getCompanyResearch(db, companyId);
  const settings = db.select({ s: roles.briefSettings }).from(roles).where(eq(roles.id, roleId)).get()?.s;
  return {
    page,
    kpi: companyKpis(db, companyId, today),
    brief: research?.briefs[0] ?? null,
    roleId,
    claudeOff: settings?.researchOff ?? [],
    sheetOff: settings?.sheetOff ?? [],
  };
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
        <Link href={href} title={`Open the ${c.name} company page: research, people, every job there`} className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 font-bold text-white hover:brightness-110 dark:text-navy">
          <Building2 className="size-4" aria-hidden />
          Open company page
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          {
            k: "Jobs here",
            icon: Briefcase,
            href: `${href}#jobs`,
            title: `Every job at ${c.name}, on its company page`,
            v: `${kpi.openJobs} open`,
            d: kpi.totalJobs > kpi.openJobs ? `${kpi.totalJobs} in all` : kpi.furthestStage ? `furthest: ${STAGE_LABELS[kpi.furthestStage]}` : null,
          },
          {
            k: "Interviews",
            icon: CalendarDays,
            href: `/jobs/${about.roleId}?tab=interviews`,
            title: "This job's interviews",
            v: `${kpi.interviewsDone} done`,
            d: `${kpi.interviewsAhead} ahead`,
          },
          { k: "People", icon: Users, href: `${href}#people`, title: `The people on file at ${c.name}`, v: `${kpi.people} on file`, d: `${met} met so far` },
          {
            k: "Questions asked here",
            icon: MessageCircleQuestion,
            href: `/questions?company=${c.id}`,
            title: `The Question bank, showing questions asked at ${c.name}`,
            v: String(kpi.questionsAsked),
            d: "across all jobs",
          },
        ].map((m) => (
          <MetricCard key={m.k} label={m.k} icon={<m.icon />} value={m.v} detail={m.d ?? undefined} href={m.href} title={m.title} />
        ))}
      </div>

      {c.summary || c.founded || c.employees || c.ownership || c.ceo ? (
        <div className="rounded-lg border border-line px-4 py-3">
          {c.summary ? <p className="text-ink">{c.summary}</p> : null}
          <dl className={`flex flex-wrap gap-x-6 gap-y-1.5 ${c.summary ? "mt-2" : ""}`}>
            {[
              ["Founded", c.founded],
              ["Employees", c.employees],
              ["Ownership", c.ownership],
              ["CEO", c.ceo],
            ]
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="flex items-baseline gap-1.5">
                  <dt className="text-xs font-bold tracking-wider text-muted uppercase">{k}</dt>
                  <dd className="font-semibold text-ink">{v}</dd>
                </div>
              ))}
          </dl>
        </div>
      ) : null}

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
                  <BriefSections
                    markdown={brief.markdown}
                    prefix="job-company-brief"
                    additions={brief.additions.map((a) => ({ id: a.id, markdown: a.markdown, note: addedNote(a.createdAt) }))}
                    uses={{ claudeOff: about.claudeOff, sheetOff: about.sheetOff, set: setBriefSectionUseAction.bind(null, about.roleId) }}
                  />
                </div>
                <p className="mt-2 text-xs text-muted">
                  The two switches on each section are for this job only. <b className="text-ink">Claude sees</b> sends the section with this job&apos;s
                  answers, mock follow-ups and drafts; <b className="text-ink">Cheat sheets</b> lets a sheet for this job draw on it. Sections Dig deeper
                  added are marked with the day they were added.
                </p>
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
                    <span className="flex shrink-0 items-center gap-1.5">
                      <Chip tone={STAGE_TONES[j.stage]}>{STAGE_LABELS[j.stage]}</Chip>
                      <JobPaused hold={j.hold} today={localIsoDate(new Date())} />
                    </span>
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
