"use client";

import { useState } from "react";
import { JobPicker } from "@/components/job-picker";
import { Field, selectClass } from "@/components/ui";
import type { JobOption } from "@/lib/services/jobs";

/**
 * A job picker with a second list of that job's interviews (`roundId`),
 * for tying something to one interview. The interview list follows the job
 * picked; a job added from the picker's dialog has no interviews yet. An
 * option's id may also be "step:<id>", a round of the job's hiring process.
 */
export function JobInterviewPicker({
  jobs,
  rounds,
  jobLabel = "Tie it to a job",
  emptyLabel = "No job",
  noInterviewLabel = "No, not one of its interviews",
  pickLabel = "For an interview",
  onPick,
}: {
  jobs: readonly JobOption[];
  /** Interviews by job id, each with a display label. */
  rounds: Readonly<Record<string, readonly { id: string; label: string }[]>>;
  jobLabel?: string;
  emptyLabel?: string;
  noInterviewLabel?: string;
  pickLabel?: string;
  /** Called with the interview or round picked, and with "" when there is none, such as after another job is picked. */
  onPick?: (id: string) => void;
}) {
  const [roleId, setRoleId] = useState("");
  const options = rounds[roleId] ?? [];
  return (
    <>
      <div className="min-w-0">
        <JobPicker
          jobs={jobs}
          label={jobLabel}
          emptyLabel={emptyLabel}
          onChange={(id) => {
            setRoleId(id);
            onPick?.("");
          }}
        />
      </div>
      <div className="min-w-0">
        <Field
          label={pickLabel}
          hint={roleId ? "optional" : "pick a job first"}
        >
          <select
            key={roleId}
            name="roundId"
            defaultValue=""
            onChange={(e) => onPick?.(e.target.value)}
            disabled={!options.length}
            className={`${selectClass} w-full`}
          >
            <option value="">
              {options.length
                ? noInterviewLabel
                : roleId
                  ? "This job has no interviews yet"
                  : "Pick a job first"}
            </option>
            {options.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </>
  );
}
