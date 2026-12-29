import Link from "next/link";
import {
  ArrowRight,
  Briefcase,
  Check,
  CircleAlert,
  CircleCheck,
  FileText,
  Lightbulb,
  MessageSquareQuote,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  UserRoundCheck,
  Wand2,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  acceptProposalAction,
  confirmSentenceAction,
  discardProposalAction,
  dropSentenceAction,
  fillGapWithFactAction,
  fillGapWithNewFactAction,
  improveAnswerAction,
} from "../actions";
import { PART_LABELS } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { Card, Chip, inputClass } from "@/components/ui";
import type { ProposalKind } from "@/lib/db/schema";
import type { AnswerGap } from "@/lib/services/best-answer-gaps";
import type { ProposalSource, ProposalView } from "@/lib/services/best-answer-proposals";
import type { LibraryEntryView } from "@/lib/services/library";
import { ESTIMATED_WORDS_PER_MINUTE } from "@/lib/text/delivery-facts";

/** The number that ties an amber sentence to its ask in What's missing. */
function GapNumber({ n }: { n: number }) {
  return (
    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-product text-xs font-extrabold text-surface">
      <span className="sr-only">Missing </span>
      {n}
    </span>
  );
}

function AnswerLines({ view, gaps, className }: { view: LibraryEntryView; gaps: readonly AnswerGap[]; className: string }) {
  const numbers = new Map(gaps.map((g) => [g.index, g.n]));
  const order = citedOrder(view);
  return (
    <ol className={`space-y-2.5 leading-relaxed ${className}`}>
      {view.entry.answer.map((s, i) => {
        const n = numbers.get(i);
        const part = view.entry.methodology === "demo" && s.part ? <span className="mr-2 text-xs uppercase tracking-wide text-muted">{PART_LABELS[s.part]}</span> : null;
        return n ? (
          <li key={i} className="flex items-start gap-2.5 rounded-lg border border-dashed border-product bg-product-soft px-3 py-2">
            <GapNumber n={n} />
            <span className="text-ink">{part}{s.text}</span>
          </li>
        ) : (
          <li key={i} className={s.framing ? "text-muted" : "text-ink"}>
            {part}
            {s.text}
            {s.factIds.map((id) => (
              <sup key={id} className="ml-0.5 text-xs text-accent-text" title={view.citedFacts.get(id)?.text}>[{order.indexOf(id) + 1}]</sup>
            ))}
          </li>
        );
      })}
    </ol>
  );
}

const citedOrder = (view: LibraryEntryView) => [...new Set(view.entry.answer.flatMap((s) => s.factIds))].filter((id) => view.citedFacts.get(id)?.verified);

/** The answer, with each sentence that needs proof numbered to match the What's missing card. */
export function AnswerCard({ view, gaps }: { view: LibraryEntryView; gaps: readonly AnswerGap[] }) {
  const order = citedOrder(view);
  return (
    <Card title="Your answer" icon={<MessageSquareQuote />}>
      <AnswerLines view={view} gaps={gaps} className="text-[15px]" />
      {order.length ? (
        <div className="mt-5 border-t border-line pt-3 text-xs text-muted">
          <h3 className="mb-1 font-bold text-ink">Verified facts behind it</h3>
          <ol className="space-y-1">
            {order.map((id, i) => <li key={id}>[{i + 1}] {view.citedFacts.get(id)?.text}</li>)}
          </ol>
        </div>
      ) : null}
    </Card>
  );
}

