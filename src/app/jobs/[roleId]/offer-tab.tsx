import { AlarmClock, ArrowRight, CheckCheck, Gift, Handshake, History, LockKeyhole, Mail, MessageSquarePlus, MessageSquareQuote, Pencil, Plus, Save, Target, Trash2 } from "lucide-react";
import Link from "next/link";
import { addUpdateAction, deleteAskAction, deleteOfferAction, deleteUpdateAction, saveAskAction, saveNumbersAction, saveOfferAction } from "@/app/jobs/offers/actions";
import { keepLineAction } from "@/app/jobs/offers/practice/actions";
import { TermsFields } from "@/app/jobs/offers/terms-fields";
import { ActionForm } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { OfferBar, OfferLegend } from "@/components/offer-worth";
import { SubmitButton } from "@/components/submit-button";
import { ButtonLink, Card, Chip, Field, inputClass, selectClass } from "@/components/ui";
import { ASK_STATUSES, OFFER_TERMS, type AskStatus, type OfferTerm } from "@/lib/db/schema";
import { addDays, daysBetween, formatDate, formatTime, isValidIsoDate } from "@/lib/jobs/calendar";
import { agreedTerms, ASK_STATUS_LABELS, daysLeftLabel, formatMoney, formatTermValue, hopedTerms, moreTimeNote, offeredValue, SOON_DAYS, TERMS, worth } from "@/lib/jobs/offer";
import { offerHref, practiceCallHref, practiceSetupHref } from "@/lib/links";
import type { AskView, OfferView } from "@/lib/services/offers";

export interface OfferTabProps {
  job: { id: string; title: string; company: string | null; answered: boolean; closed: boolean };
  offer: OfferView | null;
  today: string;
  /** The currency offers are compared in. */
  home: string;
  facts: readonly { id: string; text: string }[];
  sender: string | null;
  /** A later date worth asking for: past another job's last interview, when this offer's date cuts it short. */
  askFor: string | null;
  /** Lines kept from negotiation practices, to say on the real call. */
  lines: readonly { practiceId: string; line: string }[];
  /** What is open to change, from the address. */
  edit?: string;
  ask?: string;
  term?: string;
  more?: boolean;
}

const STATUS_TONE: Record<AskStatus, "people" | "process" | "product" | "danger" | undefined> = { to_ask: "process", asked: "product", agreed: "people", refused: "danger", not_asking: undefined };
const smallIcon = "grid size-9 place-items-center rounded-md border border-line-2 bg-surface text-ink hover:bg-surface-2 [&_svg]:size-4";

function Cancel({ to }: { to: string }) {
  return (
    <ButtonLink href={to} title="Go back without saving" variant="ghost">
      Cancel
    </ButtonLink>
  );
}

function TermsForm({ job, offer, home, today }: OfferTabProps) {
  return (
    <Card title={offer ? "Edit the offer's terms" : "Write down the offer"} icon={<Gift />}>
      <ActionForm
        action={saveOfferAction.bind(null, job.id)}
        submit={{ label: offer ? "Save terms" : "Save offer", title: offer ? "Save the offer's terms" : "Save this offer and move the job to the Offer stage", icon: <Save /> }}
        extra={offer ? <Cancel to={offerHref(job.id)} /> : null}
      >
        {offer ? null : <p className="text-sm">No offer yet? Leave this until one comes. Saving it moves the job to the Offer stage, and you can then plan what to ask for and practice the call.</p>}
        <p className="text-sm text-muted">Fill in what you know and leave the rest. This is what they offered first: anything they agree to later goes in as an ask. It stays on this computer. The AI gets it only if you tick it for a negotiation practice, and it asks each time.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Answer by">
            <input name="answerBy" type="date" defaultValue={offer?.answerBy ?? ""} className={inputClass} />
          </Field>
          <Field label="At" hint="optional">
            <input name="answerTime" type="time" defaultValue={offer?.answerTime ?? ""} className={inputClass} />
          </Field>
          <Field label="Offer received">
            <input name="receivedOn" type="date" defaultValue={offer ? (offer.receivedOn ?? "") : today} className={inputClass} />
          </Field>
          <Field label="Start date">
            <input name="startDate" type="date" defaultValue={offer?.startDate ?? ""} className={inputClass} />
          </Field>
        </div>
        <TermsFields terms={offer} home={home} />
      </ActionForm>
      {offer ? (
        <details className="mt-6 border-t border-line pt-4 text-sm">
          <summary className="cursor-pointer font-bold text-danger">Delete this offer</summary>
          <form action={deleteOfferAction.bind(null, job.id)} className="mt-3 space-y-3">
            <p>Deletes the terms, your asks, your numbers and what has happened. The job stays. This can&apos;t be undone.</p>
            <SubmitButton title="Delete this offer and everything written down about it" variant="danger" icon={<Trash2 />} pending="Deleting…">
              Delete the offer
            </SubmitButton>
          </form>
        </details>
      ) : null}
    </Card>
  );
}

