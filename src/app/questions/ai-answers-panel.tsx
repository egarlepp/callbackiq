"use client";

import { Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass } from "@/components/ui";
import type { Methodology } from "@/lib/db/schema";
import { writeAiAnswersAction } from "./actions";

export interface AiPanelInfo {
  hasKey: boolean;
  verifiedFacts: number;
  unverifiedFacts: number;
  /** Question ids that already have an AI answer, per methodology. */
  answered: Record<Methodology, string[]>;
  /** Estimated dollars per question at list price, or null when the model has no price. */
  perQuestionUsd: number | null;
  costBasis: "measured" | "guess" | null;
  modelLabel: string;
  concurrency: number;
  /** "Last run with AI: …" per methodology, for the button's hover text. */
  lastRun: Record<Methodology, string>;
}

/** Rough wall time of one answer, in seconds, with thinking. Used only for the time hint. */
const SECONDS_PER_ANSWER = 40;

const usd = (n: number) => (n < 0.1 ? "under $0.10" : `about $${n < 10 ? n.toFixed(2) : Math.round(n)}`);

/**
 * The AI answers step of the bank's bulk bar: pick the ticked questions or the
 * whole list, a methodology, and whether to keep AI answers already written.
 * Shows what will be sent, the expected cost and time before anything runs.
 * Its inputs belong to the bulk form; its button posts to writeAiAnswersAction.
 */
export function AiAnswersPanel({ info, checkedIds, allIds, onClose }: { info: AiPanelInfo; checkedIds: string[]; allIds: string[]; onClose: () => void }) {
  const [scope, setScope] = useState<"ticked" | "all">(checkedIds.length ? "ticked" : "all");
  const [method, setMethod] = useState<Methodology>("classic");
  const [skip, setSkip] = useState(true);
  const picked = scope === "ticked" ? checkedIds : allIds;
  const have = new Set(info.answered[method]);
  const already = picked.filter((id) => have.has(id)).length;
  const toWrite = skip ? picked.length - already : picked.length;
  const cost = info.perQuestionUsd === null ? null : toWrite * info.perQuestionUsd;
  const minutes = Math.max(1, Math.round((toWrite * SECONDS_PER_ANSWER) / Math.max(1, info.concurrency) / 60));
  const radio = "flex items-center gap-1.5 text-[13px]";

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      {picked.map((id) => (
        <input key={id} type="hidden" name="aiQuestionId" value={id} />
      ))}
      <p className="text-text">
        Claude writes an answer for each question in your voice, from your <strong>verified facts</strong>, your own newest answer to it (from an interview
        transcript or practice) and the question&apos;s job brief. Any claim no verified fact backs is marked as a gap for you to fill, never made up. Answers
        land beside your own under each question, and you can save one to My best answers as a draft.
      </p>
      {info.verifiedFacts === 0 ? (
        <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-ink">
          You have no verified facts yet, so every claim would be a gap.{" "}
          <Link href="/profile" className="font-bold text-accent-text underline">
            Verify facts on Profile
          </Link>{" "}
          first.
        </p>
      ) : (
        <p className="text-muted">
          Uses your {info.verifiedFacts} verified {info.verifiedFacts === 1 ? "fact" : "facts"}.
          {info.unverifiedFacts ? (
            <>
              {" "}
              {info.unverifiedFacts} unverified {info.unverifiedFacts === 1 ? "fact" : "facts"} (from your CV, LinkedIn or other imports) {info.unverifiedFacts === 1 ? "is" : "are"} left out:{" "}
              <Link href="/profile" className="font-semibold text-accent-text underline">
                verify them on Profile
              </Link>{" "}
              to use them.
            </>
          ) : null}
        </p>
      )}
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <legend className="mb-1 font-bold text-ink">Questions</legend>
        <label className={radio}>
          <input type="radio" checked={scope === "ticked"} disabled={!checkedIds.length} onChange={() => setScope("ticked")} />
          Ticked ({checkedIds.length})
        </label>
        <label className={radio}>
          <input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />
          Every question in this list ({allIds.length})
        </label>
      </fieldset>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <legend className="mb-1 font-bold text-ink">Method</legend>
        <label className={radio}>
          <input type="radio" name="aiMethod" value="classic" checked={method === "classic"} onChange={() => setMethod("classic")} />
          Classic STAR
        </label>
        <label className={radio}>
          <input type="radio" name="aiMethod" value="demo" checked={method === "demo"} onChange={() => setMethod("demo")} />
          Outcome first
        </label>
      </fieldset>
      <label className={radio}>
        <input type="checkbox" name="aiSkip" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
        Skip questions that already have an AI answer ({already} of {picked.length}); untick to write them again
      </label>
      <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-text">
        {toWrite === 0 ? (
          "Nothing to write: every picked question already has an AI answer in this method."
        ) : (
          <>
            {toWrite} {toWrite === 1 ? "answer" : "answers"} with {info.modelLabel}:{" "}
            <strong>{cost === null ? "cost unknown for this model" : `${usd(cost)} at list price`}</strong>
            {cost !== null ? (info.costBasis === "measured" ? " (from your recent answer runs)" : " (a typical answer; the real figure shows on the Usage tab of Settings, AI models and usage)") : null}, about {minutes}{" "}
            {minutes === 1 ? "minute" : "minutes"}. It runs in the background: you can keep using the app, and each answer is saved as it lands. Locking the app
            stops it; start it again with Skip ticked to finish the rest.
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {info.hasKey ? (
          <SubmitButton
            title="Send the picked questions, your verified facts, your own answers and the job brief to Claude to write AI answers"
            lastRun={info.lastRun[method]}
            icon={<Sparkles />}
            pending="Starting…"
            disabled={toWrite === 0}
            formAction={writeAiAnswersAction}
          >
            Write {toWrite} AI {toWrite === 1 ? "answer" : "answers"}
          </SubmitButton>
        ) : (
          <Link href="/settings" className="font-bold text-accent-text underline">
            Add your Claude API key in Settings first
          </Link>
        )}
        <button title="Close without writing anything" type="button" onClick={onClose} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
          <X aria-hidden />
          Cancel
        </button>
      </div>
    </div>
  );
}