function GapItem({ entryId, gap }: { entryId: string; gap: AnswerGap }) {
  const hasBlank = gap.sentence.includes("___");
  const confirm = confirmSentenceAction.bind(null, entryId, gap.index);
  return (
    <li className="border-b border-line pb-5 last:border-0 last:pb-0">
      <form action={confirm} className="flex items-start gap-2.5">
        <input type="hidden" name="sentence" value={gap.sentence} />
        <GapNumber n={gap.n} />
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h3 className="font-bold text-ink">{gap.ask}</h3>
            <p className="mt-0.5 text-sm text-muted">
              {hasBlank ? "Fill in the blank, then save it." : "Is this true? If so, save it as it is. If something is off, correct it here first."}
            </p>
          </div>
          <textarea name="reworded" rows={2} className={inputClass} defaultValue={gap.sentence} aria-label={`Your sentence, number ${gap.n}`} />
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton title="Save this sentence as a verified fact on your profile, so it counts as proven here" icon={<ShieldCheck />} pending="Saving…" formAction={confirm}>
              This is true, save it
            </SubmitButton>
            <SubmitButton title="Take this sentence out of the answer" variant="danger" icon={<Trash2 />} pending="Dropping…" formAction={dropSentenceAction.bind(null, entryId, gap.index)}>
              Drop the sentence
            </SubmitButton>
          </div>
          {gap.suggestions.map((f) => (
            <div key={f.id} className="rounded-lg border border-line-2 bg-surface-2 p-3 text-sm">
              <p className="flex items-center gap-1.5 text-xs font-bold text-accent-text">
                <Lightbulb className="size-4" aria-hidden /> Or use this from your profile, {f.verified ? "verified" : "not verified yet"}
              </p>
              <p className="mb-2 mt-1 text-ink">{f.text}</p>
              <SubmitButton
                title={f.verified ? "Use this verified fact as the proof for the sentence" : "Mark this fact as true and use it here"}
                variant="secondary"
                icon={<ShieldCheck />}
                pending="Saving…"
                formAction={fillGapWithFactAction.bind(null, entryId, gap.index, f.id)}
              >
                {f.verified ? "Use this fact" : "It's true, use it"}
              </SubmitButton>
            </div>
          ))}
          <details>
            <summary title="Save an example or a figure as the proof, without adding it to your answer" className="cursor-pointer text-sm font-semibold text-accent-text">
              Add an example or other proof instead (optional)
            </summary>
            <div className="mt-2 space-y-2">
              <textarea name="fact" rows={2} className={inputClass} placeholder="For example, who, when, or the exact figure" aria-label={`Other proof, for number ${gap.n}`} />
              <SubmitButton title="Save this as a verified fact on your profile and use it as the proof. Your sentence stays the same" variant="secondary" icon={<ShieldCheck />} pending="Saving…" formAction={fillGapWithNewFactAction.bind(null, entryId, gap.index)}>
                Save as my fact
              </SubmitButton>
            </div>
          </details>
        </div>
      </form>
    </li>
  );
}

export function MissingCard({ entryId, gaps }: { entryId: string; gaps: readonly AnswerGap[] }) {
  if (!gaps.length) {
    return (
      <Card title="What's missing" icon={<CircleCheck />} id="missing">
        <p className="flex items-center gap-2 text-sm text-text"><Check className="size-4 shrink-0 text-people" aria-hidden /> Nothing. Every claim has a verified fact behind it.</p>
      </Card>
    );
  }
  return (
    <Card title="What's missing" icon={<CircleAlert />} id="missing" actions={<Chip tone="product">{gaps.length} to fix before you can verify</Chip>}>
      <p className="mb-5 text-sm text-text">Your answer says these, but no verified fact on your profile does yet. What you save here goes on your profile, where other answers can use it too.</p>
      <ul className="space-y-5">
        {gaps.map((g) => <GapItem key={`${g.index}-${g.sentence}`} entryId={entryId} gap={g} />)}
      </ul>
    </Card>
  );
}

function AiOption({ icon, title, text, uses, children }: { icon: ReactNode; title: string; text: string; uses: string[]; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line-2 p-4">
      <div>
        <h3 className="flex items-center gap-2 font-bold text-ink [&_svg]:size-4 [&_svg]:text-accent-text">{icon}{title}</h3>
        <p className="mt-1 text-sm text-text">{text}</p>
      </div>
      <div className="flex-1 text-xs text-muted">
        <p className="font-bold text-ink">What the AI reads</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">{uses.map((u) => <li key={u}>{u}</li>)}</ul>
      </div>
      <div>{children}</div>
    </div>
  );
}

