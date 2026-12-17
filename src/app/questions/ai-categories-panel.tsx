"use client";

import { Tags, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass } from "@/components/ui";
import { categorizeWithAiAction } from "./actions";

export interface AiCategoriesInfo {
  hasKey: boolean;
  /** Names on the user's category list (not archived). */
  categoryNames: string[];
  /** Listed questions that already have at least one category. */
  categorizedIds: string[];
  /** Model that runs it, for the hint. */
  modelLabel: string;
  /** "Last run with AI: …", for the button's hover text. */
  lastRun: string;
}

type Scope = "ticked" | "none" | "all";

/** Questions per Claude call (SUGGEST_CATEGORIES_BATCH), for the call count hint. */
const BATCH = 40;

/**
 * The Categorize with AI step of the bank's bulk bar: Claude puts the picked
 * questions in categories from the user's list, so nobody ticks them by hand.
 * Its inputs belong to the bulk form; its button posts to categorizeWithAiAction.
 */
export function AiCategoriesPanel({ info, checkedIds, allIds, onClose }: { info: AiCategoriesInfo; checkedIds: string[]; allIds: string[]; onClose: () => void }) {
  const has = new Set(info.categorizedIds);
  const noneIds = allIds.filter((id) => !has.has(id));
  const [scope, setScope] = useState<Scope>(checkedIds.length ? "ticked" : noneIds.length ? "none" : "all");
  const [keep, setKeep] = useState(true);
  const [allowNew, setAllowNew] = useState(false);
  const picked = scope === "ticked" ? checkedIds : scope === "none" ? noneIds : allIds;
  const already = picked.filter((id) => has.has(id)).length;
  const toSend = keep ? picked.length - already : picked.length;
  const calls = Math.ceil(toSend / BATCH);
  const radio = "flex items-center gap-1.5 text-[13px]";
  const noList = info.categoryNames.length === 0;

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      {picked.map((id) => (
        <input key={id} type="hidden" name="aiCatQuestionId" value={id} />
      ))}
      <p className="text-text">
        Claude reads each question, and the start of your own newest answer to it, and puts it in up to three categories from your list, best fit first. It only
        adds categories, never takes any off; change any of them on the question&apos;s row afterwards.{" "}
        <Link href="/questions/categories" className="font-semibold text-accent-text underline">
          Edit your categories
        </Link>{" "}
        first if the list is missing an area: descriptions help Claude pick.
      </p>
      {noList ? (
        <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-ink">
          Your category list is empty.{" "}
          <Link href="/questions/categories" className="font-bold text-accent-text underline">
            Add categories
          </Link>{" "}
          first.
        </p>
      ) : (
        <p className="text-muted">
          Your {info.categoryNames.length} {info.categoryNames.length === 1 ? "category" : "categories"}: {info.categoryNames.join(", ")}.
        </p>
      )}
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <legend className="mb-1 font-bold text-ink">Questions</legend>
        <label className={radio}>
          <input type="radio" checked={scope === "ticked"} disabled={!checkedIds.length} onChange={() => setScope("ticked")} />
          Ticked ({checkedIds.length})
        </label>
        <label className={radio}>
          <input type="radio" checked={scope === "none"} disabled={!noneIds.length} onChange={() => setScope("none")} />
          With no category in this list ({noneIds.length})
        </label>
        <label className={radio}>
          <input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />
          Every question in this list ({allIds.length})
        </label>
      </fieldset>
      <label className={radio}>
        <input type="checkbox" name="aiCatOnlyNone" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        Skip questions that already have a category ({already} of {picked.length}); untick to add more categories to them too
      </label>
      <label className={radio}>
        <input type="checkbox" name="aiCatAllowNew" checked={allowNew} onChange={(e) => setAllowNew(e.target.checked)} />
        When nothing on my list fits, let Claude add a new category (otherwise it only names them in the notice)
      </label>
      <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-text">
        {toSend === 0 ? (
          "Nothing to send: every picked question already has a category."
        ) : (
          <>
            {toSend} {toSend === 1 ? "question" : "questions"} with {info.modelLabel}, in {calls} {calls === 1 ? "call" : "calls"} of up to {BATCH}. Each call is a short,
            low-effort one; what it cost shows in Settings, AI models and usage, on the Usage tab. It runs in the background and saves each batch as it lands; the table shows the categories when you reload.
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {info.hasKey ? (
          <SubmitButton
            title="Send the picked questions, the start of your answers and your category list to Claude to set their categories"
            lastRun={info.lastRun}
            icon={<Tags />}
            pending="Starting…"
            disabled={toSend === 0 || noList}
            formAction={categorizeWithAiAction}
          >
            Categorize {toSend} {toSend === 1 ? "question" : "questions"}
          </SubmitButton>
        ) : (
          <Link href="/settings" className="font-bold text-accent-text underline">
            Add your Claude API key in Settings first
          </Link>
        )}
        <button title="Close without changing anything" type="button" onClick={onClose} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
          <X aria-hidden />
          Cancel
        </button>
      </div>
    </div>
  );
}
