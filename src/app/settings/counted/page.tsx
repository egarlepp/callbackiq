import { MessageCircleWarning, RotateCcw, Ruler, Save } from "lucide-react";
import { saveWordListsAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, Field, inputClass, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { getWordLists } from "@/lib/services/settings";
import { DEFAULT_WORD_LISTS, MAX_LIST_WORDS } from "@/lib/text/delivery-facts";
import { SettingsShell } from "../settings-nav";

export const dynamic = "force-dynamic";

export default async function CountedWordsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const lists = getWordLists(ctx.database.db);
  return (
    <>
      <PageHeader title="Words counted">
        Delivery facts count these words in every answer, on this computer. Change them to match your own habits.
      </PageHeader>
      {sp.saved ? <Banner tone="ok">Word lists saved.</Banner> : null}
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <SettingsShell current="/settings/counted">
        <Card title="Fillers and hedges" icon={<Ruler />}>
          <form action={saveWordListsAction} className="max-w-2xl space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Filler words" hint="one word or phrase per line">
                <textarea name="fillers" rows={12} defaultValue={lists.fillers.join("\n")} className={inputClass} />
              </Field>
              <Field label="Hedges" hint="one word or phrase per line">
                <textarea name="hedges" rows={12} defaultValue={lists.hedges.join("\n")} className={inputClass} />
              </Field>
            </div>
            <p className="flex gap-2 text-xs text-muted">
              <MessageCircleWarning className="size-4 shrink-0" aria-hidden />
              <span>
                Up to {MAX_LIST_WORDS} per list, and a phrase can be in one list only. &quot;Like&quot; is not counted after words such as
                &quot;would&quot;, &quot;feel&quot; or &quot;looks&quot;. These lists change what you see. Claude&apos;s scorer always gets
                the counts from the default lists, so your scores do not move when you edit them.
              </span>
            </p>
            <div className="flex flex-wrap gap-3">
              <SubmitButton title="Save the words that are counted" icon={<Save />} pending="Saving…">Save</SubmitButton>
              <button title="Go back to the default word lists" type="submit" name="reset" value="1" formNoValidate className={buttonClass("secondary")}>
                <RotateCcw aria-hidden />
                Reset to defaults
              </button>
            </div>
            <p className="text-xs text-muted">
              Defaults: fillers {DEFAULT_WORD_LISTS.fillers.join(", ")}; hedges {DEFAULT_WORD_LISTS.hedges.join(", ")}.
            </p>
          </form>
        </Card>
      </SettingsShell>
    </>
  );
}
