"use client";

import { GitCompareArrows, PenLine, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { addFactAction, similarFactsForTextAction, applyTypedWordingAction, type TypedFactMatch } from "../actions";
import { FACT_TYPE_LABELS, FACT_TYPE_ORDER, type FactType } from "./fact-types";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Chip, inputClass, selectClass } from "@/components/ui";

/** Waits this long after the last keystroke before checking, so typing stays smooth. */
const CHECK_DELAY_MS = 400;

/**
 * "Add a fact yourself", which checks what is typed against the facts already
 * in the profile, on this computer, and shows look-alikes before anything is
 * added. The user can then add it anyway, or put the new wording on the fact
 * they have (which keeps its place in any answer citing it).
 */
export function AddFactForm() {
  const [type, setType] = useState<FactType>("metric");
  const [text, setText] = useState("");
  const [matches, setMatches] = useState<TypedFactMatch[]>([]);
  const latest = useRef(0);

  useEffect(() => {
    const call = ++latest.current;
    if (text.trim().length < 8) {
      const clear = setTimeout(() => {
        if (call === latest.current) setMatches([]);
      }, 0);
      return () => clearTimeout(clear);
    }
    const t = setTimeout(() => {
      similarFactsForTextAction(type, text)
        .then((m) => {
          if (call === latest.current) setMatches(m);
        })
        .catch(() => {
          if (call === latest.current) setMatches([]);
        });
    }, CHECK_DELAY_MS);
    return () => clearTimeout(t);
  }, [type, text]);

  const same = matches.some((m) => m.level === "same");

  return (
    <div className="mt-8 space-y-3 rounded-xl border-2 border-dashed border-line-2 p-5">
      <form action={addFactAction} className="space-y-3">
        <h3 className="font-bold">Add a fact yourself</h3>
        <div className="flex flex-wrap gap-2">
          <select name="type" value={type} onChange={(e) => setType(e.target.value as FactType)} aria-label="Fact type" className={selectClass}>
            {FACT_TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {FACT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
        <textarea
          name="text"
          rows={2}
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="At Halcyon Freight, cut invoice disputes by 28% in two quarters."
          className={inputClass}
          aria-label="New fact"
        />
        {matches.length ? (
          <div className="rounded-lg border border-product/50 bg-product/5 p-3 text-sm" role="status">
            <p className="flex items-center gap-2 font-semibold text-ink">
              <GitCompareArrows className="size-4 shrink-0" aria-hidden />
              {same ? "You already have this fact." : `Like ${matches.length === 1 ? "a fact" : `${matches.length} facts`} you already have`}
            </p>
            <ul className="mt-2 space-y-2">
              {matches.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2">
                  {m.verified ? <Chip tone="people">Verified</Chip> : <Chip tone="product">Not verified</Chip>}
                  <span className="min-w-0 flex-1 text-ink">{m.text}</span>
                  <span className="text-xs text-muted">{m.level === "same" ? "same wording" : `${Math.round(m.score * 100)}% alike`}</span>
                  {m.level === "same" ? null : (
                    <button
                      type="submit"
                      formAction={applyTypedWordingAction.bind(null, m.id)}
                      className={buttonClass("ghost", "min-h-8 px-2 text-[13px]")}
                      title="Replaces this fact's wording with what you typed. It stays in any answer that cites it; those answers are flagged for a re-read."
                    >
                      <PenLine aria-hidden />
                      Use my wording on this one
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <SubmitButton title="Add this fact as verified, so answers may cite it" variant="secondary" icon={<Plus />}>
          {matches.length ? "Add it anyway, as a verified fact" : "Add verified fact"}
        </SubmitButton>
      </form>
    </div>
  );
}
