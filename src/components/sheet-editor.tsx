import { Save } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { Field, inputClass } from "@/components/ui";
import { extraSectionKeys, normalizeExtras } from "@/lib/cheatsheet/extras";
import { OTHER_SECTION, SECTIONS, sectionTitle } from "@/lib/cheatsheet/model";
import type { CheatSheetContent } from "@/lib/db/schema";
import { itemsToLines } from "@/lib/services/cheat-sheets";

/** The line-per-item editor for any cheat sheet. */
export function SheetEditor({ action, content }: { action: (form: FormData) => Promise<void>; content: CheatSheetContent }) {
  // A section the user can add shows here once it is on the sheet: added on the build form, or holding lines already.
  const added = new Set(extraSectionKeys(normalizeExtras({ keys: content.extras, custom: content.custom })));
  const shown = [...SECTIONS, OTHER_SECTION].filter((def) => !def.optional || added.has(def.key) || (content.sections[def.key]?.length ?? 0) > 0);
  return (
    <form action={action} className="space-y-4">
      <p className="text-sm text-muted">One line per item. For a labeled line write &quot;label :: text&quot;. Lines you leave alone keep their facts and sources.</p>
      <Field label="Headline">
        <input name="headline" defaultValue={content.headline} maxLength={300} className={inputClass} />
      </Field>
      <Field label="Tags" hint="comma separated, up to 4">
        <input name="pills" defaultValue={content.pills.join(", ")} maxLength={300} className={inputClass} />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        {shown.map((def) => (
          <Field key={def.key} label={sectionTitle(def, content)} hint={`up to ${def.maxItems}`}>
            <textarea
              name={`s_${def.key}`}
              rows={Math.min(8, Math.max(2, (content.sections[def.key]?.length ?? 0) + 1))}
              defaultValue={itemsToLines(content.sections[def.key] ?? [])}
              className={`${inputClass} text-sm`}
            />
          </Field>
        ))}
      </div>
      <SubmitButton title="Save your edits to the sheet" icon={<Save />} pending="Saving…">
        Save changes
      </SubmitButton>
    </form>
  );
}
