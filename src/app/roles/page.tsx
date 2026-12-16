import { Briefcase, ChevronRight, MessageSquareText, Plus, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { CategoryChip } from "@/components/category-picker";
import { CoverageBar } from "@/components/coverage-bar";
import { RolesTabs } from "@/components/roles-tabs";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Card, inputClass, PageHeader, selectClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { INDUSTRIES, LEVELS, NAME_MAX } from "@/lib/cheatsheet/role-profile";
import { listRoles, unaddedListedRoles, type RoleSummary } from "@/lib/services/role-library";
import { addRoleAction } from "./actions";

export const dynamic = "force-dynamic";

function RoleCard({ role }: { role: RoleSummary }) {
  const core = role.categories.filter((c) => c.weight === "core" && !c.category.archived);
  return (
    <Link
      href={`/roles/${encodeURIComponent(role.id)}`}
      title={`Open the ${role.name} role: its categories, coverage, jobs and cheat sheet structure`}
      className="group flex flex-col gap-3 rounded-xl border border-line bg-surface p-5 transition-colors hover:border-accent"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-lg font-extrabold text-ink">
            <Users className="size-5 shrink-0 text-accent-text" aria-hidden />
            <span className="truncate">{role.name}</span>
          </p>
          <p className="mt-0.5 text-sm text-muted">{role.label}</p>
        </div>
        <ChevronRight className="mt-1 size-5 shrink-0 text-muted group-hover:text-accent-text" aria-hidden />
      </div>
      <div className="flex min-h-6 flex-wrap gap-1.5">
        {core.length ? (
          <>
            {core.slice(0, 5).map((c) => (
              <CategoryChip key={c.category.id} name={c.category.name} hex={c.category.hex} />
            ))}
            {core.length > 5 ? <span className="text-xs text-muted">+{core.length - 5} more</span> : null}
          </>
        ) : (
          <span className="text-xs text-muted">No core categories yet</span>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-end justify-between gap-3 border-t border-line pt-3 text-sm text-muted">
        <span className="inline-flex items-center gap-1.5" title="Jobs that use this role">
          <Briefcase className="size-4" aria-hidden />
          {role.jobs.length} {role.jobs.length === 1 ? "job" : "jobs"}
        </span>
        <span className="inline-flex items-center gap-1.5" title="Questions in this role's categories">
          <MessageSquareText className="size-4" aria-hidden />
          {role.questions} {role.questions === 1 ? "question" : "questions"}
        </span>
        <span className={`inline-flex items-center gap-1.5 ${role.gaps.length ? "text-danger" : ""}`} title="Core categories with no questions yet, or under half answered">
          <ShieldCheck className="size-4" aria-hidden />
          {role.gaps.length ? `${role.gaps.length} ${role.gaps.length === 1 ? "gap" : "gaps"}` : "No gaps"}
        </span>
        <CoverageBar coverage={role.coverage} label={role.questions ? `${role.verified} of ${role.questions} with a verified answer` : "No questions yet"} />
      </div>
    </Link>
  );
}

export default async function RolesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const list = listRoles(db);
  const unadded = unaddedListedRoles(db);

  return (
    <>
      <PageHeader title="Roles" eyebrow="Jobs">
        The kinds of job you go for. Each role holds the question categories its interviews test, how many of those questions you have a verified answer for, and the cheat sheet
        structure every job of that role follows.
      </PageHeader>
      <RolesTabs active="roles" />

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      {list.length ? (
        <div className="mb-6 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {list.map((r) => (
            <RoleCard key={r.id} role={r} />
          ))}
        </div>
      ) : (
        <Banner tone="info">No roles yet. Add the kind of job you are going for below, or save one from a job&apos;s cheat sheet structure.</Banner>
      )}

      <div id="add" className="scroll-mt-4">
        <Card title="Add a role" icon={<Plus />}>
          <form action={addRoleAction} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <label className="block text-sm font-bold text-ink">
                Start from
                <select name="base" defaultValue="" className={`${selectClass} mt-1 w-full font-normal`}>
                  <option value="">A role of my own (name it)</option>
                  {unadded.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-bold text-ink">
                Name
                <input name="name" maxLength={NAME_MAX} placeholder="Such as Sales engineering leader" className={`${inputClass} mt-1 font-normal`} />
                <span className="mt-1 block text-xs font-normal text-muted">Leave empty to use the listed role&apos;s name.</span>
              </label>
              <label className="block text-sm font-bold text-ink">
                Level
                <select name="level" defaultValue="ic" className={`${selectClass} mt-1 w-full font-normal`}>
                  {LEVELS.map((l) => (
                    <option key={l.key} value={l.key}>
                      {l.label} ({l.handsOn}% hands-on)
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-bold text-ink">
                Industry
                <select name="industry" defaultValue="" className={`${selectClass} mt-1 w-full font-normal`}>
                  <option value="">None</option>
                  {INDUSTRIES.map((i) => (
                    <option key={i.key} value={i.key}>
                      {i.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton icon={<Plus />} pending="Adding…" title="Add this role with the question categories its level usually tests and a starting cheat sheet structure">
                Add role
              </SubmitButton>
              <span className="text-xs text-muted">It starts with the categories that role and level usually test, which you can change.</span>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
