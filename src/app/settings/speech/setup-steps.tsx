import { CircleCheck, CircleDot, Download, History, ListChecks, Stethoscope } from "lucide-react";
import type { ReactNode } from "react";
import type { SetupStep, SetupStepState } from "@/lib/speech/setup-steps";

const ICONS: Record<SetupStep["id"], ReactNode> = {
  get: <Download aria-hidden />,
  choose: <ListChecks aria-hidden />,
  check: <Stethoscope aria-hidden />,
  runs: <History aria-hidden />,
};

const LOOK: Record<SetupStepState, { pill: string; icon: string; line: string; word: string }> = {
  done: { pill: "border-people/40 bg-people-soft", icon: "bg-people text-surface", line: "bg-people/60", word: "Done" },
  todo: { pill: "border-product/50 bg-product-soft", icon: "bg-product text-surface", line: "bg-product/50", word: "To do" },
  idle: { pill: "border-line bg-surface", icon: "bg-surface-2 text-muted", line: "bg-line", word: "Not yet" },
};

/** The slim row of setup steps at the top of Settings > Speech model. Hover or focus a step to see what to do. */
export function SpeechSetupSteps({ steps }: { steps: SetupStep[] }) {
  return (
    <nav aria-label="Speech setup steps" className="rounded-xl border border-line bg-surface px-3 py-2.5">
      <ol className="flex flex-wrap items-center gap-y-2">
        {steps.map((step, i) => {
          const look = LOOK[step.state];
          const tipId = `step-tip-${step.id}`;
          return (
            <li key={step.id} className="flex min-w-0 flex-1 basis-52 items-center">
              {i > 0 ? <span aria-hidden className={`mx-2 hidden h-0.5 w-6 shrink-0 rounded sm:block ${LOOK[steps[i - 1]?.state ?? "idle"].line}`} /> : null}
              <span className="group relative min-w-0 flex-1">
                <a
                  href={step.href}
                  aria-describedby={tipId}
                  className={`flex min-w-0 items-center gap-2.5 rounded-full border py-1 pl-1 pr-3 text-sm transition-colors hover:border-accent focus-visible:border-accent ${look.pill}`}
                >
                  <span className={`relative flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-4 ${look.icon}`}>
                    {ICONS[step.id]}
                    {step.state === "done" ? (
                      <CircleCheck aria-hidden className="absolute -bottom-1 -right-1 !size-3.5 rounded-full bg-surface text-people" />
                    ) : step.state === "todo" ? (
                      <CircleDot aria-hidden className="absolute -bottom-1 -right-1 !size-3.5 rounded-full bg-surface text-product" />
                    ) : null}
                  </span>
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate font-bold text-ink">
                      {i + 1}. {step.label}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      <span className="sr-only">{look.word}: </span>
                      {step.status}
                    </span>
                  </span>
                </a>
                <span
                  id={tipId}
                  role="tooltip"
                  className="pointer-events-none invisible absolute left-0 top-full z-30 mt-2 w-72 max-w-[80vw] rounded-lg bg-navy px-3 py-2 text-xs leading-snug text-on-brand opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
                >
                  {step.tip}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
