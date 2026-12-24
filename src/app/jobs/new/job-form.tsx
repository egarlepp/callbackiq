"use client";

import { BriefcaseBusiness } from "lucide-react";
import { useActionState, useState } from "react";
import { CompanyLookPicker } from "@/components/company-look-picker";
import { CompanyPicker, type CompanyChoice } from "@/components/company-picker";
import { createJobAction, type JobFormState } from "../actions";
import { JobRegionFields } from "@/components/job-region-fields";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Field, inputClass, selectClass } from "@/components/ui";
import { JOB_STAGES, WORK_ARRANGEMENTS } from "@/lib/db/schema";
import { ARRANGEMENT_LABELS, STAGE_LABELS } from "@/lib/jobs/labels";

const legendClass = "px-1 text-sm font-extrabold tracking-widest text-accent-text uppercase";

/**
 * Adds a job. Interviews are added afterwards on the job's page; a date picked
 * on the Home calendar is carried there to prefill the first one.
 */
export function NewJobForm({
  date,
  companies,
  companyId,
  company,
  role,
}: {
  date?: string;
  companies: readonly CompanyChoice[];
  companyId?: string;
  company?: string;
  role?: string;
}) {
  const [state, action] = useActionState<JobFormState, FormData>(createJobAction, {});
  const start = companies.find((c) => c.id === companyId) ?? null;
  const [pick, setPick] = useState<{ companyId: string | null; name: string; website: string | null }>({
    companyId: start?.id ?? null,
    name: start?.name ?? company ?? "",
    website: start?.website ?? null,
  });
  const isNewCompany = pick.companyId === null && pick.name.trim() !== "";
  return (
    <form action={action} className="max-w-3xl space-y-8">
      {state.error ? <Banner tone="error">{state.error}</Banner> : null}
      {date ? <input type="hidden" name="date" value={date} /> : null}

      <fieldset className="space-y-5 rounded-xl border border-line bg-surface p-6">
        <legend className={legendClass}>1 · The job</legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Company" hint="from your companies, or add a new one">
            <CompanyPicker companies={companies} defaultCompanyId={companyId} defaultName={company} names={{ id: "companyId", name: "company" }} onChange={setPick} />
          </Field>
          <Field label="Role title">
            <input name="role" required maxLength={120} defaultValue={role} className={inputClass} placeholder="Director of Solutions Engineering" />
          </Field>
          <Field label="Company link" hint="optional">
            <input
              key={pick.companyId ?? "new"}
              name="companyUrl"
              type="text"
              inputMode="url"
              maxLength={500}
              defaultValue={pick.website ?? ""}
              className={inputClass}
              placeholder="https://acme.example"
              autoComplete="off"
            />
          </Field>
          <Field label="Role link" hint="the job posting, optional">
            <input name="roleUrl" type="text" inputMode="url" maxLength={500} className={inputClass} placeholder="https://acme.example/careers/123" autoComplete="off" />
          </Field>
          <Field label="Work arrangement">
            <select name="workArrangement" defaultValue="" className={`${selectClass} w-full`}>
              <option value="">Not sure yet</option>
              {WORK_ARRANGEMENTS.map((a) => (
                <option key={a} value={a}>
                  {ARRANGEMENT_LABELS[a]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Stage">
            <select name="stage" defaultValue="applied" className={`${selectClass} w-full`}>
              {JOB_STAGES.filter((s) => s !== "closed").map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pay" hint="as you would write it">
            <input name="pay" maxLength={200} className={inputClass} placeholder="$180k base + 15% bonus" autoComplete="off" />
          </Field>
        </div>
        <JobRegionFields />
        {isNewCompany ? (
          <details className="rounded-lg border border-line p-4">
            <summary className="cursor-pointer text-sm font-bold text-ink">
              New company&apos;s icon and color <span className="font-semibold text-muted">· optional, tells companies apart on Home</span>
            </summary>
            <div className="mt-3">
              <CompanyLookPicker company={pick.name} names={{ icon: "companyIcon", color: "companyColor", touched: "companyLookSet" }} />
              <p className="mt-2 text-xs text-muted">Left alone, a new company gets the General icon and a color from its name. Change it later on the company&apos;s page.</p>
            </div>
          </details>
        ) : null}
      </fieldset>

      <fieldset className="space-y-5 rounded-xl border border-line bg-surface p-6">
        <legend className={legendClass}>2 · About it (optional)</legend>
        <div className="grid gap-5 md:grid-cols-2">
          <Field label="About the job" hint="your summary; the AI can see it">
            <textarea name="about" rows={5} maxLength={4000} className={inputClass} placeholder="Leads a team of 8 SEs across EMEA; reports to the CRO." />
          </Field>
          <Field label="What's in it for me" hint="private; never sent to the AI">
            <textarea name="whatsInItForMe" rows={5} maxLength={4000} className={inputClass} placeholder="Bigger team, a path to VP, a product I believe in." />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-5 rounded-xl border border-line bg-surface p-6">
        <legend className={legendClass}>3 · Documents (optional)</legend>
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3">
            <Field label="Job description" hint=".txt, .md, .docx or .pdf">
              <input name="jdFile" type="file" accept=".txt,.md,.markdown,.docx,.pdf" className="text-sm" />
            </Field>
            <Field label="Or paste it">
              <textarea name="jdText" rows={6} className={inputClass} />
            </Field>
          </div>
          <div className="space-y-3">
            <Field label="Cover letter you sent" hint=".txt, .md, .docx or .pdf">
              <input name="coverFile" type="file" accept=".txt,.md,.markdown,.docx,.pdf" className="text-sm" />
            </Field>
            <Field label="Or paste it">
              <textarea name="coverText" rows={6} className={inputClass} />
            </Field>
          </div>
        </div>
      </fieldset>

      <p className="text-xs text-muted">
        Everything here is encrypted on this computer. What you type under Pay, the cover letter and what&apos;s in it for you are never sent to the AI.
        If you already have this role at this company (from an import or a job description), the details are added to it.
      </p>
      <SubmitButton title="Encrypt and save the new job" icon={<BriefcaseBusiness />} pending="Encrypting…">
        Add job
      </SubmitButton>
    </form>
  );
}
