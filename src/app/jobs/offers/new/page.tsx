import { ArrowRight } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { JobPicker } from "@/components/job-picker";
import { ButtonLink, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { localIsoDate } from "@/lib/jobs/calendar";
import { jobOptions, listJobs } from "@/lib/services/jobs";
import { pickOfferJobAction } from "../actions";

export const dynamic = "force-dynamic";

/** An offer belongs to a job, so adding one starts with the job. */
export default async function AddOfferPage() {
  const { db } = (await requireUnlocked()).database;
  const closed = new Set(listJobs(db, localIsoDate(new Date())).flatMap((j) => (j.stage === "closed" ? [j.id] : [])));
  return (
    <>
      <PageHeader title="Add an offer" crumbs={[{ label: "Offers", href: "/jobs/offers" }]}>
        Pick the job that made it, or add the job first. Next you write down the terms. They stay on this computer.
      </PageHeader>
      <div className="max-w-3xl rounded-xl border border-line bg-surface p-6">
        <ActionForm
          action={pickOfferJobAction}
          submit={{ label: "Write down the terms", title: "Go to this job's Offer tab to write down what they offered", icon: <ArrowRight />, pending: "Opening…" }}
          extra={
            <ButtonLink href="/jobs/offers" title="Go back without adding an offer" variant="ghost">
              Cancel
            </ButtonLink>
          }
        >
          <JobPicker jobs={jobOptions(db).filter((j) => !closed.has(j.roleId))} required label="Which job made the offer?" />
        </ActionForm>
      </div>
    </>
  );
}