function AskForm({ job, offer, ask, term, facts }: { job: OfferTabProps["job"]; offer: OfferView; ask: AskView | null; term: OfferTerm; facts: OfferTabProps["facts"] }) {
  const { kind, label, hint } = TERMS[term];
  const offered = term === "other" ? null : formatTermValue(term, offeredValue(offer, term), offer.currency);
  return (
    <Card title={ask ? `Your ask: ${ask.label}` : term === "other" ? "Ask for something else" : `Ask about ${label.toLowerCase()}`} icon={<MessageSquarePlus />}>
      <ActionForm
        action={saveAskAction.bind(null, job.id, ask?.id ?? null)}
        submit={{ label: "Save ask", title: "Save what you'll ask for", icon: <Save /> }}
        extra={<Cancel to={offerHref(job.id)} />}
      >
        <input type="hidden" name="term" value={term} />
        <div className="grid gap-4 sm:grid-cols-2">
          {term === "other" ? (
            <Field label="What it is about">
              <input name="label" required maxLength={60} defaultValue={ask?.label ?? ""} placeholder="Title, review after six months, laptop" className={inputClass} />
            </Field>
          ) : null}
          <Field label="What you want" hint={offered && offered !== "–" ? `they offered ${offered}` : hint}>
            <input
              name="value"
              type={kind === "date" ? "date" : "text"}
              required
              maxLength={200}
              autoComplete="off"
              defaultValue={ask ? (kind === "money" ? Number(ask.value).toLocaleString("en-US") : ask.value) : ""}
              placeholder={kind === "date" ? undefined : hint}
              className={inputClass}
            />
          </Field>
          <Field label="Where it stands">
            <select name="status" defaultValue={ask?.status ?? "to_ask"} className={`${selectClass} w-full`}>
              {ASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ASK_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Your reason" hint="one sentence you could say out loud">
          <textarea name="reason" rows={2} maxLength={500} defaultValue={ask?.reason ?? ""} className={inputClass} />
        </Field>
        <Field label="Backed by" hint="optional, a verified fact from your Profile">
          <select name="factId" defaultValue={ask?.fact?.verified ? ask.fact.id : ""} className={`${selectClass} w-full`}>
            <option value="">No fact</option>
            {facts.map((f) => (
              <option key={f.id} value={f.id}>
                {f.text.length > 140 ? `${f.text.slice(0, 140)}…` : f.text}
              </option>
            ))}
          </select>
        </Field>
      </ActionForm>
    </Card>
  );
}

/** What they offered beside what the user will ask for, a row per term, then the asks of the user's own. */
function AsksCard({ job, offer, lines }: { job: OfferTabProps["job"]; offer: OfferView; lines: OfferTabProps["lines"] }) {
  const rows = OFFER_TERMS.flatMap((term): { term: OfferTerm; label: string; ask: AskView | null }[] => {
    const asks = offer.asks.filter((a) => a.term === term);
    if (asks.length) return asks.map((ask) => ({ term, label: ask.label, ask }));
    return term === "other" ? [] : [{ term, label: TERMS[term].label, ask: null }];
  });
  const now = worth(agreedTerms(offer, offer.asks));
  const offered = worth(offer);
  const hoped = worth(hopedTerms(offer, offer.asks));
  const money = (n: number) => formatMoney(n, offer.currency);
  const agreedMore = now.yearOne !== offered.yearOne;
  return (
    <Card
      title="The offer and what you'll ask for"
      icon={<Gift />}
      padded={false}
      actions={
        <ButtonLink href={offerHref(job.id, { edit: "terms" })} title="Change what they offered, or delete the offer" variant="secondary" icon={<Pencil />}>
          Edit terms
        </ButtonLink>
      }
    >
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[44rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs font-bold text-muted">
              <td className="px-5 py-2.5" />
              {["They offered", "Your ask", "Your reason", "Where it stands"].map((h) => (
                <th key={h} scope="col" className="px-5 py-2.5">
                  {h}
                </th>
              ))}
              <th scope="col" className="px-5 py-2.5">
                <span className="sr-only">Change</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ term, label, ask }) => (
              <tr key={ask?.id ?? term} className="border-t border-line">
                <th scope="row" className="px-5 py-3 text-left font-bold text-ink">
                  {label}
                </th>
                <td className="px-5 py-3 tabular-nums">{term === "other" ? "–" : formatTermValue(term, offeredValue(offer, term), offer.currency)}</td>
                <td className="px-5 py-3 font-bold text-ink tabular-nums">{ask ? formatTermValue(term, ask.value, offer.currency) : "–"}</td>
                <td className="px-5 py-3">
                  {ask?.reason}
                  {ask?.fact ? (
                    <span className={`mt-1 flex items-start gap-1 text-xs font-semibold ${ask.fact.verified ? "text-people" : "text-muted"}`} title={ask.fact.text}>
                      <CheckCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      <span className="line-clamp-2">{ask.fact.verified ? ask.fact.text : `No longer verified on your Profile: ${ask.fact.text}`}</span>
                    </span>
                  ) : null}
                </td>
                <td className="px-5 py-3 whitespace-nowrap">{ask ? <Chip tone={STATUS_TONE[ask.status]}>{ASK_STATUS_LABELS[ask.status]}</Chip> : <span className="text-muted">Not asking</span>}</td>
                <td className="px-5 py-3">
                  <span className="flex justify-end gap-2">
                    <Link href={offerHref(job.id, ask ? { ask: ask.id } : { ask: "new", term })} title={ask ? `Change your ask about ${label.toLowerCase()}` : `Ask for a different ${label.toLowerCase()}`} aria-label={ask ? `Change your ask about ${label.toLowerCase()}` : `Ask about ${label.toLowerCase()}`} className={smallIcon}>
                      {ask ? <Pencil aria-hidden /> : <Plus aria-hidden />}
                    </Link>
                    {ask ? (
                      <form action={deleteAskAction.bind(null, job.id, ask.id)}>
                        <SubmitButton title={`Delete your ask about ${label.toLowerCase()}`} icon={<Trash2 />} iconOnly>
                          Delete ask
                        </SubmitButton>
                      </form>
                    ) : null}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-line px-5 py-3">
        <Link href={offerHref(job.id, { ask: "new", term: "other" })} title="Ask for something not in the list, such as a title or an early review" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
          <Plus className="size-4" aria-hidden />
          Ask for something else
        </Link>
      </div>
      {lines.length ? (
        <div className="border-t border-line px-5 py-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
            <MessageSquareQuote className="size-4 text-accent-text" aria-hidden />
            Lines to use, from your practices
          </h3>
          <ul className="space-y-3">
            {lines.map((l) => (
              <li key={l.practiceId} className="flex items-start gap-3 text-sm">
                <Link href={practiceCallHref(l.practiceId)} title="Open the practice this line came from" className="min-w-0 flex-1 border-l-2 border-accent pl-4 text-ink hover:underline">
                  “{l.line}”
                </Link>
                <form action={keepLineAction.bind(null, l.practiceId, false, offerHref(job.id))}>
                  <SubmitButton title="Take this line off your asks. The practice stays." icon={<Trash2 />} iconOnly>
                    Remove line
                  </SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {offer.base === null ? null : (
        <div className="border-t border-line p-5">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <span className="text-sm font-bold text-ink">
              Year one {agreedMore ? "with what they agreed" : "as offered"}: {money(now.yearOne)}
            </span>
            {hoped.yearOne !== now.yearOne ? (
              <span className="text-sm text-muted">
                If they agree to every ask: <strong className="text-people">{money(hoped.yearOne)}</strong>
              </span>
            ) : null}
          </div>
          <OfferBar worth={now} max={Math.max(1, now.yearOne, hoped.yearOne)} currency={offer.currency} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <OfferLegend />
            <Link href="/jobs/offers" title="See this offer beside your others and your pay today" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
              Compare offers
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      )}
    </Card>
  );
}

function LogCard({ job, offer, today, adding }: { job: OfferTabProps["job"]; offer: OfferView; today: string; adding: boolean }) {
  return (
    <Card
      id="offer-log"
      title="What's happened"
      icon={<History />}
      actions={
        adding ? null : (
          <ButtonLink href={offerHref(job.id, { edit: "update" })} title="Write down a call or email about this offer" variant="secondary" icon={<Plus />}>
            Add an update
          </ButtonLink>
        )
      }
    >
      {adding ? (
        <div className="mb-6 rounded-lg border border-line bg-surface-2 p-4">
          <ActionForm action={addUpdateAction.bind(null, job.id)} submit={{ label: "Add update", title: "Add this to what's happened with the offer", icon: <Plus />, pending: "Adding…" }} extra={<Cancel to={offerHref(job.id)} />}>
            <div className="grid gap-4 sm:grid-cols-[11rem_1fr]">
              <Field label="Date">
                <input name="date" type="date" required defaultValue={today} className={inputClass} />
              </Field>
              <Field label="What happened">
                <input name="title" required maxLength={160} placeholder="They moved the start date" className={inputClass} />
              </Field>
            </div>
            <Field label="Note" hint="optional: who, and whether it is in writing">
              <textarea name="note" rows={2} maxLength={2000} className={inputClass} />
            </Field>
          </ActionForm>
        </div>
      ) : null}
      {offer.updates.length ? (
        <ol className="space-y-4">
          {offer.updates.map((u) => (
            <li key={u.id} className="flex items-start gap-4 text-sm">
              <span className="w-24 shrink-0 font-bold text-muted">{formatDate(u.date)}</span>
              <span className="min-w-0 flex-1 border-l-2 border-accent pl-4">
                <span className="block font-bold text-ink">{u.title}</span>
                {u.note ? <span className="whitespace-pre-line text-muted">{u.note}</span> : null}
              </span>
              <form action={deleteUpdateAction.bind(null, job.id, u.id)}>
                <SubmitButton title={`Delete the update "${u.title}"`} icon={<Trash2 />} iconOnly>
                  Delete update
                </SubmitButton>
              </form>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">Nothing written down yet. Keep a line for each call or email, and whether it is in writing.</p>
      )}
    </Card>
  );
}

function AnswerCard({ job, offer, today, askFor, sender, more }: { job: OfferTabProps["job"]; offer: OfferView; today: string; askFor: string | null; sender: string | null; more: boolean }) {
  const { answerBy } = agreedTerms(offer, offer.asks);
  const time = answerBy === offer.answerBy ? formatTime(offer.answerTime) : null;
  const until = askFor ?? (answerBy ? addDays(answerBy, 7) : null);
  if (job.answered)
    return (
      <Card title="Answer by" icon={<AlarmClock />}>
        <p className="text-sm">You&apos;ve answered this one: the job&apos;s outcome is set, so it is off Home and the Offers page.</p>
      </Card>
    );
  return (
    <Card title="Answer by" icon={<AlarmClock />}>
      {answerBy ? (
        <>
          <div className={`text-3xl font-extrabold ${daysBetween(today, answerBy) <= SOON_DAYS ? "text-danger" : "text-ink"}`}>{daysLeftLabel(today, answerBy)}</div>
          <div className="mt-1 text-sm">
            {formatDate(answerBy, true)}
            {time ? `, ${time}` : ""}
          </div>
          <p className="mt-3 text-sm text-muted">Shows on Home and this job&apos;s calendar. It turns red a week before. Once you answer, set the outcome under Status on Overview.</p>
        </>
      ) : (
        <p className="text-sm">
          No date yet. If they did not give one, ask, then add it under{" "}
          <Link href={offerHref(job.id, { edit: "terms" })} className="font-semibold text-accent-text underline">
            Edit terms
          </Link>
          .
        </p>
      )}
      <details id="more-time" open={more} className="mt-4 rounded-lg border border-line">
        <summary title="A ready-made note asking for more time, for you to send" className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-sm font-bold text-ink">
          <Mail className="size-4 text-accent-text" aria-hidden />
          &quot;Can I have more time?&quot;
        </summary>
        <div className="space-y-3 border-t border-line p-3">
          <textarea
            id="more-time-note"
            aria-label="Note asking for more time"
            rows={13}
            defaultValue={moreTimeNote({ company: job.company ?? "the company", role: job.title, answerBy: answerBy && isValidIsoDate(answerBy) ? answerBy : null, askFor: until, sender })}
            className={inputClass}
          />
          <CopyButton targetId="more-time-note" />
          <p className="text-xs text-muted">A ready-made note, not written by the AI. Change it, copy it, and send it yourself.</p>
        </div>
      </details>
    </Card>
  );
}

function NumbersCard({ job, offer }: { job: OfferTabProps["job"]; offer: OfferView }) {
  const shown = (n: number | null) => (n === null ? "" : formatMoney(n, offer.currency));
  return (
    <Card id="offer-numbers" title="Your numbers" icon={<Target />}>
      <ActionForm action={saveNumbersAction.bind(null, job.id)} submit={{ label: "Save", title: "Save your target and lowest number", icon: <Save /> }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Target base">
            <input name="targetBase" inputMode="decimal" maxLength={20} autoComplete="off" defaultValue={shown(offer.targetBase)} className={inputClass} />
          </Field>
          <Field label="Lowest you'd take">
            <input name="lowestBase" inputMode="decimal" maxLength={20} autoComplete="off" defaultValue={shown(offer.lowestBase)} className={inputClass} />
          </Field>
        </div>
        <p className="flex gap-2 rounded-lg bg-people-soft px-3 py-2.5 text-xs text-ink">
          <LockKeyhole className="size-4 shrink-0 text-people" aria-hidden />
          <span>Decide these before you call. They stay on this computer and are never sent to the AI.</span>
        </p>
      </ActionForm>
    </Card>
  );
}

function PracticeCard({ job }: { job: OfferTabProps["job"] }) {
  return (
    <Card title="Practice the call" icon={<Handshake />}>
      <p className="mb-4 text-sm">Rehearse it out loud first: asking for more, hearing no, asking for time, or turning it down. On your own, nothing leaves this computer.</p>
      <ButtonLink href={practiceSetupHref({ job: job.id })} title="Rehearse a pay conversation about this offer out loud" icon={<Handshake />}>
        Practice negotiating
      </ButtonLink>
    </Card>
  );
}

/** The job page's Offer tab: the terms and what to ask for, the deadline, and what has happened since. */
export function OfferTab(props: OfferTabProps) {
  const { job, offer, today, facts, sender, askFor, edit, more = false } = props;
  if (!offer && job.closed)
    return (
      <div id="offer">
        <Card title="No offer written down" icon={<Gift />}>
          <p className="text-sm">This job is closed. To write down an offer, change its stage under Status on Overview first.</p>
        </Card>
      </div>
    );
  if (!offer || edit === "terms")
    return (
      <div id="offer">
        <TermsForm {...props} />
      </div>
    );
  const ask = offer.asks.find((a) => a.id === props.ask) ?? null;
  const term = ask?.term ?? (props.ask === "new" ? OFFER_TERMS.find((t) => t === props.term) : undefined);
  return (
    <div id="offer" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-6">
        {term ? <AskForm key={ask?.id ?? term} job={job} offer={offer} ask={ask} term={term} facts={facts} /> : null}
        <AsksCard job={job} offer={offer} lines={props.lines} />
        <LogCard job={job} offer={offer} today={today} adding={edit === "update"} />
      </div>
      <div className="space-y-6">
        <AnswerCard job={job} offer={offer} today={today} askFor={askFor} sender={sender} more={more} />
        {job.answered ? null : <PracticeCard job={job} />}
        <NumbersCard job={job} offer={offer} />
      </div>
    </div>
  );
}
