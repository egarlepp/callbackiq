import { ArrowDownToLine, ArrowRight, Check, CircleDot, Clock, Flag, Handshake, Hash, LockKeyhole, MessageSquareQuote, RefreshCw, Save, Send, Target, ThumbsUp, TriangleAlert, Trash2, Volume2, Wrench, X } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Recorder } from "@/app/practice/recorder";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, Chip, MetricCard, PageHeader } from "@/components/ui";
import { appConfig, friendlyError, requireUnlocked } from "@/lib/app/server";
import { callNumbers, CALLS, CHECK_RESULTS, checksFor, HOLD_TIPS, MANNER_LABELS, MAX_REPLIES, REPLY_SECONDS, type CheckResult } from "@/lib/jobs/negotiation";
import { agreedTerms, formatMoney, formatTermValue, offeredValue } from "@/lib/jobs/offer";
import { offerHref, practiceCallHref, practiceSetupHref } from "@/lib/links";
import { runningRun } from "@/lib/services/ai-runs";
import { debriefRunKey, getPractice, keptLines, type PracticeView } from "@/lib/services/negotiation";
import { getOffer, type OfferView } from "@/lib/services/offers";
import { getSpeechModelFor, readingVoice } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";
import { clock } from "@/lib/text/delivery-facts";
import { askAgainAction, deletePracticeAction, endPracticeAction, keepLineAction, replyAction, saveChecksAction } from "../actions";

export const dynamic = "force-dynamic";

const RESULT: Record<CheckResult, { label: string; tone: "people" | "product" | "danger"; icon: ReactNode }> = {
  yes: { label: "Yes", tone: "people", icon: <Check /> },
  partly: { label: "Partly", tone: "product", icon: <CircleDot /> },
  no: { label: "No", tone: "danger", icon: <X /> },
};

const crumbsFor = (p: PracticeView) => [
  { label: "Offers", href: "/jobs/offers" },
  { label: p.company ?? p.role, href: offerHref(p.roleId) },
  { label: "Practice", href: practiceSetupHref({ job: p.roleId }) },
];
const howLabel = (p: PracticeView) => `${p.shared ? "With the AI" : "On your own"}, ${MANNER_LABELS[p.manner].toLowerCase()} recruiter`;