export function AiCard({ entryId, ready, running, hasFacts, lastRun }: { entryId: string; ready: Record<ProposalKind, boolean>; running: boolean; hasFacts: boolean; lastRun: string }) {
  const off = running || !hasFacts;
  return (
    <Card title="Improve it with AI" icon={<Sparkles />}>
      <div className="grid gap-4 md:grid-cols-2">
        <AiOption
          icon={<Wand2 />}
          title="Clean up my answer"
          text="Keeps your points and your wording. Shorter, better order, clearer ending."
          uses={["The question and this answer", "Your verified facts"]}
        >
          <form action={improveAnswerAction.bind(null, entryId, "clean")}>
            <SubmitButton title="Tighten this answer without changing what it says. Uses your AI service once" lastRun={lastRun} variant="secondary" icon={<Wand2 />} pending="Starting…" disabled={off || !ready.clean}>
              Clean up my answer
            </SubmitButton>
          </form>
        </AiOption>
        <AiOption
          icon={<Sparkles />}
          title="Write the best answer"
          text="Starts fresh and picks your strongest proof for this question."
          uses={["The question and all your verified facts", "What you said in your latest interview or practice", "The job's brief, as background only"]}
        >
          <form action={improveAnswerAction.bind(null, entryId, "best")}>
            <SubmitButton title="Write a new answer from your verified facts. Uses your AI service once" lastRun={lastRun} icon={<Sparkles />} pending="Starting…" disabled={off || !ready.best}>
              Write the best answer
            </SubmitButton>
          </form>
        </AiOption>
      </div>
      <p className="mt-4 flex items-start gap-2 text-sm text-text">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-product" aria-hidden /> The AI never guesses a missing number or example. Anything you haven&apos;t filled in stays marked as missing. You compare before anything is replaced.
      </p>
      {running ? <p className="mt-2 text-sm text-muted">The AI is working on this answer. You can leave the page.</p> : null}
      {!hasFacts ? (
        <p className="mt-2 text-sm text-muted">
          You have no verified facts yet. <Link href="/profile" className="font-bold text-accent-text underline">Verify some on your Profile</Link> first.
        </p>
      ) : null}
      {!ready.clean || !ready.best ? (
        <p className="mt-2 text-sm text-muted">
          Needs an AI service. <Link href="/settings" className="font-bold text-accent-text underline">Connect one in Settings</Link>.
        </p>
      ) : null}
    </Card>
  );
}

const SOURCES: Record<ProposalSource, { label: string; tone?: "people" | "process" | "product" }> = {
  fact: { label: "Verified fact", tone: "people" },
  you: { label: "Fact you just added", tone: "process" },
  link: { label: "Linking words" },
  gap: { label: "Still missing", tone: "product" },
};

const OWN_ANSWER: Record<NonNullable<ProposalView["read"]["own"]>, string> = {
  interview: "Your interview answer",
  practice: "Your practice answer",
  mock: "Your mock interview answer",
  flashcard: "Your drill answer",
  written: "The answer you wrote",
};

function BeforeAfter({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-2.5">
      <p className="text-xs font-bold text-muted">{label}</p>
      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-lg font-extrabold text-ink">
        <span className="text-muted">{before}</span>
        <ArrowRight className="size-4 text-muted" aria-label="to" />
        {after}
      </p>
    </div>
  );
}

const wordsIn = (texts: readonly string[]) => texts.join(" ").split(/\s+/).filter(Boolean).length;
const seconds = (words: number) => `${Math.round((words / ESTIMATED_WORDS_PER_MINUTE) * 60)} sec`;

