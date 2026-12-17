"use client";

import { Flag, Info, Save } from "lucide-react";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { StatusSelect } from "@/components/status-select";
import { inputClass } from "@/components/ui";
import { JOB_OUTCOMES, JOB_STAGES, type JobOutcome, type JobStage } from "@/lib/db/schema";

/** An outcome only makes sense once the job reaches one of these stages. */
const OUTCOME_STAGES: readonly JobStage[] = ["offer", "closed"];

const OUTCOME_HINT = "Set an outcome once you reach Offer or Closed.";

/** The Status card's save: a bordered icon button in the title row that spins while saving. */
function SaveIconButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      title="Save the job's stage, outcome and pay"
      aria-label="Save status"
      aria-busy={pending}
      disabled={pending}
      className="grid size-9 place-items-center rounded-md border border-line-2 bg-surface text-ink hover:bg-surface-2 disabled:opacity-50"
    >
      {pending ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Save className="size-4" aria-hidden />}
    </button>
  );
}

/**
 * The job's stage, outcome and pay. Stage and Outcome share a row; Outcome
 * shows only at Offer or Closed, or when one is already set, so a saved
 * outcome is never hidden and cleared without the user seeing it.
 */
export function StatusCard({
  action,
  stage,
  outcome,
  pay,
}: {
  action: (form: FormData) => Promise<void>;
  stage: JobStage;
  outcome: JobOutcome | null;
  pay: string | null;
}) {
  const [current, setCurrent] = useState<JobStage>(stage);
  const showOutcome = OUTCOME_STAGES.includes(current) || outcome !== null;
  return (
    <section className="card overflow-hidden rounded-xl border border-line bg-surface">
      <form action={action}>
        <div className="card-bar flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            <span className="text-accent-text [&_svg]:size-5" aria-hidden>
              <Flag />
            </span>
            Status
          </h2>
          <SaveIconButton />
        </div>
        <div className="space-y-4 p-5">
          <div className="flex gap-2.5">
            <div className={showOutcome ? "shrink-0" : "min-w-0 flex-1"}>
              <div className="flex items-center gap-1.5 text-sm font-bold text-ink">
                Stage
                <span tabIndex={0} title={OUTCOME_HINT} aria-label={OUTCOME_HINT} className="inline-flex cursor-help rounded text-muted hover:text-ink focus:text-ink focus:outline-none">
                  <Info className="size-3.5" aria-hidden />
                </span>
              </div>
              <div className="mt-1.5">
                <StatusSelect kind="stage" name="stage" label="Stage" values={JOB_STAGES} defaultValue={stage} compact={showOutcome} onChange={(v) => setCurrent(v as JobStage)} />
              </div>
            </div>
            {showOutcome ? (
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-ink">Outcome</div>
                <div className="mt-1.5">
                  <StatusSelect kind="outcome" name="outcome" label="Outcome" values={JOB_OUTCOMES} defaultValue={outcome} compact />
                </div>
              </div>
            ) : (
              <input type="hidden" name="outcome" value="" />
            )}
          </div>
          <label className="block text-sm">
            <span className="font-bold text-ink">Pay</span>
            <input name="pay" maxLength={200} defaultValue={pay ?? ""} autoComplete="off" className={`${inputClass} mt-1.5`} placeholder="$180k base + 15% bonus" />
          </label>
        </div>
      </form>
    </section>
  );
}