function Conversation({ practice, live }: { practice: PracticeView; live: boolean }) {
  return (
    <ol aria-label="The call so far" className="space-y-4">
      {practice.turns.map((t, i) => {
        const mine = t.who === "you";
        return (
          <li key={i} className={`flex ${mine ? "justify-end" : ""}`}>
            <div className={`max-w-[80%] rounded-xl px-5 py-4 text-[15px] leading-relaxed text-ink ${mine ? "bg-process-soft" : live && i === practice.turns.length - 1 ? "border-2 border-accent bg-surface" : "border border-line bg-surface"}`}>
              <span className="mb-1 flex items-center gap-2 text-xs font-bold text-muted">
                {mine ? `You${t.seconds ? ` · ${clock(t.seconds)}` : ""}` : "Recruiter"}
                {mine ? null : <Volume2 className="size-3.5" aria-hidden />}
              </span>
              <span className="whitespace-pre-line">{t.text}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** What the user wants, beside the call. Their lowest number is shown to them only. */
function SideCards({ practice, offer, lines }: { practice: PracticeView; offer: OfferView; lines: readonly { practiceId: string; line: string }[] }) {
  const now = agreedTerms(offer, offer.asks);
  const asks = offer.asks.filter((a) => a.status === "to_ask" || a.status === "asked");
  const pay = practice.kind === "more" || practice.kind === "pushback";
  return (
    <div className="space-y-6">
      <Card title="Your asks" icon={<Target />}>
        {asks.length ? (
          <ul className="space-y-3 text-sm">
            {asks.map((a) => (
              <li key={a.id}>
                <span className="flex items-baseline justify-between gap-3">
                  <span>
                    {a.label} {a.term === "other" ? null : <span className="text-muted">{formatTermValue(a.term, offeredValue(now, a.term), offer.currency)} now</span>}
                  </span>
                  <strong className="text-right text-ink">{formatTermValue(a.term, a.value, offer.currency)}</strong>
                </span>
                {a.reason ? <span className="mt-1 block text-xs text-muted">{a.reason}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Nothing written down to ask for. Plan it on the Offer tab, and it shows here.</p>
        )}
        {lines.length ? (
          <ul className="mt-4 space-y-3 border-t border-line pt-4 text-sm text-ink">
            {lines.map((l) => (
              <li key={l.practiceId} className="border-l-2 border-accent pl-3">
                “{l.line}”
              </li>
            ))}
          </ul>
        ) : null}
        {pay && offer.lowestBase !== null ? (
          <p className="mt-4 flex gap-2 rounded-lg bg-people-soft px-3 py-2.5 text-xs text-ink">
            <LockKeyhole className="size-4 shrink-0 text-people" aria-hidden />
            Only you see this: don&apos;t go below {formatMoney(offer.lowestBase, offer.currency)}.
          </p>
        ) : null}
      </Card>
      <Card title={pay ? "If they hold firm" : "Keep in mind"} icon={<Handshake />}>
        <ul className="space-y-3 text-sm">
          {HOLD_TIPS[practice.kind].map((tip) => (
            <li key={tip} className="flex gap-2.5">
              <ArrowRight className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
              {tip}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Numbers({ practice, offer }: { practice: PracticeView; offer: OfferView }) {
  const base = offeredValue(agreedTerms(offer, offer.asks), "base");
  const n = callNumbers(practice.turns, base === null ? null : Number(base));
  const money = (v: number) => formatMoney(v, offer.currency);
  const met = practice.checks.filter((c) => c.result === "yes").length;
  const partly = practice.checks.filter((c) => c.result === "partly").length;
  const { lowestBase } = offer;
  const below = n.lowest !== null && lowestBase !== null && n.lowest < lowestBase;
  const pay = practice.kind === "more" || practice.kind === "pushback";
  return (
    <>
      <div className={`grid gap-3 sm:grid-cols-2 ${pay ? "xl:grid-cols-4" : ""}`}>
        {pay ? (
          <>
            <MetricCard icon={<Hash />} label="First base you asked for" value={n.first === null ? "None heard" : money(n.first)} detail={n.first === null ? undefined : n.first === offer.targetBase ? "Your target" : offer.targetBase === null ? undefined : `Your target is ${money(offer.targetBase)}`} />
            <MetricCard
              icon={<ArrowDownToLine />}
              label="Lowest base you asked for"
              value={n.lowest === null ? "None heard" : money(n.lowest)}
              detail={n.lowest === null ? undefined : lowestBase === null ? "No lowest number set" : below ? `Below your ${money(lowestBase)}` : "None heard below your lowest"}
              tone={below ? "danger" : undefined}
            />
          </>
        ) : null}
        <MetricCard icon={<Clock />} label="Longest answer" value={n.longest === null ? "Not timed" : clock(n.longest)} detail={n.longest === null ? "You typed your replies" : `Aim for under ${clock(REPLY_SECONDS.warn)}`} tone={n.longest !== null && n.longest > REPLY_SECONDS.warn ? "warn" : undefined} />
        <MetricCard icon={<CircleDot />} label="Checks met" value={practice.checks.length ? `${met} of ${practice.checks.length}` : "Not checked yet"} detail={partly ? `${partly} partly` : undefined} />
      </div>
      {pay ? <p className="text-xs text-muted">The base figures are picked out of the transcript on this computer. One said in an unusual way, or misheard, can be missed.</p> : null}
    </>
  );
}

/** The checklist the user goes through themselves, with what they said below it. */
function OwnChecks({ practice }: { practice: PracticeView }) {
  const done = new Map(practice.checks.map((c) => [c.key, c.result]));
  return (
    <form action={saveChecksAction.bind(null, practice.id)}>
      <ul>
        {checksFor(practice.kind).map((c) => (
          <li key={c.key} className="border-t border-line px-5 py-3 text-sm first:border-t-0">
            <fieldset className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <legend className="float-left min-w-60 flex-1">
                <span className="block font-bold text-ink">{c.label}</span>
                <span className="text-muted">{c.hint}</span>
              </legend>
              {CHECK_RESULTS.map((r) => (
                <label key={r} className="flex items-center gap-1.5">
                  <input type="radio" name={c.key} value={r} defaultChecked={done.get(c.key) === r} />
                  {RESULT[r].label}
                </label>
              ))}
            </fieldset>
          </li>
        ))}
      </ul>
      <div className="border-t border-line p-5">
        <SubmitButton title="Save how you think the call went" icon={<Save />} pending="Saving…">
          Save checklist
        </SubmitButton>
      </div>
    </form>
  );
}

function JudgedChecks({ practice }: { practice: PracticeView }) {
  const done = new Map(practice.checks.map((c) => [c.key, c]));
  return (
    <ul>
      {checksFor(practice.kind).map((c) => {
        const got = done.get(c.key);
        const look = got ? RESULT[got.result] : null;
        return (
          <li key={c.key} className="grid gap-x-6 gap-y-1 border-t border-line px-5 py-3 text-sm first:border-t-0 md:grid-cols-[minmax(0,1fr)_6rem_minmax(0,2fr)]">
            <span className="font-bold text-ink">{c.label}</span>
            <span>
              {look ? (
                <Chip tone={look.tone}>
                  <span className="flex items-center gap-1 [&_svg]:size-3">
                    {look.icon}
                    {look.label}
                  </span>
                </Chip>
              ) : (
                <Chip>Not judged</Chip>
              )}
            </span>
            <span>{got?.note}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Debrief({ practice, offer, error, writing }: { practice: PracticeView; offer: OfferView; error: string | null; writing: boolean }) {
  const { debrief } = practice;
  const withAi = practice.shared !== null;
  return (
    <>
      <PageHeader
        title="How the call went"
        crumbs={crumbsFor(practice)}
        eyebrow={CALLS[practice.kind].label}
        actions={
          <>
            <ButtonLink href={practiceSetupHref({ job: practice.roleId, call: practice.kind, manner: practice.manner })} title="Set up the same call again" variant="secondary" icon={<RefreshCw />}>
              Run it again
            </ButtonLink>
            <ButtonLink href={offerHref(practice.roleId)} title="Back to this job's Offer tab" icon={<Handshake />}>
              Back to the offer
            </ButtonLink>
          </>
        }
      >
        {howLabel(practice)}. {withAi ? "The debrief is written by the AI from this practice only." : "Nothing about this practice left your computer."}
      </PageHeader>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className="space-y-6">
        <Numbers practice={practice} offer={offer} />
        {withAi && !debrief ? (
          <Card title="The debrief" icon={<MessageSquareQuote />}>
            {writing ? (
              <p role="status" className="flex items-center gap-2 text-sm">
                <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                The AI is reading the call. This takes about a minute and carries on if you leave the page.
              </p>
            ) : (
              <form action={endPracticeAction.bind(null, practice.id)} className="space-y-4 text-sm">
                <p>The debrief hasn&apos;t been written. It uses only what you agreed to send to {practice.sentTo} for this practice.</p>
                <SubmitButton title={`Have ${practice.sentTo} write the debrief of this call`} icon={<MessageSquareQuote />} pending="Starting…">
                  Write the debrief
                </SubmitButton>
              </form>
            )}
          </Card>
        ) : (
          <Card title="What a good call does" icon={<Check />} padded={false}>
            {withAi ? <JudgedChecks practice={practice} /> : <OwnChecks practice={practice} />}
          </Card>
        )}
        {debrief ? (
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <Card title="Keep doing" icon={<ThumbsUp />}>
              <p className="text-sm leading-relaxed">{debrief.keep}</p>
            </Card>
            <Card title="Fix next time" icon={<Wrench />}>
              <p className="text-sm leading-relaxed">{debrief.fix}</p>
            </Card>
            <Card title="Say this instead" icon={<MessageSquareQuote />}>
              {debrief.say ? (
                <>
                  <p className="mb-4 border-l-2 border-accent pl-4 text-sm leading-relaxed text-ink">“{debrief.say}”</p>
                  <form action={keepLineAction.bind(null, practice.id, !practice.lineKept, practiceCallHref(practice.id))}>
                    <SubmitButton title={practice.lineKept ? "Take this line off your asks" : "Keep this line with your asks for the real call"} variant="secondary" icon={practice.lineKept ? <Check /> : <ArrowDownToLine />} pending="Saving…">
                      {practice.lineKept ? "Saved to your asks" : "Save to my asks"}
                    </SubmitButton>
                  </form>
                </>
              ) : (
                <p className="text-sm text-muted">No line this time: the AI&apos;s used a number that was not in the call.</p>
              )}
            </Card>
          </div>
        ) : null}
        <Card title="What was said" icon={<Volume2 />}>
          <Conversation practice={practice} live={false} />
        </Card>
        <form action={deletePracticeAction.bind(null, practice.id)}>
          <SubmitButton title="Delete this practice and what was said in it" variant="danger" icon={<Trash2 />} pending="Deleting…">
            Delete this practice
          </SubmitButton>
        </form>
      </div>
    </>
  );
}

export default async function NegotiationPracticePage({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ error?: string }> }) {
  const { practiceId } = await params;
  const { error: rawError } = await searchParams;
  const { db } = (await requireUnlocked()).database;
  const practice = getPractice(db, practiceId);
  const offer = practice ? getOffer(db, practice.roleId) : null;
  if (!practice || !offer) notFound();
  const error = rawError ? friendlyError(rawError) : null;
  if (practice.ended) return <Debrief practice={practice} offer={offer} error={error} writing={Boolean(runningRun(db, debriefRunKey(practice.id)))} />;

  const replies = practice.turns.filter((t) => t.who === "you").length;
  const last = practice.turns.at(-1);
  const unanswered = last?.who === "you";
  const config = appConfig();
  const speech = await transcriberStatus(config.speech, getSpeechModelFor(db, "practice"));
  const turnKey = `${practice.id}:${practice.turns.length}`;
  return (
    <>
      <PageHeader
        title={CALLS[practice.kind].label}
        crumbs={crumbsFor(practice)}
        eyebrow={practice.over ? "The call is over" : `Reply ${Math.min(replies + (unanswered ? 0 : 1), MAX_REPLIES)} of up to ${MAX_REPLIES}`}
        actions={
          <form action={endPracticeAction.bind(null, practice.id)}>
            <SubmitButton title={replies ? "End the call and see how it went" : "Leave the call. Nothing is kept, because you haven't said anything yet."} variant={practice.over ? "primary" : "secondary"} icon={<Flag />} pending="Ending…">
              {practice.over ? "See how it went" : "End the call"}
            </SubmitButton>
          </form>
        }
      >
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={practice.shared ? "product" : "people"}>{howLabel(practice)}</Chip>
          Stop whenever you like. Nothing you agree to here changes your offer.
        </span>
      </PageHeader>
      {error && !unanswered ? <Banner tone="error">{error}</Banner> : null}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <Conversation practice={practice} live />
          {practice.over ? (
            <p className="rounded-xl border border-line bg-surface p-5 text-sm">The recruiter has hung up. Choose See how it went for your numbers and the checklist.</p>
          ) : unanswered ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-sm">
              <p className="mb-4 flex items-start gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-product" aria-hidden />
                <span>{error ?? "The recruiter hasn't answered yet."} What you said is saved.</span>
              </p>
              <form action={askAgainAction.bind(null, practice.id)}>
                <SubmitButton title="Ask the AI for the recruiter's answer again" icon={<RefreshCw />} pending="The recruiter is thinking…">
                  Try again
                </SubmitButton>
              </form>
            </div>
          ) : (
            <>
              <Recorder
                key={turnKey}
                attemptId={turnKey}
                questionText={last?.text ?? ""}
                initialTranscript={null}
                initialSource={null}
                hasAudio={false}
                transcriberReady={speech.ready}
                canScore
                needsClaude={false}
                warnSeconds={REPLY_SECONDS.warn}
                limitSeconds={REPLY_SECONDS.limit}
                voice={await readingVoice(db, config.dataDir)}
                interview={{ upcoming: [], thanks: "", keepMoving: false, cutIn: null }}
                textOnly={{ uploadUrl: `/api/negotiation/${encodeURIComponent(practice.id)}/audio` }}
                submitLabel="Reply"
                submitPending={practice.shared ? "The recruiter is thinking…" : "Saving…"}
                submitIcon={<Send />}
                scoreAction={replyAction.bind(null, practice.id)}
              />
              <p className="text-xs text-muted">
                {speech.ready
                  ? `Short answers land best here: aim for under ${REPLY_SECONDS.warn} seconds. Your recording is turned into text on this computer and not kept.`
                  : "No speech model is set up on this computer, so you type your replies. Chrome's captions are not used here, because they go to Google."}
              </p>
            </>
          )}
        </div>
        <SideCards practice={practice} offer={offer} lines={keptLines(db, offer.id)} />
      </div>
    </>
  );
}
