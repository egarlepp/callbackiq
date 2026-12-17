import { Field, inputClass, selectClass } from "@/components/ui";
import type { askTagChoices, AskQuestionRow } from "@/lib/services/ask-library";
import { TagPicker } from "./tag-picker";

export type AskTagChoices = ReturnType<typeof askTagChoices>;

/** The fields of one question to ask, shared by the Add, Edit and row panels. */
export function QuestionFields({ q, choices, idPrefix }: { q: AskQuestionRow | null; choices: AskTagChoices; idPrefix: string }) {
  return (
    <div className="space-y-4">
      <Field label="Question">
        <textarea name="text" required minLength={5} maxLength={300} rows={2} defaultValue={q?.text ?? ""} placeholder="What does success look like in the first 90 days?" className={inputClass} />
      </Field>
      <Field label="Why ask it" hint="optional: what you are listening for">
        <textarea name="why" maxLength={1000} rows={2} defaultValue={q?.why ?? ""} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Theme" hint="optional">
          <input name="theme" list={`${idPrefix}-themes`} maxLength={120} defaultValue={q?.theme ?? ""} placeholder="Pick or type" className={inputClass} />
          <datalist id={`${idPrefix}-themes`}>
            {choices.themes.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Field>
        <Field label="Company">
          <select name="companyId" defaultValue={q?.companyId ?? ""} className={selectClass}>
            <option value="">Any company</option>
            {choices.companies.map((c) => (
              <option key={c.id} value={c.id}>
                Only {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <TagPicker idPrefix={idPrefix} name="stage" legend="When in the process" hint="none ticked: any interview" choices={choices.stages} selected={q?.stages} />
      <TagPicker idPrefix={idPrefix} name="audience" legend="Who to ask" hint="roles or titles, such as VP Sales" choices={choices.audiences} selected={q?.audiences} />
      <TagPicker idPrefix={idPrefix} name="roleTag" legend="Kind of job" hint="matched to job titles; none ticked: any job" choices={choices.roles} selected={q?.roleTags} />
    </div>
  );
}
