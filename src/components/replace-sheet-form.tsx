import { Upload } from "lucide-react";
import { replaceSheetAction } from "@/app/cheat-sheets/actions";
import { Field, inputClass } from "./ui";
import { SubmitButton } from "./submit-button";

/** Swaps a cheat sheet for a newer version, keeping its name, round and date. `back` is the page to return to. */
export function ReplaceSheetForm({ sheetId, back }: { sheetId: string; back: string }) {
  return (
    <form action={replaceSheetAction.bind(null, sheetId)} className="space-y-3 text-sm">
      <input type="hidden" name="back" value={back} />
      <p className="text-muted">
        The new version takes this sheet&apos;s place, with the same name, round and date. The version it replaces is kept until your next change to the
        sheet, so you can undo.
      </p>
      <Field label="New version" hint=".html, .pdf, .md, .txt or .json, up to 5 MB">
        <input name="file" type="file" accept=".html,.htm,.pdf,.md,.markdown,.txt,.json" className="text-sm" />
      </Field>
      <Field label="Or paste it">
        <textarea name="text" rows={4} className={inputClass} />
      </Field>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="sort" value="1" className="mt-0.5 size-4 accent-[var(--accent)]" />
        <span>If the file has no clear sections (a PDF, say), let the AI sort it into them, word for word. A few cents.</span>
      </label>
      <SubmitButton title="Put the new version in place of this cheat sheet" icon={<Upload />} pending="Replacing…">
        Replace sheet
      </SubmitButton>
    </form>
  );
}
