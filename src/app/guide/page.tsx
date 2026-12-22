import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CircleAlert,
  CircleDashed,
  Lightbulb,
  ListOrdered,
  Play,
  Route,
  Shield,
  Sparkles,
  Terminal,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { Chip, PageHeader } from "@/components/ui";
import { FoldNote, PHASE_META, ProgressCard, STATE_META, statusText, stepIcon } from "@/components/guide/guide-ui";
import { guideSnapshot } from "@/lib/guide/snapshot";
import {
  FULL_GUIDE_URL,
  GUIDE_PHASES,
  guideCounts,
  guideProgress,
  isRequired,
  nextSteps,
  phaseOf,
  type GuideStepView,
  type StepState,
} from "@/lib/guide/steps";

export const dynamic = "force-dynamic";

const FILTERS = [
  { key: "left", label: "To do", match: (s: GuideStepView) => s.state !== "done" },
  { key: "warn", label: "Attention", match: (s: GuideStepView) => s.state === "warn" },
  { key: "done", label: "Done", match: (s: GuideStepView) => s.state === "done" },
  { key: "all", label: "All", match: () => true },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];

function nodeClass(state: StepState, phaseBg: string): string {
  switch (state) {
    case "done":
      return `${phaseBg} border-transparent text-white shadow-sm`;
    case "warn":
      return "bg-product-soft border-product text-product";
    case "anytime":
      return "bg-process-soft border-process text-process";
    case "optional":
      return "bg-surface border-dashed border-line-2 text-muted";
    default:
      return "bg-surface border-line-2 text-muted";
  }
}

function NodeBadge({ state }: { state: StepState }) {
  const icon =
    state === "done" ? (
      <Check className="size-3 text-people" strokeWidth={3} />
    ) : state === "warn" ? (
      <CircleAlert className="size-3 text-product" strokeWidth={3} />
    ) : state === "optional" ? (
      <CircleDashed className="size-3 text-muted" />
    ) : null;
  return icon ? (
    <span className="absolute -right-1.5 -bottom-1.5 flex size-5 items-center justify-center rounded-full border border-line bg-surface" aria-hidden>
      {icon}
    </span>
  ) : null;
}

