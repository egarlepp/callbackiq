"use client";

import { Share2, X } from "lucide-react";
import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass } from "@/components/ui";
import { linkAskedTogetherAction } from "./together-actions";

/**
 * The "asked together" step of the bank's bulk bar: the ticked questions stay
 * separate, and the answer given to them in the interview picked here shows on
 * each. Only interviews every ticked question was asked in are offered. Its
 * inputs belong to the bulk form; its button posts to linkAskedTogetherAction.
 */
export function TogetherPanel({
  checkedIds,
  texts,
  keys,
  labels,
  onClose,
}: {
  checkedIds: string[];
  texts: Readonly<Record<string, string>>;
  keys: Readonly<Record<string, readonly string[]>>;
  labels: Readonly<Record<string, string>>;
  onClose: () => void;
}) {
  const shared = checkedIds.length ? checkedIds.map((id) => keys[id] ?? []).reduce((acc, list) => acc.filter((k) => list.includes(k))) : [];
  const [picked, setPicked] = useState("");
  const key = shared.includes(picked) ? picked : (shared[0] ?? "");
  const enough = checkedIds.length >= 2;

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      {checkedIds.map((id) => (
        <input key={id} type="hidden" name="togetherQuestionId" value={id} />
      ))}
      <input type="hidden" name="togetherKey" value={key} />
      <p className="text-text">
        Link questions an interviewer asked in one go that you answered in one reply. Each question <strong>stays its own row</strong> and is practiced on its own;
        the answer you gave shows on every one of them. Nothing is copied or moved, and Unlink puts it back.
      </p>
      {!enough ? (
        <p className="text-muted">Tick at least two questions in the table first.</p>
      ) : shared.length ? (
        <fieldset className="space-y-1">
          <legend className="mb-1 font-bold text-ink">Asked together in</legend>
          {shared.map((k) => (
            <label key={k} className="flex items-start gap-2 text-[13px]">
              <input type="radio" name="togetherKeyPick" checked={key === k} onChange={() => setPicked(k)} className="mt-1" />
              <span className={key === k ? "font-semibold text-ink" : ""}>{labels[k] ?? "An interview"}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-product">
          These questions were not all asked in the same interview. Set the round on the ones missing it with Tag selected, then link them.
        </p>
      )}
      {enough ? (
        <ul className="space-y-0.5 text-[13px] text-text">
          {checkedIds.map((id) => (
            <li key={id}>· {texts[id] ?? "Question"}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton
          title="Show the answer you gave in that interview on each ticked question, keeping them separate"
          icon={<Share2 aria-hidden />}
          pending="Linking…"
          disabled={!enough || !key}
          formAction={linkAskedTogetherAction}
        >
          Link {enough ? checkedIds.length : ""} as asked together
        </SubmitButton>
        <button title="Close without linking anything" type="button" onClick={onClose} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
          <X aria-hidden />
          Cancel
        </button>
      </div>
    </div>
  );
}
