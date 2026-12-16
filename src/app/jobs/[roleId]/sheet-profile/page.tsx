import { ArrowLeft, ClipboardList, Layers } from "lucide-react";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { companies, roles } from "@/lib/db/schema";
import { backToJobLabel, jobCrumbs, jobHref } from "@/lib/links";
import { getJobProfileState, listSavedProfiles, targetKey } from "@/lib/services/role-profiles";
import { ProfileBuilder } from "./builder";

export const dynamic = "force-dynamic";

export default async function SheetProfilePage({ params, searchParams }: { params: Promise<{ roleId: string }>; searchParams: Promise<{ step?: string; ok?: string; error?: string }> }) {
  const { roleId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const job = db
    .select({ title: roles.title, companyId: roles.companyId, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(eq(roles.id, roleId))
    .get();
  if (!job) notFound();
  const state = getJobProfileState(db, roleId);
  const hasKey = (await claudeStatus()).ready;

  return (
    <ProfileBuilder
      target={targetKey({ kind: "job", id: roleId })}
      kind="job"
      profile={state.profile}
      saved={listSavedProfiles(db)}
      hasKey={hasKey}
      step={Number(sp.step) || 0}
      ok={sp.ok}
      error={sp.error}
      link={state.role ? { roleId: state.role.id, roleName: state.role.name, own: state.own } : null}
      jobTitle={job.title}
      header={
        <PageHeader
          crumbs={jobCrumbs({ id: roleId, title: job.title, company: job.company, companyId: job.companyId })}
          title="Cheat sheet structure"
          icon={<Layers className="size-7 text-accent-text" aria-hidden />}
          actions={
            <div className="flex flex-wrap items-center gap-4">
              <Link href={jobHref(roleId)} title={`Open the ${job.title} job page`} className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
                <ArrowLeft className="size-4" aria-hidden />
                {backToJobLabel(job.company)}
              </Link>
              <Link href="/cheat-sheets" title="Open the list of every cheat sheet" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
                <ClipboardList className="size-4" aria-hidden />
                All cheat sheets
              </Link>
            </div>
          }
        >
          Tell the app what kind of job this is, and every cheat sheet for it is written for that role: what your stories are called, which numbers lead, what the bottom band holds,
          and which sections are on. Six steps, closed until you open one.
        </PageHeader>
      }
    />
  );
}
