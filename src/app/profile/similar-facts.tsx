import { aiLastRun } from "@/lib/app/server";
import { Check, CopyPlus, GitCompareArrows, PenLine, ScanSearch, Sparkles } from "lucide-react";
import { flagSimilarFactsAction, flagSimilarFactsWithClaudeAction, resolveSimilarFactAction } from "../actions";
import { FACT_TYPE_LABELS, type FactType } from "./fact-types";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Card, Chip } from "@/components/ui";
import type { SimilarPair } from "@/lib/services/fact-import";
import { similarityLabel } from "@/lib/services/similar";

function Side({ heading, fact }: { heading: string; fact: SimilarPair["fact"] }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-surface-2/40 p-3">
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-extrabold tracking-widest text-muted uppercase">{heading}</span>
        {fact.verified ? <Chip tone="people">Verified</Chip> : <Chip tone="product">Not verified</Chip>}
        <span className="text-muted">{FACT_TYPE_LABELS[fact.type as FactType] ?? fact.type}</span>
        {fact.sourceTitle ? <span className="text-muted">from {fact.sourceTitle}</span> : null}
      </div>
      <p className="text-sm text-ink">{fact.text}</p>
    </div>
  );
}

/**
 * Facts an import (or "Check for similar facts") found to repeat or resemble
 * an older fact, side by side, each with the three choices. The newer fact
 * cannot be verified until the user picks one.
 */
export function SimilarFacts({ pairs, hasFacts, hasKey, factCount }: { pairs: readonly SimilarPair[]; hasFacts: boolean; hasKey: boolean; factCount: number }) {
  if (!hasFacts) return null;
  const check = (
    <div className="flex flex-wrap items-center gap-2">
      <form action={flagSimilarFactsAction}>
        <SubmitButton title="Look for facts that say nearly the same thing" variant="ghost" icon={<ScanSearch />} pending="Checking…">
          Check for similar facts
        </SubmitButton>
      </form>
      <form action={flagSimilarFactsWithClaudeAction}>
        <SubmitButton
          lastRun={aiLastRun("similar-facts")}
          variant="ghost"
          icon={<Sparkles />}
          pending="Claude is reading your facts…"
          disabled={!hasKey || factCount < 2}
          title={
            hasKey
              ? `Sends the type and text of your ${factCount} facts to the Claude API in one request, to find repeats worded differently. Nothing is changed until you decide.`
              : "Add a Claude API key in Settings first."
          }
        >
          Ask Claude too
        </SubmitButton>
      </form>
    </div>
  );
  if (!pairs.length) {
    return (
      <Card id="similar" title="Similar facts" icon={<GitCompareArrows />} actions={check} className="mb-6">
        <p className="text-sm text-muted">
          Nothing waiting. Imports point out facts that look like ones you have. Check for similar facts looks through the ones already saved on
          this computer, matching shared words. Ask Claude too also catches the same claim in different words; it sends the type and text of
          your facts to the Claude API in one request.
        </p>
      </Card>
    );
  }
  return (
    <Card id="similar" title={`Similar facts to decide (${pairs.length})`} icon={<GitCompareArrows />} actions={check} className="mb-6 border-product/60">
      <p className="mb-4 text-sm">
        Each new fact below looks like one you already have. It can&apos;t be verified, so answers can&apos;t cite it, until you choose. Answers
        that cite a fact you drop move to the one you keep.
      </p>
      <ul className="space-y-4">
        {pairs.map((p) => (
          <li key={p.fact.id} className="rounded-xl border border-line p-4">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-product">
              {p.score === null ? (
                <>
                  <Sparkles className="size-3.5" aria-hidden />
                  Claude: {p.note ?? "these say the same thing."}
                </>
              ) : (
                similarityLabel(p.score)
              )}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <Side heading="You have" fact={p.similarTo} />
              <Side heading="New" fact={p.fact} />
            </div>
            <form action={resolveSimilarFactAction.bind(null, p.fact.id)} className="mt-3 flex flex-wrap gap-2">
              <button title="Keep your existing fact and delete the new one" name="choice" value="keep_existing" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                <Check aria-hidden />
                Keep mine, drop the new one
              </button>
              <button
                name="choice"
                value="use_new"
                className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}
                title={p.similarTo.verified ? "Your fact takes this wording and stays verified. Answers citing it are flagged for a re-read." : undefined}
              >
                <PenLine aria-hidden />
                Use the new wording
              </button>
              <button title="Keep both facts as they are" name="choice" value="keep_both" className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
                <CopyPlus aria-hidden />
                Keep both
              </button>
            </form>
          </li>
        ))}
      </ul>
    </Card>
  );
}
