import { Contact, Mail, MailX, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { DetailKindPill } from "@/components/person-detail-ui";
import { inputClass, selectClass } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { formatClock } from "@/lib/ingest/transcript-times";
import { PERSON_DETAIL_HINTS, PERSON_DETAIL_KINDS, PERSON_DETAIL_LABELS } from "@/lib/people/detail-kinds";
import { groupDetails, type PersonDetailView } from "@/lib/services/person-details";
import { addPersonDetailAction, deletePersonDetailAction, setDetailInNotesAction } from "../actions";

/**
 * "What they've shared" on a person's card: what they said about themselves
 * in calls, by kind, each with the interview it came from. Each line says
 * whether Claude may use it in a thank-you note to them.
 */
export function PersonShared({ companyId, personId, name, details }: { companyId: string; personId: string; name: string; details: readonly PersonDetailView[] }) {
  const groups = groupDetails(details);
  const calls = new Set(details.map((d) => d.round?.id ?? d.sourceDocId).filter(Boolean)).size;
  return (
    <div className="rounded-lg border border-line p-3">
      <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
        <Contact className="size-4 text-accent-text" aria-hidden />
        What they&rsquo;ve shared
        {details.length ? (
          <span className="font-normal text-muted">
            · {details.length} {details.length === 1 ? "line" : "lines"}
            {calls ? ` from ${calls} ${calls === 1 ? "call" : "calls"}` : ""}
          </span>
        ) : null}
      </p>
      {groups.length ? (
        <div className="mt-2 space-y-3 text-sm">
          {groups.map((g) => (
            <div key={g.kind}>
              <DetailKindPill kind={g.kind} />
              <ul className="mt-1.5 space-y-1.5">
                {g.details.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-start gap-x-2 gap-y-1">
                    <span className="min-w-0 flex-1">
                      <span className="text-ink" title={d.quote ? `“${d.quote}”` : undefined}>
                        {d.detail}
                      </span>
                      {d.round ? (
                        <>
                          {" "}
                          <Link href={`/jobs/${d.round.roleId}/interview/${d.round.id}`} className="text-xs font-semibold text-accent-text hover:underline" title="Open the interview this came up in">
                            · {d.round.name}, {formatDate(d.round.date, true)}
                          </Link>
                        </>
                      ) : null}
                      {d.sourceDocId ? (
                        <>
                          {" "}
                          <Link href={`/sources/${d.sourceDocId}#speakers`} className="text-xs text-muted hover:text-accent-text hover:underline" title="Open the transcript this came from">
                            · {d.atMs !== null ? `transcript at ${formatClock(d.atMs)}` : "where it came from"}
                          </Link>
                        </>
                      ) : null}
                    </span>
                    <form action={setDetailInNotesAction.bind(null, companyId, personId, d.id, !d.useInNotes)}>
                      <button
                        type="submit"
                        title={
                          d.useInNotes
                            ? "The AI may use this line when drafting a thank-you note to them. Click to stop that."
                            : "The AI doesn't see this line. Click to let the AI use it when drafting a thank-you note to them."
                        }
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${d.useInNotes ? "bg-people-soft text-people" : "border border-line text-muted hover:border-accent"}`}
                      >
                        {d.useInNotes ? <Mail className="size-3" aria-hidden /> : <MailX className="size-3" aria-hidden />}
                        {d.useInNotes ? "In thank-you notes" : "Not in notes"}
                      </button>
                    </form>
                    <form action={deletePersonDetailAction.bind(null, companyId, personId, d.id)}>
                      <button type="submit" title="Delete this line from their card" aria-label={`Delete: ${d.detail}`} className="inline-flex items-center rounded p-0.5 text-danger hover:bg-danger-soft">
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-xs text-muted">
          Nothing yet. On a transcript, use About the people to have the AI find what they said about themselves, or Keep about them on a part of Who
          said what. You can also add a line here.
        </p>
      )}
      <details className="mt-3">
        <summary title={`Add something ${name} told you about themselves`} className="inline-flex cursor-pointer list-none items-center gap-1 text-sm font-semibold text-accent-text [&::-webkit-details-marker]:hidden">
          <Plus className="size-4" aria-hidden />
          Add a line
        </summary>
        <form action={addPersonDetailAction.bind(null, companyId, personId)} className="mt-2 grid gap-2 md:grid-cols-[10rem_minmax(0,1fr)_auto] md:items-end">
          <label className="block text-xs font-semibold text-muted">
            Kind
            <select name="kind" defaultValue="background" className={`${selectClass} mt-1 w-full`} title="What kind of detail this is">
              {PERSON_DETAIL_KINDS.map((k) => (
                <option key={k} value={k} title={PERSON_DETAIL_HINTS[k]}>
                  {PERSON_DETAIL_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold text-muted">
            In one line
            <input name="detail" required maxLength={400} placeholder="Such as: Grew up in Lisbon, back there every summer" className={`${inputClass} mt-1 w-full`} />
          </label>
          <SubmitButton title="Add this line to their card" variant="secondary" icon={<Save />} pending="Adding…">
            Add
          </SubmitButton>
          <label className="flex items-center gap-2 text-xs text-muted md:col-span-3">
            <input type="checkbox" name="useInNotes" className="size-4" />
            The AI may use it in thank-you notes to them
          </label>
        </form>
      </details>
    </div>
  );
}
