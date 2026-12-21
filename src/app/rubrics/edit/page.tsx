import { ArrowLeft, Save, SlidersHorizontal } from "lucide-react";
import { saveUserRubricAction } from "../../actions";
import { WeightTotal } from "./weight-total";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, CATEGORY_LABELS, Field, inputClass, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { editFromRubric, MAX_RED_FLAGS, MAX_RUBRIC_TEXT, USER_VERSION_START } from "@/lib/services/user-rubrics";

export default async function EditRubricPage({ searchParams }: { searchParams: Promise<{ r?: string; from?: string; error?: string }> }) {
  const sp = await searchParams;
  await requireUnlocked();
  const installed = rubrics();
  const from = installed.find((r) => r.id === sp.r && String(r.version) === sp.from);
  if (!from) {
    return (
      <>
        <PageHeader title="Make my version" />
        <Banner tone="error">That rubric version is not installed.</Banner>
        <ButtonLink title="Back to the rubrics" href="/rubrics" variant="secondary" icon={<ArrowLeft />}>
          Rubrics
        </ButtonLink>
      </>
    );
  }
  const edit = editFromRubric(from);
  const newest = Math.max(...installed.filter((r) => r.id === from.id).map((r) => r.version));
  const nextVersion = Math.max(USER_VERSION_START, newest + 1);
  const total = edit.dimensions.reduce((n, d) => n + d.weightPercent, 0);

  return (
    <>
      <PageHeader title={`Make my version: ${CATEGORY_LABELS[from.category]} · ${METHODOLOGY_LABELS[from.methodology]}`}>
        Starts from v{from.version} and saves as <strong>v{nextVersion}</strong> in your vault. New scores for this type use it from
        then on, and it starts uncalibrated. Dimensions keep their keys, so you can rename and reweight them but not add or remove
        them; earlier grades and scores still line up.
      </PageHeader>
      {sp.error ? <Banner tone="error">{friendlyError(sp.error)}</Banner> : null}

      <form action={saveUserRubricAction.bind(null, from.id, from.version)} className="space-y-6">
        <Card title="About this rubric" icon={<SlidersHorizontal />}>
          <div className="space-y-4">
            <Field label="Description" hint="what a good answer of this type does">
              <textarea name="description" defaultValue={edit.description} required maxLength={MAX_RUBRIC_TEXT} rows={2} className={inputClass} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-5">
              <Field label="Shortest (s)">
                <input name="durMin" type="number" min={1} defaultValue={edit.target.durationSeconds.min} required className={inputClass} />
              </Field>
              <Field label="Longest (s)">
                <input name="durMax" type="number" min={1} defaultValue={edit.target.durationSeconds.max} required className={inputClass} />
              </Field>
              <Field label="Slowest (wpm)">
                <input name="wpmMin" type="number" min={1} defaultValue={edit.target.wordsPerMinute.min} required className={inputClass} />
              </Field>
              <Field label="Fastest (wpm)">
                <input name="wpmMax" type="number" min={1} defaultValue={edit.target.wordsPerMinute.max} required className={inputClass} />
              </Field>
              <Field label="Fillers per min">
                <input name="fillers" type="number" min={0} max={60} step="0.5" defaultValue={edit.target.maxFillersPerMinute} required className={inputClass} />
              </Field>
            </div>
            <Field label="Red flags" hint={`one per line, up to ${MAX_RED_FLAGS}`}>
              <textarea name="redFlags" defaultValue={edit.redFlags.join("\n")} rows={4} className={inputClass} />
            </Field>
          </div>
        </Card>

        <Card title="Dimensions" icon={<SlidersHorizontal />} actions={<WeightTotal initial={total} />}>
          <div className="space-y-6">
            {edit.dimensions.map((d) => (
              <fieldset key={d.key} className="rounded-lg border border-line p-4">
                <legend className="px-1 text-xs text-muted">{d.key}</legend>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
                  <Field label="Name">
                    <input name={`name_${d.key}`} defaultValue={d.name} required maxLength={80} className={inputClass} />
                  </Field>
                  <Field label="Weight (%)">
                    <input name={`weight_${d.key}`} type="number" min={1} max={100} defaultValue={d.weightPercent} required className={inputClass} />
                  </Field>
                  <label className="flex items-end gap-2 pb-2.5 text-sm" title="Count this dimension in the agreement check">
                    <input type="checkbox" name={`gate_${d.key}`} defaultChecked={d.gate} />
                    <span className="font-bold text-ink">In the check</span>
                  </label>
                </div>
                <div className="mt-4 grid gap-4 lg:grid-cols-3">
                  {(["1", "3", "5"] as const).map((level) => (
                    <Field key={level} label={`Score ${level}`}>
                      <textarea name={`a${level}_${d.key}`} defaultValue={d.anchors[level]} required maxLength={MAX_RUBRIC_TEXT} rows={3} className={inputClass} />
                    </Field>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </Card>

        <Card title="Why you changed it" icon={<SlidersHorizontal />}>
          <Field label="Note" hint="optional, shown on the Rubrics page">
            <input name="note" maxLength={MAX_RUBRIC_TEXT} placeholder="For example: Delivery can't be judged from imported text" className={inputClass} />
          </Field>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton title={`Save your version as v${nextVersion}; new scores for this type use it`} icon={<Save />} pending="Saving…">
            Save as v{nextVersion}
          </SubmitButton>
          <ButtonLink title="Leave without saving" href={`/rubrics?r=${from.id}&v=${from.version}`} variant="ghost" icon={<ArrowLeft />}>
            Cancel
          </ButtonLink>
          <WeightTotal initial={total} />
        </div>
      </form>
    </>
  );
}
