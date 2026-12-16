"use client";

import { Combine } from "lucide-react";
import { useState } from "react";
import { selectClass } from "@/components/ui";

export interface CombineChoice {
  index: number;
  text: string;
}

const short = (text: string) => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

/**
 * Lets a question found in a transcript join an earlier one, so a follow-up and
 * the question it followed are saved and graded as one question with one answer.
 */
export function CombineSelect({ index, choices, followUpOf, initial = null }: { index: number; choices: readonly CombineChoice[]; followUpOf: number | null; initial?: number | null }) {
  const [value, setValue] = useState(initial === null ? "" : String(initial));
  if (!choices.length) return null;
  const ordered = followUpOf === null ? choices : [...choices.filter((c) => c.index === followUpOf), ...choices.filter((c) => c.index !== followUpOf)];
  const target = value === "" ? null : Number(value);
  return (
    <>
      <label className="flex items-center gap-2 text-sm text-muted">
        <Combine className="size-4 shrink-0" aria-hidden />
        <select
          name={`q${index}_combine`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={`${selectClass} !w-auto max-w-80`}
          aria-label={`Combine #${index + 1} with an earlier question`}
          title="Combine this with an earlier question: its wording and your answer are added to that question, saved and graded as one"
        >
          <option value="">Its own question</option>
          {ordered.map((c) => (
            <option key={c.index} value={c.index}>
              Combine with #{c.index + 1}: {short(c.text)}
            </option>
          ))}
        </select>
      </label>
      {target !== null ? (
        <p className="order-last basis-full text-sm font-semibold text-accent-text" role="status">
          Saved as part of #{target + 1}: this wording and your answer are added after #{target + 1}&apos;s, and this
          row&apos;s type, asked by and merge choice are not used. Its categories are added to #{target + 1}&apos;s.
        </p>
      ) : null}
    </>
  );
}
