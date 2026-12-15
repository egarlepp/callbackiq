import { Field, inputClass } from "@/components/ui";

export interface PersonDefaults {
  name?: string;
  title?: string | null;
  interviewRole?: string | null;
  team?: string | null;
  linkedinUrl?: string | null;
  notes?: string | null;
}

/** The inputs for a person; the role box suggests the shared list of roles in the process. */
export function PersonFields({
  defaults = {},
  rolesListId,
  nameInput,
}: {
  defaults?: PersonDefaults;
  rolesListId: string;
  /** Replaces the plain name box (the add form checks the name as you type). */
  nameInput?: React.ReactNode;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Name">
        {nameInput ?? <input name="name" required maxLength={120} defaultValue={defaults.name} className={inputClass} autoComplete="off" />}
      </Field>
      <Field label="Job title" hint="optional">
        <input name="title" maxLength={160} defaultValue={defaults.title ?? ""} className={inputClass} placeholder="VP, Solutions Engineering" autoComplete="off" />
      </Field>
      <Field label="Role in the process" hint="pick or type">
        <input name="interviewRole" list={rolesListId} maxLength={60} defaultValue={defaults.interviewRole ?? ""} className={inputClass} placeholder="Hiring manager" autoComplete="off" />
      </Field>
      <Field label="Team" hint="optional, groups people">
        <input name="team" maxLength={80} defaultValue={defaults.team ?? ""} className={inputClass} placeholder="Sales Engineering" autoComplete="off" />
      </Field>
      <Field label="LinkedIn link" hint="optional">
        <input name="linkedinUrl" type="text" inputMode="url" maxLength={500} defaultValue={defaults.linkedinUrl ?? ""} className={inputClass} placeholder="https://www.linkedin.com/in/…" autoComplete="off" />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Notes" hint="how they interview, what they care about; never sent anywhere">
          <textarea name="notes" rows={3} maxLength={4000} defaultValue={defaults.notes ?? ""} className={inputClass} />
        </Field>
      </div>
    </div>
  );
}
