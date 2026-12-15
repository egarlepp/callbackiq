"use client";

import { CalendarCheck } from "lucide-react";
import { useState } from "react";
import { Field, inputClass, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export interface AssignJobOption {
  roleId: string;
  label: string;
}

/**
 * Assigns one calendar event to a job. The suggested job, if any, is
 * pre-selected, but nothing is saved until the user clicks the button.
 */
export function AssignForm({
  action,
  uid,
  jobs,
  suggestedRoleId,
  roundName,
  interviewers,
}: {
  action: (form: FormData) => Promise<void>;
  uid: string;
  jobs: readonly AssignJobOption[];
  suggestedRoleId: string | null;
  roundName: string;
  interviewers: readonly string[];
}) {
  const [job, setJob] = useState<string>(suggestedRoleId ?? (jobs.length ? "" : "new"));
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="uid" value={uid} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Job">
          <select name="roleId" required value={job} onChange={(e) => setJob(e.target.value)} className={`${selectClass} w-full`}>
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
        <Field label="Interview">
          <input name="roundName" list="round-names" required maxLength={80} defaultValue={roundName} className={inputClass} />
        </Field>
        {job === "new" ? (
          <>
            <Field label="Company">
              <input name="company" required maxLength={120} className={inputClass} />
            </Field>
            <Field label="Role title">
              <input name="role" required maxLength={120} className={inputClass} />
            </Field>
          </>
        ) : null}
        <div className="sm:col-span-2">
          <Field label="Interviewers" hint="comma separated; edit as needed">
            <input name="interviewers" defaultValue={interviewers.join(", ")} className={inputClass} />
          </Field>
        </div>
      </div>
      <SubmitButton title="Add this invite to the job you picked" icon={<CalendarCheck />} pending="Adding…" disabled={job === ""}>
        Add to job
      </SubmitButton>
    </form>
  );
}
