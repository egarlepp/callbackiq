import { ArrowRight, Circle, CircleAlert, ClipboardCheck, ListChecks, Play, Sparkles } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PHASE_META, statusText, stepIcon } from "@/components/guide/guide-ui";
import { CornerIcon } from "@/components/ui";
import { guideCounts, nextSteps, phaseOf, phaseProgress, type GuidePhase, type GuideStepView } from "@/lib/guide/steps";

/*
 * Home banner, Setup view: the guide's progress and next step on navy, laid out like Momentum's tiles.
 */

const AMBER = "#F2C46B";
/** The phase colors, lightened to read on navy. */
const PHASE_ON_NAVY: Record<GuidePhase, string> = { setup: "var(--brand-accent)", prepare: "#6FCF9C", practice: "#7FB2EA", prove: AMBER };

export const SETUP_ASIDE = "Goes away once Set up and Prepare are done";

const guideHref = (id: string) => `/guide?show=left&step=${id}`;

function NavyRing({ done, total, size }: { done: number; total: number; size: number }) {
  const c = 2 * Math.PI * 40;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`${done} of ${total} steps done`} className="shrink-0">
      <circle cx="50" cy="50" r="40" fill="none" strokeWidth="10" className="stroke-navy-line" />
      <circle cx="50" cy="50" r="40" fill="none" strokeWidth="10" strokeLinecap="round" stroke={PHASE_ON_NAVY.prepare} strokeDasharray={`${total ? (done / total) * c : 0} ${c}`} transform="rotate(-90 50 50)" />
      <text x="50" y="58" textAnchor="middle" className="fill-white text-[23px] font-extrabold">
        {done}/{total}
      </text>
    </svg>
  );
}

function PhaseBars({ steps, className }: { steps: readonly GuideStepView[]; className: string }) {
  return (
    <ol className={`grid min-w-0 flex-1 gap-x-5 gap-y-2.5 ${className}`}>
      {phaseProgress(steps).map(({ phase, done, total }) => (
        <li key={phase}>
          <div className="flex items-center justify-between gap-2 text-[13px] font-bold text-white">
            <span className="truncate">{PHASE_META[phase].name}</span>
            <span className="text-on-brand-muted">
              {done}/{total}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-navy-line">
            <div className="h-full rounded-full" style={{ width: `${total ? (done / total) * 100 : 0}%`, background: PHASE_ON_NAVY[phase] }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function Label({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.14em] text-on-brand-muted uppercase [&_svg]:size-3.5 [&_svg]:text-teal">
      {icon}
      {children}
    </span>
  );
}

export function SetupDoIt({ step }: { step: GuideStepView }) {
  return (
    <Link href={step.href} title={`${step.title}: ${step.action}`} className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md bg-teal px-3 text-sm font-bold text-navy">
      <Play className="size-4" aria-hidden />
      Do it
    </Link>
  );
}

function NextStep({ step, unlocks }: { step: GuideStepView; unlocks: boolean }) {
  const Icon = stepIcon(step.id);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border-2" style={{ borderColor: AMBER, color: AMBER }}>
        <Icon className="size-4.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-bold text-white">{step.title}</div>
        <div className="text-[13px]">
          <span style={{ color: AMBER }}>{statusText(step)}</span>
          <span className="text-on-brand-muted"> · {PHASE_META[phaseOf(step)].name}</span>
        </div>
        {unlocks ? (
          <div className="mt-0.5 flex items-start gap-1 text-[13px] text-on-brand-muted">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-teal" aria-hidden />
            {step.unlocks}
          </div>
        ) : null}
      </div>
      <SetupDoIt step={step} />
    </div>
  );
}

const TILE = "relative flex flex-col bg-navy/75 px-4.5 py-4 [&>*:not([aria-hidden])]:relative";

/** Option A: the Setup tab. */
export function SetupPanel({ steps }: { steps: readonly GuideStepView[] }) {
  const c = guideCounts(steps);
  const [first, ...rest] = nextSteps(steps);
  return (
    <div className="grid gap-px overflow-hidden rounded-xl border border-navy-line bg-navy-line lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1.35fr)_minmax(0,0.9fr)]">
      <div className={TILE}>
        <Label icon={<ClipboardCheck aria-hidden />}>Setup and progress</Label>
        <div className="mt-2.5 flex items-center gap-5">
          <NavyRing done={c.done} total={c.required} size={76} />
          <PhaseBars steps={steps} className="grid-cols-2" />
        </div>
      </div>
      <div className={TILE}>
        <Label icon={<Play aria-hidden />}>Do this next</Label>
        <div className="mt-2.5 flex flex-1 items-center">{first ? <NextStep step={first} unlocks /> : null}</div>
      </div>
      <div className={TILE}>
        <CornerIcon icon={<ListChecks />} onBrand />
        <Label icon={<ListChecks aria-hidden />}>Then</Label>
        <ul className="mt-2.5 flex flex-col gap-1.5 text-[13px]">
          {rest.slice(0, 2).map((s) => (
            <li key={s.id}>
              <Link href={guideHref(s.id)} title={`Open ${s.title} in the guide`} className="flex items-center gap-2 hover:underline">
                {s.state === "warn" ? <CircleAlert className="size-4 shrink-0" style={{ color: AMBER }} aria-hidden /> : <Circle className="size-4 shrink-0 text-on-brand-muted" aria-hidden />}
                <span className="shrink-0 font-semibold text-white">{s.title}</span>
                <span className="truncate text-on-brand-muted">{statusText(s)}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/guide" title="Open the setup and usage guide" className="mt-auto inline-flex items-center gap-1.5 pt-2 text-sm font-bold text-teal">
          Open the guide
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

/** Option B: one row that stays above the numbers, folded or not. */
export function SetupRow({ steps }: { steps: readonly GuideStepView[] }) {
  const c = guideCounts(steps);
  const first = nextSteps(steps)[0];
  return (
    <section aria-label="Setup and progress" className="grid items-center gap-x-8 gap-y-3 border-b border-navy-line px-4 py-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="flex items-center gap-4">
        <NavyRing done={c.done} total={c.required} size={56} />
        <div className="shrink-0">
          <div className="font-bold text-white">Setup and progress</div>
          <Link href="/guide" title="Open the setup and usage guide" className="inline-flex items-center gap-1 text-[13px] font-bold text-teal">
            Open the guide
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
        <PhaseBars steps={steps} className="grid-cols-2 min-[1600px]:grid-cols-4" />
      </div>
      {first ? <NextStep step={first} unlocks={false} /> : null}
    </section>
  );
}
