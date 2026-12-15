import Link from "next/link";
import { JobDescriptionForm } from "./jd-form";
import { PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { jobOptions } from "@/lib/services/jobs";
import { listTargetRoles } from "@/lib/services/targeting";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export default async function TargetingPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const ctx = await requireUnlocked();
  const jobs = jobOptions(ctx.database.db);
  const { job } = await searchParams;
  const roles = listTargetRoles(ctx.database.db);
  return (
    <>
      <PageHeader title="Job descriptions" eyebrow="Jobs">
        Add a job description and Claude pulls out the competencies the interviews will test, rates your question bank against them,
        and predicts questions the bank doesn&apos;t cover yet. Targeted practice then favors those questions, and scoring checks your
        answers against the role&apos;s competencies.
      </PageHeader>

      {roles.length ? (
        <section className="mb-10">
          <h2 className="mb-3 text-lg font-bold text-ink">Your targets</h2>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface px-5 text-sm">
            {roles.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <Link href={`/targeting/${r.id}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                  {r.title}
                  {r.company ? ` at ${r.company}` : ""}
                </Link>
                <span className="text-muted">
                  {r.analyzedAt
                    ? `${r.competencies} competencies, ${r.questions} questions · analyzed ${dateFmt.format(r.analyzedAt)}`
                    : "not analyzed yet"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h2 className="mb-3 text-lg font-bold text-ink">Add a job description</h2>
        <JobDescriptionForm jobs={jobs} defaultJob={jobs.some((j) => j.roleId === job) ? job : ""} />
      </section>
    </>
  );
}
