"use client";

import { CircleCheck, CircleMinus, CircleX, Stethoscope } from "lucide-react";
import { useActionState } from "react";
import { testSpeechAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner } from "@/components/ui";
import type { SelfTestOutcome, SelfTestResult } from "@/lib/speech/self-test";

const ICONS: Record<
  SelfTestOutcome,
  { icon: typeof CircleCheck; className: string; label: string }
> = {
  ok: { icon: CircleCheck, className: "text-people", label: "Passed" },
  failed: { icon: CircleX, className: "text-danger", label: "Failed" },
  skipped: { icon: CircleMinus, className: "text-muted", label: "Skipped" },
};

/** The Test button and its step-by-step result. */
export function SpeechTest() {
  const [result, action] = useActionState<SelfTestResult | null, FormData>(
    testSpeechAction,
    null,
  );
  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface p-5 text-sm text-text">
      <h2 className="text-lg font-bold text-ink">Test speech setup</h2>
      <p>
        Checks that ffmpeg runs, finds the model in use, loads it, and
        transcribes one second of silence. Your recordings aren&apos;t used. If
        a step fails, it shows the real error.
      </p>
      <form action={action}>
        <SubmitButton
          title="Check ffmpeg, load the speech model and transcribe one second of silence"
          icon={<Stethoscope />}
          variant="secondary"
          pending="Testing… loading a model can take a minute"
        >
          Test
        </SubmitButton>
      </form>
      {result ? (
        <>
          {result.ok ? (
            <Banner tone="ok">
              Speech is working. Recordings and spoken answers can be
              transcribed.
            </Banner>
          ) : (
            <Banner tone="error">
              Something failed. The step marked Failed shows why.
            </Banner>
          )}
          <ol className="divide-y divide-line rounded-lg border border-line">
            {result.steps.map((step) => {
              const look = ICONS[step.outcome];
              const Icon = look.icon;
              return (
                <li key={step.id} className="flex items-start gap-3 px-4 py-3">
                  <Icon
                    className={`mt-0.5 size-4 shrink-0 ${look.className}`}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-ink">
                      {step.label}{" "}
                      <span className={`text-xs font-bold ${look.className}`}>
                        {look.label}
                        {step.seconds !== null && step.seconds > 0
                          ? ` · ${step.seconds.toFixed(1)} s`
                          : ""}
                      </span>
                    </div>
                    {step.detail ? (
                      <pre className="mt-1 font-sans text-xs break-words whitespace-pre-wrap text-muted">
                        {step.detail}
                      </pre>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      ) : null}
    </section>
  );
}
