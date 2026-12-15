import { ArrowLeft, BriefcaseBusiness } from "lucide-react";
import { notFound } from "next/navigation";
import { CompanyBadge } from "@/components/company-badge";
import { ThankYouPanel } from "@/components/thank-you-panel";
import { Banner, ButtonLink, PageHeader } from "@/components/ui";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import { interviewHref, jobCrumbs } from "@/lib/links";
import { noteRecipients, thankYouRound } from "@/lib/services/thank-you-notes";

export const dynamic = "force-dynamic";

/** One interview's thank-you notes, opened from the Thank-you notes table. */
export default async function InterviewThankYouPage({
  params,
  searchParams,
}: {
  params: Promise<{ roundId: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { roundId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const info = thankYouRound(db, roundId);
  if (!info) notFound();
  const hasKey = (await claudeStatus()).keySource !== null;
  const { round } = info;
  return (
    <>
      <PageHeader
        title={`Thank-you notes: ${info.company ?? info.jobTitle}`}
        crumbs={[
          { label: "Thank-you notes", href: "/thank-you-notes" },
          ...jobCrumbs({ id: round.roleId, title: info.jobTitle, company: info.company, companyId: info.companyId }).slice(1),
          { label: `Interview ${info.number}`, href: interviewHref(round.roleId, round.id) },
        ]}
        icon={<CompanyBadge look={info.look} size="md" />}
        actions={
          <>
            <ButtonLink title="Return to every thank-you note"
              href="/thank-you-notes"
              variant="secondary"
              icon={<ArrowLeft />}
            >
              All notes
            </ButtonLink>
            <ButtonLink title="Open the interview and its debrief"
              href={`/jobs/${round.roleId}?open=debrief-${round.id}#debrief-${round.id}`}
              variant="secondary"
              icon={<BriefcaseBusiness />}
            >
              Interview and debrief
            </ButtonLink>
          </>
        }
      >
        {info.jobTitle} · Interview #{info.number}, {round.name} ·{" "}
        {formatDate(round.date, true)}
        {round.time ? `, ${formatTime(round.time)}` : ""}
        {info.people.length ? (
          <>
            {" "}
            · With{" "}
            {info.people
              .map((p) => (p.detail ? `${p.name} (${p.detail})` : p.name))
              .join(", ")}
          </>
        ) : null}
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      <ThankYouPanel
        roundId={round.id}
        notes={round.thankYou}
        details={noteRecipients(db, round.id)}
        hasKey={hasKey}
        canDraft={Boolean(round.debrief || round.debriefDraft)}
        back={`/thank-you-notes/${round.id}`}
      />
    </>
  );
}
