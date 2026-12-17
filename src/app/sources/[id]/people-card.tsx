import { aiLastRun } from "@/lib/app/server";
import { Contact, Sparkles, Trash2, Save } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SubmitButton } from "@/components/submit-button";
import { DetailKindPill } from "@/components/person-detail-ui";
import { inputClass, selectClass } from "@/components/ui";
import { PERSON_DETAIL_KINDS, PERSON_DETAIL_LABELS } from "@/lib/people/detail-kinds";
import { formatClock } from "@/lib/ingest/transcript-times";
import { personHref } from "@/lib/links";
import type { FindingsView, detailsFromSource } from "@/lib/services/person-details";
import { discardFindingsAction, findPersonDetailsAction, saveFindingsAction } from "./person-actions";

/**
 * "About the people": what the interviewers said about themselves in this
 * call. Claude finds it; nothing is kept until the user ticks a line and
 * says who it is about. Kept lines live on that person's card.
 */
export function PeopleCard({
  docId,
  title,
  findings,
  kept,
  hasKey,
  hasCompany,
  justKept,
}: {
  docId: string;
  title: ReactNode;
  findings: FindingsView | null;
  kept: ReturnType<typeof detailsFromSource>;
  hasKey: boolean;
  hasCompany: boolean;
  justKept: number | null;
}) {
  const noPeople = findings !== null && findings.people.length === 0;
  return (
    <section id="people" className="mt-10 scroll-mt-24" aria-labelledby="people-title">
      {title}
      <p className="mt-1 mb-4 text-sm text-muted">
        Things the interviewers said about themselves: their background, what they care about at work, common ground with you, what you promised to follow
        up on, and personal things they chose to share. Claude never pulls out health, religion, politics or similar topics, and nothing you said is given to
        an interviewer. Nothing is kept until you tick it; kept lines go on that person in the company&rsquo;s people.
      </p>
      {justKept !== null ? (
        <p className="mb-3 rounded-lg border border-people/40 bg-people-soft px-4 py-2 text-sm text-ink">
          {justKept === 0 ? "Nothing new was kept: those lines were already on their cards." : `Kept ${justKept} ${justKept === 1 ? "detail" : "details"}.`}
        </p>
      ) : null}

      {findings ? (
        findings.items.length ? (
          <form action={saveFindingsAction.bind(null, docId, findings.items.length)} className="rounded-xl border border-line bg-surface">
            <ul className="divide-y divide-line">
              {findings.items.map((it) => (
                <li key={it.index} className="grid gap-3 px-4 py-3 md:grid-cols-[auto_11rem_minmax(0,1fr)_17rem] md:items-start">
                  <input
                    type="checkbox"
                    name={`keep-${it.index}`}
                    defaultChecked={!it.already && it.kind !== "personal"}
                    aria-label={`Keep: ${it.detail}`}
                    title="Tick to keep this on the person"
                    className="mt-2 size-4"
                  />
                  <label className="block">
                    <span className="sr-only">Kind</span>
                    <select name={`kind-${it.index}`} defaultValue={it.kind} className={`${selectClass} w-full`} title="What kind of detail this is">
                      {PERSON_DETAIL_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {PERSON_DETAIL_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="min-w-0">
                    <label className="block">
                      <span className="sr-only">Detail</span>
                      <input name={`detail-${it.index}`} defaultValue={it.detail} maxLength={400} className={`${inputClass} w-full`} />
                    </label>
                    <p className="mt-1 text-xs text-muted italic">
                      &ldquo;{it.quote}&rdquo;
                      {it.atMs !== null ? ` · ${it.estimated ? "~" : ""}${formatClock(it.atMs)}` : ""}
                      {it.speaker ? ` · ${it.speaker}` : ""}
                    </p>
                    {it.already ? <p className="mt-1 text-xs font-semibold text-people">Already on their card</p> : null}
                  </div>
                  <label className="block">
                    <span className="sr-only">Who it is about</span>
                    <select name={`person-${it.index}`} defaultValue={it.interviewerId ?? ""} className={`${selectClass} w-full`} title="The person this is about">
                      <option value="">{it.speaker ? `Who is ${it.speaker}?` : "Choose a person…"}</option>
                      {findings.people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.title ? ` (${p.title})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
              <SubmitButton title="Keep the ticked lines on the people picked for them" icon={<Save />} pending="Saving…" disabled={noPeople}>
                Keep ticked
              </SubmitButton>
              <SubmitButton
                formAction={discardFindingsAction.bind(null, docId)}
                variant="danger"
                title="Throw away everything Claude found here without keeping any of it"
                icon={<Trash2 />}
                pending="Clearing…"
              >
                Discard all
              </SubmitButton>
              <span className="text-xs text-muted">
                {noPeople
                  ? hasCompany
                    ? "This company has no people yet. Add them on the company page first."
                    : "Link this import to a job first, so there are people to keep these on."
                  : "Personal lines start unticked. Each ticked line needs a person."}
              </span>
            </div>
          </form>
        ) : (
          <div className="rounded-xl border border-line bg-surface p-4 text-sm">
            <p>Nothing the interviewers said about themselves stood out in this call.</p>
            <form action={discardFindingsAction.bind(null, docId)} className="mt-2">
              <SubmitButton variant="ghost" title="Hide this note" icon={<Trash2 />} pending="Clearing…">
                Clear
              </SubmitButton>
            </form>
          </div>
        )
      ) : (
        <form action={findPersonDetailsAction.bind(null, docId)}>
          <SubmitButton
            lastRun={aiLastRun(`person-details:${docId}`)}
            variant={kept.length ? "ghost" : "secondary"}
            disabled={!hasKey}
            title={
              hasKey
                ? "Claude reads this call for what the interviewers said about themselves (sends the transcript, the speakers' names and the panel's names; uses your API key)"
                : "Add your Claude API key in Settings first"
            }
            icon={<Sparkles />}
            pending="Starting…"
          >
            {kept.length ? "Find more with Claude" : "Find personal details with Claude"}
          </SubmitButton>
        </form>
      )}

      {kept.length ? (
        <div className="mt-4 rounded-xl border border-line bg-surface p-4 text-sm">
          <p className="flex items-center gap-2 font-bold text-ink">
            <Contact className="size-4 text-accent-text" aria-hidden />
            Kept from this call
          </p>
          <ul className="mt-2 space-y-1.5">
            {kept.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <DetailKindPill kind={d.kind} />
                <span className="text-ink">{d.detail}</span>
                <span className="text-muted">
                  ·{" "}
                  {d.person.companyId ? (
                    <Link href={personHref(d.person.companyId, d.person.id)} className="font-semibold text-accent-text hover:underline" title={`Open ${d.person.name}'s card`}>
                      {d.person.name}
                    </Link>
                  ) : (
                    d.person.name
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
