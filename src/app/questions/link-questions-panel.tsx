"use client";

import { Link2, X } from "lucide-react";
import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass } from "@/components/ui";
import { linkQuestionsAction } from "./actions";

/**
 * The "same question" step of the bank's bulk bar: the ticked questions become
 * one question, shown under the wording picked here with the rest listed as
 * "Also asked as". Its inputs belong to the bulk form; its button posts to
 * linkQuestionsAction.
 */
export function LinkQuestionsPanel({ checkedIds, texts, onClose }: { checkedIds: string[]; texts: Readonly<Record<string, string>>; onClose: () => void }) {
  const [main, setMain] = useState("");
  const mainId = checkedIds.includes(main) ? main : (checkedIds[0] ?? "");
  const enough = checkedIds.length >= 2;

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      {checkedIds.map((id) => (
        <input key={id} type="hidden" name="linkQuestionId" value={id} />
      ))}
      <input type="hidden" name="linkMain" value={mainId} />
      <p className="text-text">
        Link questions that ask the same thing in other words. They become <strong>one question</strong>: the bank shows the wording you pick as the main
        one and lists the rest under it as “Also asked as”. Where each was asked, your answers and your practice history all move to that one question.
      </p>
      {enough ? (
        <fieldset className="space-y-1">
          <legend className="mb-1 font-bold text-ink">Main wording</legend>
          {checkedIds.map((id) => (
            <label key={id} className="flex items-start gap-2 text-[13px]">
              <input type="radio" name="linkMainPick" checked={mainId === id} onChange={() => setMain(id)} className="mt-1" />
              <span className={mainId === id ? "font-semibold text-ink" : ""}>{texts[id] ?? "Question"}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-muted">Tick at least two questions in the table first.</p>
      )}
      <p className="text-[13px] text-muted">
        If two of them each have a best answer or an AI answer in the same method, the main question keeps its own. You can unlink a wording later, but
        what moved stays with the main question.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton title="Make the ticked questions one question with several wordings" icon={<Link2 aria-hidden />} pending="Linking…" disabled={!enough} formAction={linkQuestionsAction}>
          Link {enough ? checkedIds.length : ""} as one question
        </SubmitButton>
        <button title="Close without linking anything" type="button" onClick={onClose} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
          <X aria-hidden />
          Cancel
        </button>
      </div>
    </div>
  );
}
