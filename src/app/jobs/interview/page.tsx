import { CalendarPlus } from "lucide-react";
import { CallLengthField } from "@/components/call-length-field";
import Link from "next/link";
import { addInterviewAction } from "../actions";
import { JobPicker } from "@/components/job-picker";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Field, inputClass, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { isValidIsoDate, localIsoDate } from "@/lib/jobs/calendar";
import { ROUND_SUGGESTIONS } from "@/lib/jobs/labels";
import { interviewerRoleOptions, jobOptions } from "@/lib/services/jobs";
import { InterviewerRows } from "@/components/interviewer-rows";

export const dynamic = "force-dynamic";

/** Adds an interview to a job, from the Home calendar. The job comes first: pick it, or add it without leaving the page. */
export default async function AddInterviewPage({ searchParams }: { searchParams: Promise<{ date?: string; job?: string; error?: string }> }) {
  const ctx = await requireUnlocked();
  const sp = await searchParams;
  const jobs = jobOptions(ctx.database.db);
  const date = sp.date && isValidIsoDate(sp.date) ? sp.date : localIsoDate(new Date());
  return (
    <>
      <PageHeader title="Add an interview" eyebrow="Jobs">
        Pick the job it is for, or add the job first. The interview shows on your calendar on Home and on the job&apos;s page.{" "}
        <Link href="/jobs" className="font-semibold text-accent-text underline">
          All jobs
        </Link>
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <form action={addInterviewAction} className="max-w-3xl space-y-5 rounded-xl border border-line bg-surface p-6">
        <JobPicker jobs={jobs} required defaultValue={jobs.some((j) => j.roleId === sp.job) ? sp.job : ""} />
        <div className="grid gap-5 sm:grid-cols-[1fr_1fr_auto_9rem]">
          <Field label="Interview">
            <input name="roundName" list="round-names" defaultValue="Recruiter screen" required maxLength={80} className={inputClass} />
            <datalist id="round-names">
              {ROUND_SUGGESTIONS.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Field>
          <Field label="Date">
            <input name="date" type="date" required min="2000-01-01" defaultValue={date} className={inputClass} />
          </Field>
          <Field label="Time" hint="optional">
            <input name="time" type="time" className={inputClass} />
          </Field>
          <CallLengthField />
        </div>
        <InterviewerRows initial={[]} roles={interviewerRoleOptions(ctx.database.db)} />
        <Field label="Notes" hint="optional">
          <input name="notes" maxLength={4000} className={inputClass} />
        </Field>
        <SubmitButton title="Add this interview to the job" icon={<CalendarPlus />} pending="Adding…">
          Add interview
        </SubmitButton>
      </form>
    </>
  );
}
