import { NotebookPen, Save, WandSparkles } from "lucide-react";
import { aiLastRun } from "@/lib/app/server";
import { debriefSynopsisAction, saveDebriefAction } from "../prep-actions";
import { DebriefField } from "@/components/debrief-field";
import { SubmitButton } from "@/components/submit-button";
import { ThankYouPanel } from "@/components/thank-you-panel";
import { Field, inputClass } from "@/components/ui";
import type { RoundView } from "@/lib/services/jobs";

const RATINGS: [number, string][] = [
  [1, "Rough"],
  [2, "Shaky"],
  [3, "OK"],
  [4, "Good"],
  [5, "Great"],
];

/**
 * The debrief form for one interview and, below it, its thank-you notes.
 * Reusable by any page that shows one interview: pass `thankYouBack` (where
 * the thank-you actions return to) and `thankYouDetails` (each note's
 * recipient title), or `showThankYou={false}` to show the notes elsewhere.
 */
export function DebriefPanel({
  roleId,
  round,
  hasKey,
  hasTranscript,
  showThankYou = true,
  thankYouBack,
  thankYouDetails,
  returnTo,
}: {
  roleId: string;
  round: RoundView;
  hasKey: boolean;
  /** The round has a transcript or notes attached, so Claude can fill in what was asked. */
  hasTranscript: boolean;
  showThankYou?: boolean;
  thankYouBack?: string;
  thankYouDetails?: readonly (string | null)[];
  /** The interview page to come back to after the debrief actions, instead of the job page. */
  returnTo?: string;
}) {
  const d = round.debrief;
  const draft = round.debriefDraft;
  const nextSteps = d?.nextSteps || draft?.nextSteps || "";
  const filled = Boolean(draft || d?.topics || d?.wentWell || d?.improve);
  const back = thankYouBack ?? `/jobs/${encodeURIComponent(roleId)}?open=debrief-${round.id}#thanks-${round.id}`;
  return (
    <div className="space-y-5">
      {hasTranscript ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface-2 p-3">
          <p className="max-w-xl text-sm text-muted">
            {draft
              ? "The AI filled this in from the transcript: what they asked, grouped by topic, plus what went well and what to do better. Boxes you had already written keep your text, with the AI's version beside them. Check it all, then Save debrief."
              : "Have the AI read the transcript and fill in what they asked (grouped by topic), what went well and what to do better. Anything you have already written is kept; the AI's version shows beside it."}
          </p>
          <form action={debriefSynopsisAction.bind(null, roleId, round.id)}>
            {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
            <SubmitButton
              lastRun={aiLastRun(`debrief-synopsis:${round.id}`)}
              title="The AI reads this interview's transcript and fills in the debrief (uses your AI service)"
              icon={<WandSparkles />}
              variant={filled ? "secondary" : "primary"}
              disabled={!hasKey}
              pending="Reading the transcript…"
            >
              {filled ? "Fill in again from the transcript" : "Fill in from the transcript"}
            </SubmitButton>
          </form>
        </div>
      ) : null}
      {hasTranscript && !hasKey ? <p className="text-xs text-muted">Connect an AI service in Settings to fill it in.</p> : null}
      <form action={saveDebriefAction.bind(null, roleId, round.id)} className="space-y-4">
        {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
        <fieldset>
          <legend className="text-sm font-bold text-ink">How did it go?</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {RATINGS.map(([n, label]) => (
              <label key={n} className="cursor-pointer">
                <input type="radio" name="rating" value={n} defaultChecked={d?.rating === n} className="peer sr-only" />
                <span className="inline-block rounded-full border border-line-2 px-3 py-1.5 text-sm font-semibold peer-checked:border-accent peer-checked:bg-accent peer-checked:text-on-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <DebriefField
          key={`topics-${round.debriefedAt?.getTime() ?? 0}-${draft?.topics.length ?? 0}`}
          name="topics"
          label="What they asked and what you discussed"
          saved={d?.topics ?? ""}
          suggestion={draft?.topics ?? null}
          minRows={8}
          maxLength={8000}
          placeholder={"## Career background\n- Built the SE team from 6 to 14\n\n## Why this company\n- ..."}
        />
        <div className="grid gap-4 md:grid-cols-2">
          <DebriefField
            key={`well-${round.debriefedAt?.getTime() ?? 0}-${draft?.wentWell?.length ?? 0}`}
            name="wentWell"
            label="What went well"
            saved={d?.wentWell ?? ""}
            suggestion={draft?.wentWell ?? null}
            maxLength={4000}
            placeholder="- Clear numbers on the team build-out"
          />
          <DebriefField
            key={`better-${round.debriefedAt?.getTime() ?? 0}-${draft?.improve?.length ?? 0}`}
            name="improve"
            label="What to do better next time"
            saved={d?.improve ?? ""}
            suggestion={draft?.improve ?? null}
            maxLength={4000}
            placeholder="- Have a salary range ready"
          />
          {draft && !draft.improve?.trim() && !d?.improve?.trim() ? (
            <p className="text-xs text-product md:col-start-2">The AI came back with nothing for this box. Fill in again from the transcript, or write your own.</p>
          ) : null}
        </div>
        <Field label="Next steps they mentioned">
          <input name="nextSteps" maxLength={2000} defaultValue={nextSteps} className={inputClass} placeholder="Panel next week; decision by the 20th" />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="importAsNotes" className="mt-0.5 size-4 accent-[var(--accent)]" />
          <span>
            Also import what they asked as interview notes, then extract the questions into your bank (opens the source so you can
            run extraction).
          </span>
        </label>
        <SubmitButton title="Save this debrief" icon={d ? <Save /> : <NotebookPen />} variant="secondary" pending="Saving…">
          {d ? "Save debrief" : "Save debrief"}
        </SubmitButton>
      </form>

      {showThankYou ? (
        <div id={`thanks-${round.id}`} className="scroll-mt-4">
          <ThankYouPanel roundId={round.id} notes={round.thankYou} details={thankYouDetails} hasKey={hasKey} canDraft={Boolean(d || draft)} back={back} />
        </div>
      ) : null}
    </div>
  );
}
