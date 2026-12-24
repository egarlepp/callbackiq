"use client";

import { useOptimistic, useTransition } from "react";
import { selectClass } from "@/components/ui";
import type { RoundResult } from "@/lib/db/schema";
import { setRoundResultAction } from "./actions";

/** How one interview went. Saves as soon as it is picked. */
export function ResultSelect({ roundId, interview, value, auto }: { roundId: string; interview: string; value: RoundResult | null; /** What the app reads by itself. */ auto: string }) {
  const [pending, start] = useTransition();
  const [shown, setShown] = useOptimistic(value ?? "");
  return (
    <select
      value={shown}
      disabled={pending}
      aria-label={`How ${interview} went`}
      title="Set how it went when the app read it wrong"
      className={`${selectClass} min-w-44`}
      onChange={(e) => {
        const next = e.target.value;
        start(async () => {
          setShown(next);
          await setRoundResultAction(roundId, next);
        });
      }}
    >
      <option value="">Automatic: {auto}</option>
      <option value="passed">Passed</option>
      <option value="not_passed">Not passed</option>
      <option value="skip">Don&apos;t count it</option>
    </select>
  );
}
