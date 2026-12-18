import { ArrowRight, ClipboardCheck, Play, Sparkles } from "lucide-react";
import Link from "next/link";
import { guideCounts, nextSteps, phaseOf, type GuideStepView } from "@/lib/guide/steps";
import { PHASE_META, PhaseBars, Ring, STATE_META, statusText, stepIcon } from "./guide-ui";

const TILE: Record<string, string> = {
  warn: "border-product bg-product-soft text-product",
  todo: "border-line-2 bg-surface text-muted",
};

/**
 * Home's Setup and progress card: the guide's progress chart and its next step. Home shows it only while a
 * Set up or Prepare step is left (homeSetupCardShown).
 */
export function HomeSetupCard({ steps }: { steps: readonly GuideStepView[] }) {
  const c = guideCounts(steps);
  const [first, ...rest] = nextSteps(steps);
  const more = rest.length - Math.min(rest.length, 2);
  const FirstIcon = stepIcon(first?.id ?? "");
  const guideHref = (id: string) => `/guide?show=left&step=${id}`;
  return (
    <section className="card self-start overflow-hidden rounded-xl border border-line bg-surface" aria-labelledby="home-setup">
      <div className="card-bar flex items-center gap-2 border-b border-line px-5 py-3">
        <ClipboardCheck className="size-5 shrink-0 text-accent-text" aria-hidden />
        <h2 id="home-setup" className="text-[17px] font-bold text-ink">
          Setup and progress
        </h2>
        <span className="ml-auto text-sm font-bold text-ink">
          {c.done} of {c.required}
        </span>
      </div>
      <div className="flex items-center gap-5 px-5 pt-4">
        <Ring done={c.done} total={c.required} size={76} />
        <PhaseBars steps={steps} className="flex-1 gap-x-4" />
      </div>
      {first ? (
        <div className="m-5 rounded-lg border border-line bg-surface-2 p-4">
          <div className="text-[11px] font-extrabold tracking-[0.14em] text-accent-text uppercase">Do this next</div>
          <div className="mt-1.5 flex items-start gap-3">
            <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl border-2 ${TILE[first.state] ?? TILE.todo}`}>
              <FirstIcon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-bold text-ink">{first.title}</div>
              <div className={`text-[13px] ${STATE_META[first.state].ink}`}>
                {statusText(first)} · <span className={PHASE_META[phaseOf(first)].ink}>{PHASE_META[phaseOf(first)].name}</span>
              </div>
              <div className="mt-1 flex items-start gap-1 text-[13px] text-muted">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent-text" aria-hidden />
                {first.unlocks}
              </div>
            </div>
            <Link
              href={first.href}
              title={first.action}
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-bold text-on-accent"
            >
              <Play className="size-4" aria-hidden />
              Do it
            </Link>
          </div>
          {rest.length ? (
            <ul className="mt-3 flex flex-col gap-1.5 border-t border-line pt-3 text-[13px]">
              {rest.slice(0, 2).map((s) => (
                <li key={s.id}>
                  <Link href={guideHref(s.id)} title={`Open ${s.title} in the guide`} className="flex items-center gap-2 hover:underline">
                    {STATE_META[s.state].small}
                    <span className="shrink-0 font-semibold text-ink">{s.title}</span>
                    <span className="truncate text-muted">{statusText(s)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <div className="h-5" />
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm">
        <span className="text-muted">{more ? `${more} more in the guide` : "Practice and Prove carry on in the guide"}</span>
        <Link href="/guide" title="Open the setup and usage guide" className="inline-flex items-center gap-1.5 font-bold text-accent-text">
          Open the guide
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </section>
  );
}
