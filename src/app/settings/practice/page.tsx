import { RotateCcw, Save, Timer } from "lucide-react";
import { savePracticeTimerAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, Field, inputClass, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { DEFAULT_PRACTICE_TIMER, getPracticeTimer } from "@/lib/services/settings";
import { SettingsShell } from "../settings-nav";

export const dynamic = "force-dynamic";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default async function PracticeSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const timer = getPracticeTimer(ctx.database.db);
  return (
    <>
      <PageHeader title="Practice timer" eyebrow="Settings">
        While you record an answer, the clock turns amber when it is time to land it and red when the answer has run long.
      </PageHeader>
      {sp.saved ? <Banner tone="ok">Timer saved.</Banner> : null}
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <SettingsShell current="/settings/practice">
        <Card title="When the clock changes color" icon={<Timer />}>
          <form action={savePracticeTimerAction} className="max-w-md space-y-4">
            <Field label="Amber after (seconds)" hint={`now ${clock(timer.warnSeconds)}`}>
              <input name="warnSeconds" type="number" min={10} max={600} step={5} required defaultValue={timer.warnSeconds} className={inputClass} />
            </Field>
            <Field label="Red after (seconds)" hint={`now ${clock(timer.limitSeconds)}`}>
              <input name="limitSeconds" type="number" min={15} max={900} step={5} required defaultValue={timer.limitSeconds} className={inputClass} />
            </Field>
            <p className="text-xs text-muted">
              The default, {DEFAULT_PRACTICE_TIMER.warnSeconds} and {DEFAULT_PRACTICE_TIMER.limitSeconds} seconds, follows the playbook rule of
              one example and one number in 60 to 90 seconds. Applies to Practice and Mock interviews.
            </p>
            <div className="flex flex-wrap gap-3">
              <SubmitButton title="Save your answer time targets" icon={<Save />} pending="Saving…">Save</SubmitButton>
              <button title="Go back to 60 and 90 seconds" type="submit" name="reset" value="1" formNoValidate className={buttonClass("secondary")}>
                <RotateCcw aria-hidden />
                Reset to 60 and 90
              </button>
            </div>
          </form>
        </Card>
      </SettingsShell>
    </>
  );
}
