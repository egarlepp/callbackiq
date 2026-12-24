import { selectClass } from "@/components/ui";
import { INTERVIEWER_STYLES } from "@/lib/services/mock-style";

/** The interviewer's style as a small dropdown, where the full choice would take too much room. */
export function StyleSelect({ label, hasKey = true }: { label: string; hasKey?: boolean }) {
  return (
    <select name="style" aria-label={label} title={INTERVIEWER_STYLES.map((s) => `${s.label}: ${s.hint}`).join("\n")} defaultValue={hasKey ? "standard" : "none"} className={selectClass}>
      {INTERVIEWER_STYLES.map((s) => (
        <option key={s.value} value={s.value} disabled={!hasKey && s.value !== "none"}>
          {s.label}
        </option>
      ))}
    </select>
  );
}
