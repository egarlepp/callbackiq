"use client";

import { CalendarCheck } from "lucide-react";
import { useState } from "react";
import { Field, inputClass, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export interface AssignJobOption {
  roleId: string;
  label: string;
  /** The job's open rounds (no interview yet), in process order. */
  steps: readonly { id: string; label: string }[];
}

/**
 * Assigns one calendar event to a job, either booking one of the job's open
 * rounds or adding a new round by name. The suggested job and round, if any,
 * are pre-selected, but nothing is saved until the user clicks the button.
 */
export function AssignForm({
  action,
  uid,
  jobs,
  suggestedRoleId,
  suggestedStepId,
  roundName,
  interviewers,
  view,
}: {
  action: (form: FormData) => Promise<void>;
  uid: string;
  jobs: readonly AssignJobOption[];
  suggestedRoleId: string | null;
  suggestedStepId: string | null;
  roundName: string;
  interviewers: readonly string[];
  /** The page's current query, so the page comes back the same way after saving. */
  view: string;
}) {
  const [job, setJob] = useState<string>(suggestedRoleId ?? (jobs.length ? "" : "new"));
  const steps = jobs.find((j) => j.roleId === job)?.steps ?? [];
  const firstStep = (roleId: string) => jobs.find((j) => j.roleId === roleId)?.steps[0]?.id ?? "other";
  const [step, setStep] = useState<string>(suggestedStepId ?? (suggestedRoleId ? firstStep(suggestedRoleId) : "other"));
  const naming = job === "new" || job === "" || !steps.length || step === "other";

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="uid" value={uid} />
      <input type="hidden" name="view" value={view} />
      <Field label="Job">
        <select
          name="roleId"
          required
          value={job}
          onChange={(e) => {
            setJob(e.target.value);
            setStep(firstStep(e.target.value));
          }}
          className={`${selectClass} w-full`}
        >
          <option value="" disabled>
            Choose a job…
          </option>
          {jobs.map((j) => (
            <option key={j.roleId} value={j.roleId}>
              {j.label}
              {j.roleId === suggestedRoleId ? " (suggested)" : ""}
            </option>
          ))}
          <option value="new">New job…</option>
        </select>
      </Field>
      {job === "new" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company">
            <input name="company" required maxLength={120} className={inputClass} />
          </Field>
          <Field label="Role title">
            <input name="role" required maxLength={120} className={inputClass} />
          </Field>
        </div>
      ) : null}
      {job && job !== "new" && steps.length ? (
        <Field label="Round" hint="from the job's hiring steps">
          <select name="stepId" value={step} onChange={(e) => setStep(e.target.value)} className={`${selectClass} w-full`}>
            {steps.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} (to schedule)
              </option>
            ))}
            <option value="other">Another round…</option>
          </select>
        </Field>
      ) : null}
      {naming ? (
        <Field label={steps.length && job !== "new" ? "Round name" : "Round"} hint={job && job !== "new" && !steps.length ? "the job has no open rounds; this adds one" : undefined}>
          <input name="roundName" list="round-names" required maxLength={80} defaultValue={roundName} className={inputClass} />
        </Field>
      ) : null}
      <Field label="Interviewers" hint="comma separated; edit as needed">
        <input name="interviewers" defaultValue={interviewers.join(", ")} className={inputClass} />
      </Field>
      <SubmitButton title="Add this invite to the job and round you picked" icon={<CalendarCheck />} pending="Adding…" disabled={job === ""}>
        Add to job
      </SubmitButton>
    </form>
  );
}
