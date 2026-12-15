import { NewJobForm } from "./job-form";
import { PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { isValidIsoDate } from "@/lib/jobs/calendar";
import { companyOptions } from "@/lib/services/companies";

export const dynamic = "force-dynamic";

export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ date?: string; company?: string }> }) {
  const ctx = await requireUnlocked();
  const sp = await searchParams;
  const date = sp.date && isValidIsoDate(sp.date) ? sp.date : undefined;
  return (
    <>
      <PageHeader title="Add a job" eyebrow="Jobs">
        The job keeps everything for this role together: interviews, job description, cover letter, transcripts, practice and
        research. Add its interviews on the job&apos;s page once it is saved, and they show on your calendar on Home.
      </PageHeader>
      <NewJobForm date={date} companies={companyOptions(ctx.database.db)} companyId={sp.company} />
    </>
  );
}