/** The answer now beside the AI's version, with where each line came from. */
export function CompareCard({ view, gaps, proposal, ready, running }: { view: LibraryEntryView; gaps: readonly AnswerGap[]; proposal: ProposalView; ready: boolean; running: boolean }) {
  const { entry } = view;
  const before = wordsIn(entry.answer.map((s) => s.text));
  const after = wordsIn(proposal.lines.map((l) => l.text));
  const verified = entry.status === "verified";
  return (
    <Card title={proposal.kind === "clean" ? "Your answer, cleaned up: compare before you replace it" : "The AI's best answer: compare before you replace yours"} icon={<Sparkles />} className="mb-8">
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <BeforeAfter label="Still missing" before={String(gaps.length)} after={String(proposal.gaps)} />
        <BeforeAfter label="Length" before={`${before} words`} after={`${after} words`} />
        <BeforeAfter label={`Spoken, at ${ESTIMATED_WORDS_PER_MINUTE} words a minute`} before={seconds(before)} after={seconds(after)} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-lg border border-line-2 p-4">
          <h3 className="mb-3 font-bold text-ink">Your answer now</h3>
          <AnswerLines view={view} gaps={gaps} className="text-sm" />
        </section>
        <section className="rounded-lg border-2 border-accent p-4">
          <h3 className="mb-3 font-bold text-ink">AI version, and where each line came from</h3>
          <ol className="space-y-3 text-sm leading-relaxed">
            {proposal.lines.map((l, i) => (
              <li key={i} className={l.source === "gap" ? "rounded-md border border-dashed border-product bg-product-soft px-2.5 py-1.5" : ""}>
                <p className="text-ink">{l.text}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Chip tone={SOURCES[l.source].tone}>{SOURCES[l.source].label}</Chip>
                  <span className="min-w-0">{l.from}</span>
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <div className="mt-5 rounded-lg border border-line bg-surface-2 p-4 text-sm">
        <h3 className="font-bold text-ink">What the AI read</h3>
        <ul className="mt-2 grid gap-2 text-text sm:grid-cols-3 [&_li]:flex [&_li]:gap-2 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-accent-text">
          <li><UserRoundCheck aria-hidden />{proposal.read.facts} verified {proposal.read.facts === 1 ? "fact" : "facts"} from your profile. The only source of claims.</li>
          {proposal.kind === "clean" ? <li><FileText aria-hidden />This best answer, for your points and your wording.</li> : null}
          {proposal.read.own ? <li><FileText aria-hidden />{OWN_ANSWER[proposal.read.own]}, for your wording and your points.</li> : null}
          {proposal.read.job ? <li><Briefcase aria-hidden />The brief for {proposal.read.job}, for emphasis only.</li> : null}
        </ul>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <form action={acceptProposalAction.bind(null, entry.id)}>
          <SubmitButton title="Replace your answer with the AI version. It is saved as a draft for you to check" icon={<Save />} pending="Replacing…">Use this version</SubmitButton>
        </form>
        <form action={discardProposalAction.bind(null, entry.id)}>
          <SubmitButton title="Leave your answer as it is and remove the AI version" variant="secondary" icon={<Undo2 />} pending="Closing…">Keep mine</SubmitButton>
        </form>
        <form action={improveAnswerAction.bind(null, entry.id, proposal.kind)}>
          <SubmitButton title="Ask the AI again. Uses your AI service once more and replaces this version" variant="ghost" icon={<RotateCcw />} pending="Starting…" disabled={!ready || running}>Try again</SubmitButton>
        </form>
        <span className="text-sm text-muted">
          {verified ? "Your answer is verified now. The AI version starts as a draft." : "It stays a draft."}
          {proposal.gaps ? ` ${proposal.gaps} ${proposal.gaps === 1 ? "thing is" : "things are"} still missing before you can verify it.` : ""}
        </span>
      </div>
    </Card>
  );
}
