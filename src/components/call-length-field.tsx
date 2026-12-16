import { Field, inputClass } from "@/components/ui";
import { CALL_MINUTES } from "@/lib/jobs/call-length";

/**
 * How long the call is booked for, typed where the date and time are set.
 * Over-time on a transcript is measured against it; blank leaves the run of
 * show's total to stand in.
 */
export function CallLengthField({ defaultValue, hint = "minutes, optional" }: { defaultValue?: number | null; hint?: string }) {
  return (
    <Field label="Length" hint={hint}>
      <input
        name="durationMinutes"
        type="number"
        inputMode="numeric"
        min={CALL_MINUTES.min}
        max={CALL_MINUTES.max}
        step={5}
        placeholder="45"
        defaultValue={defaultValue ?? ""}
        title="How long the call is booked for, in minutes. Time past it shows as over time on the transcript."
        className={inputClass}
      />
    </Field>
  );
}
