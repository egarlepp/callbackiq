import { CUSTOM_ASK_MAX, CUSTOM_TITLE_MAX, EXTRA_SECTIONS, type SheetExtras } from "@/lib/cheatsheet/extras";
import { inputClass } from "@/components/ui";

/**
 * The "Add sections" part of a build form: the catalog as checkboxes and one
 * section of the user's own. Posts `extrasForm=1` so the action knows a
 * choice was made here (an empty one included), `extra` once per ticked
 * section, and `customTitle` / `customAsk`.
 */
export function SheetExtrasPicker({ chosen, search }: { chosen: SheetExtras; search: boolean }) {
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3">
      <legend className="px-1 text-sm font-bold text-ink">Add sections</legend>
      <input type="hidden" name="extrasForm" value="1" />
      <p className="text-xs text-muted">
        On top of what this round&apos;s page already has. Each one makes the page longer; the sheet warns when it runs past one printed page.
        {search ? " A section that saved research does not cover adds a short web search." : " No web search here: a section the saved research does not cover stays empty."}
      </p>
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {EXTRA_SECTIONS.map((e) => (
          <label key={e.key} className="flex items-start gap-2 text-sm" title={e.hint}>
            <input type="checkbox" name="extra" value={e.key} defaultChecked={chosen.keys.includes(e.key)} className="mt-1 size-4 accent-[var(--accent)]" />
            <span>
              {e.label}
              <span className="block text-xs text-muted">{e.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="space-y-1 border-t border-line pt-2">
        <label className="block text-sm font-bold text-ink">
          Your own section
          <input name="customTitle" defaultValue={chosen.custom?.title ?? ""} maxLength={CUSTOM_TITLE_MAX} placeholder="Title, such as Partner ecosystem" className={`${inputClass} mt-1 font-normal`} />
        </label>
        <label className="block text-sm">
          <span className="sr-only">What you want in your own section</span>
          <textarea
            name="customAsk"
            defaultValue={chosen.custom?.ask ?? ""}
            maxLength={CUSTOM_ASK_MAX}
            rows={2}
            placeholder="What you want in it, such as: their main resellers and how they sell with them"
            className={`${inputClass} text-sm`}
          />
        </label>
        <p className="text-xs text-muted">
          Leave the request empty for no section of your own. Your words go to Claude with the rest of the prompt, so keep pay and contact details out. Its
          lines follow the same rules as company sections (a figure needs a source) but have no checks of their own.
        </p>
      </div>
    </fieldset>
  );
}