function PathCard({ steps, picked, nextId, href }: { steps: GuideStepView[]; picked: GuideStepView; nextId: string | undefined; href: (id: string) => string }) {
  return (
    <section className="card mb-5 overflow-hidden rounded-xl border border-line bg-surface" aria-labelledby="guide-path">
      <div className="card-bar flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line px-5 py-3">
        <h2 id="guide-path" className="flex items-center gap-2 text-base font-bold text-ink">
          <Route className="size-5 text-accent-text" aria-hidden />
          Your path
        </h2>
        <span className="text-sm text-muted">Click a step to open it</span>
        <span className="ml-auto flex flex-wrap items-center gap-4 text-xs text-muted">
          <span className="flex items-center gap-1">
            <Check className="size-3.5 text-people" aria-hidden />
            Done
          </span>
          <span className="flex items-center gap-1">
            <CircleAlert className="size-3.5 text-product" aria-hidden />
            Needs attention
          </span>
          <span className="flex items-center gap-1">
            <span className="size-3 rounded-full border-2 border-line-2" aria-hidden />
            Not started
          </span>
          <span className="flex items-center gap-1">
            <CircleDashed className="size-3.5" aria-hidden />
            Optional
          </span>
        </span>
      </div>
      <div className="relative flex overflow-x-auto">
        {GUIDE_PHASES.map((phase, pi) => {
          const p = PHASE_META[phase];
          const inPhase = steps.filter((s) => phaseOf(s) === phase);
          const required = inPhase.filter(isRequired);
          const PhaseIcon = p.icon;
          return (
            <div key={phase} id={`phase-${phase}`} className={`min-w-[260px] basis-0 ${pi ? "border-l border-dashed border-line-2" : ""}`} style={{ flexGrow: inPhase.length }}>
              <div className={`h-1 ${p.bg}`} aria-hidden />
              <div className="flex items-center gap-2 px-4 pt-3">
                <span className={`flex size-7 items-center justify-center rounded-lg ${p.soft} ${p.ink}`}>
                  <PhaseIcon className="size-4" aria-hidden />
                </span>
                <span className={`text-[12px] font-extrabold tracking-widest uppercase ${p.ink}`}>{p.name}</span>
                <span className="ml-auto text-xs font-bold text-muted">
                  {required.filter((s) => s.state === "done").length} of {required.length}
                </span>
              </div>
              <ol className="relative flex justify-around px-2 pt-5 pb-4">
                <span className="absolute top-[42px] right-10 left-10 h-0.5 bg-line" aria-hidden />
                {inPhase.map((s) => {
                  const Icon = stepIcon(s.id);
                  const on = s.id === picked.id;
                  const n = steps.indexOf(s) + 1;
                  return (
                    <li key={s.id} className="relative flex w-20 flex-col items-center">
                      {s.id === nextId ? (
                        <span className="absolute -top-4 rounded-full bg-accent px-1.5 text-[10px] font-extrabold tracking-wide text-on-accent uppercase">Next</span>
                      ) : null}
                      <Link
                        href={href(s.id)}
                        scroll={false}
                        title={`${n}. ${s.title}: ${statusText(s)}`}
                        aria-current={on ? "step" : undefined}
                        className={`relative flex size-11 items-center justify-center rounded-2xl border-2 transition-transform hover:-translate-y-0.5 ${nodeClass(s.state, p.bg)} ${on ? "ring-2 ring-accent ring-offset-2 ring-offset-surface" : ""}`}
                      >
                        <Icon className="size-5" aria-hidden />
                        <span className="sr-only">
                          {n}. {s.title}: {statusText(s)}
                        </span>
                        <NodeBadge state={s.state} />
                      </Link>
                      <span className={`mt-2 text-center text-[12px] leading-tight ${on ? "font-extrabold text-ink" : "font-semibold"}`} aria-hidden>
                        <span className="text-muted">{n}.</span> {s.short}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StepDetail({ steps, picked, href }: { steps: GuideStepView[]; picked: GuideStepView; href: (id: string) => string }) {
  const phase = PHASE_META[phaseOf(picked)];
  const Icon = stepIcon(picked.id);
  const meta = STATE_META[picked.state];
  const index = steps.indexOf(picked);
  const prev = steps[index - 1];
  const next = steps[index + 1];
  return (
    <section className="card overflow-hidden rounded-xl border border-line bg-surface" aria-labelledby="guide-step">
      <div className="card-bar flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
        <Icon className="size-5 text-accent-text" aria-hidden />
        <h2 id="guide-step" className="text-lg font-bold text-ink">
          {index + 1}. {picked.title}
        </h2>
        <span className="flex items-center gap-1.5 text-sm text-muted">
          {meta.small} {meta.label}
        </span>
        <span className={`ml-auto text-xs font-extrabold tracking-widest uppercase ${phase.ink}`}>{phase.name}</span>
      </div>
      <div className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_260px]">
        <div className="min-w-0">
          {picked.status ? (
            <div className="mb-3">
              <Chip tone={picked.state === "done" ? "people" : picked.state === "warn" ? "product" : undefined}>Now: {picked.status}</Chip>
            </div>
          ) : null}
          <p className="text-[15px]">{picked.what}</p>
          {picked.tips.length ? (
            <>
              <h3 className="mt-4 mb-1.5 flex items-center gap-1.5 text-sm font-bold text-ink">
                <Lightbulb className="size-4 text-accent-text" aria-hidden />
                Tips
              </h3>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
                {picked.tips.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
        <aside className="flex flex-col gap-3">
          <div className={`rounded-lg p-3 text-sm ${phase.soft}`}>
            <div className="mb-1 flex items-center gap-1.5 font-bold text-ink">
              <Sparkles className="size-4 text-accent-text" aria-hidden />
              What it unlocks
            </div>
            {picked.unlocks}
          </div>
          {picked.needs ? (
            <div className="rounded-lg border border-line p-3 text-sm">
              <div className="mb-1 flex items-center gap-1.5 font-bold text-ink">
                <TriangleAlert className="size-4 text-product" aria-hidden />
                Needs first
              </div>
              {picked.needs}
            </div>
          ) : null}
          <Link
            href={picked.href}
            title={picked.action}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-bold text-on-accent"
          >
            <Play className="size-4" aria-hidden />
            {picked.action}
          </Link>
        </aside>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-line px-5 py-3 text-sm">
        {prev ? (
          <Link href={href(prev.id)} scroll={false} title={`Back to ${prev.title}`} className="flex items-center gap-1.5 font-semibold text-accent-text">
            <ArrowLeft className="size-4" aria-hidden />
            {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link href={href(next.id)} scroll={false} title={`On to ${next.title}`} className="flex items-center gap-1.5 text-right font-semibold text-accent-text">
            {next.title}
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function Reference() {
  const code = "rounded bg-surface-2 px-1 font-mono text-[12px]";
  return (
    <section className="mt-6 grid items-start gap-4 md:grid-cols-3" aria-label="Running, costs and privacy">
      <FoldNote icon={<Terminal />} title="Start and update">
        <p>
          From the app folder, start with <code className={code}>npm run dev</code>. To update, stop it with Ctrl+C, then run{" "}
          <code className={code}>npm run setup:update -- --start</code>: it pulls the new version, installs, checks this computer and starts
          the app. <code className={code}>npm run setup:check</code> runs the checks alone.
        </p>
        <p>
          Database updates apply when you next unlock. Download a backup first under Settings, Backup and export: the file stays encrypted, so any drive
          will do. Settings, Storage shows where your data is and how much space it uses.
        </p>
      </FoldNote>
      <FoldNote icon={<Wallet />} title="What it costs">
        <p>
          The app is free. Your AI service bills what you use: mainly scoring practice answers, plus extraction, job analysis, mock debriefs, company
          briefs and cheat sheets. A model on this computer costs nothing per use.
        </p>
        <p>The Usage tab of Settings, AI models and usage shows the estimated cost of every Claude run. Sonnet 5.5 is the cheaper Claude choice for everyday practice.</p>
      </FoldNote>
      <FoldNote icon={<Shield />} title="What leaves this computer">
        <p>Only text, only when you press the button for it, and only to the AI service you picked for that task. Settings lists every kind of request and what it sends.</p>
        <p>Audio stays here when a speech model is set up. Company briefs send only the company name, role title and the topics you pick.</p>
      </FoldNote>
    </section>
  );
}

export default async function GuidePage({ searchParams }: { searchParams: Promise<{ step?: string; show?: string }> }) {
  const sp = await searchParams;
  const steps = guideProgress(await guideSnapshot());
  const c = guideCounts(steps);
  const queue = nextSteps(steps);
  const show: FilterKey = FILTERS.find((f) => f.key === sp.show)?.key ?? "left";
  const picked = steps.find((s) => s.id === sp.step) ?? queue[0] ?? steps[0];
  if (!picked) throw new Error("The guide has no steps.");
  const href = (id: string, filter: FilterKey = show) => `/guide?show=${filter}&step=${id}`;
  const shown = steps.filter(FILTERS.find((f) => f.key === show)?.match ?? (() => true));
  const after = queue.filter((s) => s.id !== picked.id).slice(0, 3);

  return (
    <>
      <PageHeader title="Setup and usage guide">
        The order that gets the most out of CallbackIQ, ticked off from your own data. {c.done} of {c.required} required steps done, {c.warn} need
        attention, {c.todo} not started.
      </PageHeader>

      <PathCard steps={steps} picked={picked} nextId={queue[0]?.id} href={href} />

      <div className="grid items-start gap-5 lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <ProgressCard steps={steps} />
          <section className="card overflow-hidden rounded-xl border border-line bg-surface" aria-label="Steps">
            <div className="flex gap-1 border-b border-line p-2 text-sm font-semibold" role="tablist">
              {FILTERS.map((f) => (
                <Link
                  key={f.key}
                  href={href(picked.id, f.key)}
                  scroll={false}
                  role="tab"
                  aria-selected={show === f.key}
                  title={`Show ${f.key === "all" ? "every step" : f.key === "left" ? "the steps still to do" : f.key === "warn" ? "the steps that need attention" : "the finished steps"}`}
                  className={`flex-1 rounded-md px-2 py-1.5 text-center whitespace-nowrap ${show === f.key ? "bg-accent text-on-accent" : "text-muted hover:bg-surface-2"}`}
                >
                  {f.label} <span className="opacity-75">{steps.filter(f.match).length}</span>
                </Link>
              ))}
            </div>
            {shown.length ? (
              <ol>
                {shown.map((s) => {
                  const Icon = stepIcon(s.id);
                  const p = PHASE_META[phaseOf(s)];
                  const on = s.id === picked.id;
                  return (
                    <li key={s.id} className="border-t border-line first:border-t-0">
                      <Link
                        href={href(s.id)}
                        scroll={false}
                        title={`Open ${s.title}`}
                        aria-current={on ? "step" : undefined}
                        className={`flex items-center gap-3 border-l-4 px-4 py-2.5 ${on ? `${p.border} bg-surface-2` : "border-transparent hover:bg-surface-2"}`}
                      >
                        {STATE_META[s.state].small}
                        <Icon className={`size-4 shrink-0 ${p.ink}`} aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-ink">{s.title}</span>
                          <span className={`block truncate text-xs ${STATE_META[s.state].ink}`}>{statusText(s)}</span>
                        </span>
                        <span className="text-xs font-bold text-muted">{steps.indexOf(s) + 1}</span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="px-4 py-5 text-sm text-muted">Nothing here right now.</p>
            )}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <StepDetail steps={steps} picked={picked} href={href} />
          {after.length ? (
            <section className="card overflow-hidden rounded-xl border border-line bg-surface" aria-labelledby="guide-after">
              <div className="card-bar flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
                <ListOrdered className="size-5 text-accent-text" aria-hidden />
                <h2 id="guide-after" className="text-base font-bold text-ink">
                  After this
                </h2>
                <span className="text-sm text-muted">Started steps first, then new ones</span>
              </div>
              <ol className="grid gap-3 p-4 md:grid-cols-3">
                {after.map((s) => {
                  const Icon = stepIcon(s.id);
                  const p = PHASE_META[phaseOf(s)];
                  return (
                    <li key={s.id}>
                      <Link
                        href={href(s.id)}
                        scroll={false}
                        title={`Open ${s.title}`}
                        className={`flex h-full flex-col gap-1.5 rounded-lg border border-t-4 border-line ${p.border} p-3 hover:bg-surface-2`}
                      >
                        <span className="flex items-center gap-2">
                          <Icon className={`size-4 shrink-0 ${p.ink}`} aria-hidden />
                          <span className="text-sm font-bold text-ink">
                            {steps.indexOf(s) + 1}. {s.title}
                          </span>
                        </span>
                        <span className={`text-xs font-semibold ${STATE_META[s.state].ink}`}>{statusText(s)}</span>
                        <span className="text-xs text-muted">{s.unlocks}</span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : null}
        </div>
      </div>

      <Reference />

      <p className="mt-6 flex items-center gap-2 text-sm">
        <BookOpen className="size-4 text-accent-text" aria-hidden />
        Install steps for Windows, Mac and Linux, and troubleshooting, are in the{" "}
        <a href={FULL_GUIDE_URL} target="_blank" rel="noreferrer" className="font-bold text-accent-text underline">
          full guide
        </a>{" "}
        (docs/GUIDE.md in the app folder).
      </p>
    </>
  );
}
