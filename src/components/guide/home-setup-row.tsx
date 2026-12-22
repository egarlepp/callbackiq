import { ArrowRight, Play } from "lucide-react";
import Link from "next/link";
import { guideCounts, nextSteps, phaseOf, phaseProgress, type GuidePhase, type GuideStepView } from "@/lib/guide/steps";
import { PHASE_META, statusText, stepIcon } from "./guide-ui";

const AMBER = "#F2C46B";
const GREEN = "#6FCF9C";

/** The guide's phase colors, lightened to read on the banner. */
const PHASE_ON_BRAND: Record<GuidePhase, string> = {
  setup: "var(--brand-accent)",
  prepare: GREEN,
  practice: "#7FB2EA",
  prove: AMBER,
};

function BannerRing({ done, total }: { done: number; total: number }) {
  const c = 2 * Math.PI * 40;
  return (
    <svg viewBox="0 0 100 100" width={56} height={56} role="img" aria-label={`${done} of ${total} steps done`} className="shrink-0">
      <circle cx="50" cy="50" r="40" fill="none" strokeWidth="10" className="stroke-navy-line" />
      {done > 0 ? (
        <circle
          cx="50"
          cy="50"
          r="40"
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          stroke={GREEN}
          strokeDasharray={`${total ? (done / total) * c : 0} ${c}`}
          transform="rotate(-90 50 50)"
        />
      ) : null}
      <text x="50" y="58" textAnchor="middle" className="fill-white text-[23px] font-extrabold">
        {done}/{total}
      </text>
    </svg>
  );
}

/**
 * Setup and progress on Home: one row at the top of the banner's numbers card, with the guide's progress and its
 * next step. It is not part of what Hide folds. Home shows it only while a Set up or Prepare step is left
 * (homeSetupShown).
 */
export function HomeSetupRow({ steps }: { steps: readonly GuideStepView[] }) {
  const counts = guideCounts(steps);
  const next = nextSteps(steps)[0];
  const NextIcon = stepIcon(next?.id ?? "");
  return (
    <section aria-labelledby="home-setup" className="grid items-center gap-x-8 gap-y-3 px-4 py-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="flex items-center gap-4">
        <BannerRing done={counts.done} total={counts.required} />
        <div className="shrink-0">
          <h2 id="home-setup" className="text-base font-bold text-white">
            Setup and progress
          </h2>
          <Link href="/guide" title="Open the setup and usage guide" className="inline-flex items-center gap-1 text-[13px] font-bold text-teal hover:underline">
            Open the guide
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
        <ol className="grid min-w-0 flex-1 grid-cols-2 gap-x-5 gap-y-2.5 min-[1600px]:grid-cols-4">
          {phaseProgress(steps).map(({ phase, done, total }) => (
            <li key={phase}>
              <div className="flex items-center justify-between gap-2 text-[13px] font-bold text-white">
                <span className="truncate">{PHASE_META[phase].name}</span>
                <span className="text-on-brand-muted">
                  {done}/{total}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-navy-line">
                <div className="h-full rounded-full" style={{ width: `${total ? (done / total) * 100 : 0}%`, background: PHASE_ON_BRAND[phase] }} />
              </div>
            </li>
          ))}
        </ol>
      </div>
      {next ? (
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border-2" style={{ borderColor: AMBER, color: AMBER }}>
            <NextIcon className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1" title={`Unlocks: ${next.unlocks}`}>
            <div className="font-bold text-white">
              <span className="sr-only">Do this next: </span>
              {next.title}
            </div>
            <div className="text-[13px]">
              <span style={{ color: AMBER }}>{statusText(next)}</span>
              <span className="text-on-brand-muted"> · {PHASE_META[phaseOf(next)].name}</span>
            </div>
          </div>
          <Link
            href={next.href}
            title={`${next.title}: ${next.action}`}
            className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md bg-teal px-3 text-sm font-bold text-navy"
          >
            <Play className="size-4" aria-hidden />
            Do it
          </Link>
        </div>
      ) : null}
    </section>
  );
}
