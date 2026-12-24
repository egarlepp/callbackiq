import { Save, Trash2 } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { ButtonLink, Field, inputClass, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { getCompareSettings } from "@/lib/services/offers";
import { clearTodayAction, saveTodayAction } from "../actions";
import { TermsFields } from "../terms-fields";

export const dynamic = "force-dynamic";

export default async function TodayPayPage() {
  const { today, currency } = getCompareSettings((await requireUnlocked()).database.db);
  return (
    <>
      <PageHeader title="Your pay today" crumbs={[{ label: "Offers", href: "/jobs/offers" }]}>
        The job every offer is held against. It is only used on the Offers page, stays on this computer and is never sent to the AI.
      </PageHeader>
      <div className="max-w-5xl space-y-6 rounded-xl border border-line bg-surface p-6">
        <ActionForm
          action={saveTodayAction}
          submit={{ label: "Save", title: "Save what your job pays today", icon: <Save /> }}
          extra={
            <ButtonLink href="/jobs/offers" title="Go back without saving" variant="ghost">
              Cancel
            </ButtonLink>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company">
              <input name="company" defaultValue={today?.company ?? ""} maxLength={120} className={inputClass} />
            </Field>
            <Field label="Your role">
              <input name="role" defaultValue={today?.role ?? ""} maxLength={120} className={inputClass} />
            </Field>
          </div>
          <TermsFields terms={today} home={currency} today />
          <p className="text-xs text-muted">Offers are compared in this currency.</p>
        </ActionForm>
        {today ? (
          <form action={clearTodayAction} className="border-t border-line pt-5">
            <SubmitButton title="Delete your pay today and take its column out of the comparison" variant="danger" icon={<Trash2 />} pending="Deleting…">
              Delete your pay today
            </SubmitButton>
          </form>
        ) : null}
      </div>
    </>
  );
}
