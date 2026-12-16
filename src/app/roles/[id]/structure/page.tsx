import { ArrowLeft, Layers } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProfileBuilder } from "@/app/jobs/[roleId]/sheet-profile/builder";
import { PageHeader } from "@/components/ui";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { getSavedProfile, targetKey } from "@/lib/services/role-profiles";

export const dynamic = "force-dynamic";

/** The cheat sheet structure builder on a role: what every job that follows the role puts on its sheets. */
export default async function RoleStructurePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ step?: string; ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const role = getSavedProfile(ctx.database.db, id);
  if (!role) notFound();
  const hasKey = (await claudeStatus()).ready;
  const back = `/roles/${encodeURIComponent(id)}`;

  return (
    <ProfileBuilder
      target={targetKey({ kind: "role", id })}
      kind="role"
      profile={role.profile}
      saved={[]}
      hasKey={hasKey}
      step={Number(sp.step) || 0}
      ok={sp.ok}
      error={sp.error}
      header={
        <PageHeader
          crumbs={[{ label: "Jobs", href: "/jobs" }, { label: "Roles", href: "/roles" }, { label: role.name, href: back }, { label: "Cheat sheet structure" }]}
          title="Cheat sheet structure"
          icon={<Layers className="size-7 text-accent-text" aria-hidden />}
          actions={
            <Link href={back} title={`Back to the ${role.name} role`} className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
              <ArrowLeft className="size-4" aria-hidden />
              Back to {role.name}
            </Link>
          }
        >
          The structure every job of the {role.name} role puts on its cheat sheets: what your stories are called, which numbers lead, what the bottom band holds, and which sections are
          on. A job can keep its own version without changing the role.
        </PageHeader>
      }
    />
  );
}
