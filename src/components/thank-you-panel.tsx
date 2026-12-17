import { aiLastRun } from "@/lib/app/server";
import { CircleCheck, Mail, MailCheck, PenLine, Save, Sparkles, Trash2, Undo2 } from "lucide-react";
import { deleteThankYouAction, draftThankYouAction, markThankYouSentAction, saveThankYouAction, startThankYouAction } from "@/app/thank-you-notes/actions";
import { CopyButton } from "@/components/copy-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Chip, inputClass } from "@/components/ui";
import type { ThankYouDraft } from "@/lib/db/schema";
import { formatDate } from "@/lib/jobs/calendar";

/**
 * One interview's thank-you notes: draft them with Claude, write your own,
 * edit, copy, and mark each one sent. Used on the job page (under the
 * interview), on the Thank-you notes page, and by any page that shows one
 * interview. The app never sends mail.
 */
export function ThankYouPanel({
  roundId,
  notes,
  details,
  hasKey,
  canDraft,
  back,
}: {
  roundId: string;
  notes: readonly ThankYouDraft[] | null;
  /** Each note's recipient title, such as "VP Sales · Hiring manager", in the same order as `notes`. */
  details?: readonly (string | null)[];
  hasKey: boolean;
  /** There is a debrief, or Claude's debrief draft, to draft from. */
  canDraft: boolean;
  /** Where the actions return to, such as the job page at this interview. */
  back: string;
}) {
  const list = notes ?? [];
  const sentCount = list.filter((n) => n.sentAt).length;
  const allSent = list.length > 0 && sentCount === list.length;
  return (
    <div className="rounded-lg border border-line bg-surface-2 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="flex items-center gap-2 font-bold text-ink">
            <Mail className="size-4 text-accent-text" aria-hidden />
            Thank-you notes
            {list.length ? (
              <span className="text-sm font-semibold text-muted">
                {sentCount} of {list.length} sent
              </span>
            ) : null}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            One per interviewer, kept with this interview and listed on the
            Thank-you notes page. Drafted from your debrief and this job&apos;s
            brief, plus any line on an interviewer&apos;s card you marked In
            thank-you notes. Copy each into your own mail, then mark it sent; the app
            never sends anything. Drafting again rewrites only notes that are
            not marked sent.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <form action={draftThankYouAction.bind(null, roundId, back)}>
            <SubmitButton
              lastRun={aiLastRun(`thank-you:${roundId}`)}
              title="Claude drafts a thank-you note from this interview (uses your API key)"
              icon={<Sparkles />}
              variant={list.length ? "secondary" : "primary"}
              disabled={!hasKey || !canDraft || allSent}
              pending="Drafting…"
            >
              {list.length ? "Draft again with Claude" : "Draft with Claude"}
            </SubmitButton>
          </form>
          <form action={startThankYouAction.bind(null, roundId, back)}>
            <SubmitButton title="Start a blank note you write yourself" icon={<PenLine />} variant="ghost" pending="Adding…">
              Write my own
            </SubmitButton>
          </form>
        </div>
      </div>
      {!hasKey ? (
        <p className="mt-2 text-xs text-muted">
          Add a Claude API key in Settings to draft them.
        </p>
      ) : null}
      {hasKey && !canDraft ? (
        <p className="mt-2 text-xs text-muted">
          Write or fill in the debrief first, so Claude has something to draft
          from.
        </p>
      ) : null}

      {list.length ? (
        <form
          action={saveThankYouAction.bind(null, roundId, back)}
          className="mt-4 space-y-4"
        >
          {list.map((t, i) => {
            const id = `thanks-${roundId}-${i}`;
            return (
              <div
                key={`${t.to}-${i}`}
                id={`note-${roundId}-${i}`}
                className={`scroll-mt-4 space-y-2 rounded-lg border bg-surface p-3 ${t.sentAt ? "border-people/40" : "border-line"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm">
                    <MailCheck
                      className="size-4 text-accent-text"
                      aria-hidden
                    />
                    <span className="font-bold text-ink">To {t.to}</span>
                    {details?.[i] ? (
                      <span className="text-muted">{details[i]}</span>
                    ) : null}
                  </div>
                  {t.sentAt ? (
                    <Chip tone="people">Sent {formatDate(t.sentAt, true)}</Chip>
                  ) : (
                    <Chip>Draft</Chip>
                  )}
                </div>
                <input
                  name="subject"
                  defaultValue={t.subject}
                  maxLength={150}
                  aria-label={`Subject for ${t.to}`}
                  className={inputClass}
                />
                <textarea
                  id={id}
                  name="body"
                  rows={8}
                  maxLength={3000}
                  defaultValue={t.body}
                  aria-label={`Note to ${t.to}`}
                  className={inputClass}
                />
                <div className="flex flex-wrap gap-2">
                  <CopyButton targetId={id} label="Copy note" />
                  {t.sentAt ? (
                    <Button title="Mark this note as not sent yet"
                      type="submit"
                      variant="ghost"
                      icon={<Undo2 />}
                      formAction={markThankYouSentAction.bind(
                        null,
                        roundId,
                        i,
                        false,
                        back,
                      )}
                    >
                      Mark as not sent
                    </Button>
                  ) : (
                    <Button title="Mark this note as sent"
                      type="submit"
                      variant="secondary"
                      icon={<CircleCheck />}
                      formAction={markThankYouSentAction.bind(
                        null,
                        roundId,
                        i,
                        true,
                        back,
                      )}
                    >
                      Mark as sent
                    </Button>
                  )}
                  <Button title="Delete this note"
                    type="submit"
                    variant="danger"
                    icon={<Trash2 />}
                    formAction={deleteThankYouAction.bind(
                      null,
                      roundId,
                      i,
                      back,
                    )}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            );
          })}
          <SubmitButton title="Save your edits to this note" icon={<Save />} variant="secondary" pending="Saving…">
            Save edits
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
