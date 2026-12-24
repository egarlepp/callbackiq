import { Map as MapIcon,
  AudioLines,
  BookMarked,
  Briefcase,
  Building2,
  CalendarDays,
  ChartLine,
  Check,
  ChevronDown,
  Circle,
  CircleAlert,
  CircleDashed,
  ClipboardList,
  Gauge,
  Handshake,
  KeyRound,
  ListChecks,
  Lock,
  Mic,
  NotebookPen,
  RefreshCw,
  Settings2,
  Target,
  Trophy,
  Upload,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { guideCounts, phaseProgress, type GuidePhase, type GuideStepView, type StepState } from "@/lib/guide/steps";

/** Each step's icon, on the path, in the list and on Home. */
export const STEP_ICON: Record<string, LucideIcon> = {
  vault: Lock,
  claude: KeyRound,
  speech: Mic,
  calendar: CalendarDays,
  job: Briefcase,
  import: Upload,
  profile: UserCheck,
  targeting: Target,
  research: Building2,
  practice: AudioLines,
  library: BookMarked,
  mock: Users,
  debrief: NotebookPen,
  insights: MapIcon,
  progress: ChartLine,
  calibrate: Gauge,
  offer: Handshake,
};

export function stepIcon(id: string): LucideIcon {
  return STEP_ICON[id] ?? Circle;
}

export interface PhaseMeta {
  name: string;
  about: string;
  icon: LucideIcon;
  /** Text color, solid background, border and soft background classes for the phase. */
  ink: string;
  bg: string;
  border: string;
  soft: string;
}

export const PHASE_META: Record<GuidePhase, PhaseMeta> = {
  setup: {
    name: "Set up once",
    about: "The vault, an AI model and speech. About ten minutes.",
    icon: Settings2,
    ink: "text-accent-text",
    bg: "bg-accent",
    border: "border-accent",
    soft: "bg-surface-2",
  },
  prepare: {
    name: "Prepare",
    about: "The job, your interviews, your facts and your research.",
    icon: ClipboardList,
    ink: "text-people",
    bg: "bg-people",
    border: "border-people",
    soft: "bg-people-soft",
  },
  practice: {
    name: "Practice",
    about: "Say the answers out loud until they hold up.",
    icon: Mic,
    ink: "text-process",
    bg: "bg-process",
    border: "border-process",
    soft: "bg-process-soft",
  },
  prove: {
    name: "Prove",
    about: "Debrief each round and check your progress against the scorer.",
    icon: Trophy,
    ink: "text-product",
    bg: "bg-product",
    border: "border-product",
    soft: "bg-product-soft",
  },
};

export const STATE_META: Record<StepState, { small: ReactNode; label: string; ink: string }> = {
  done: { small: <Check className="size-4 shrink-0 text-people" aria-hidden />, label: "Done", ink: "text-people" },
  warn: { small: <CircleAlert className="size-4 shrink-0 text-product" aria-hidden />, label: "Needs attention", ink: "text-product" },
  todo: { small: <Circle className="size-4 shrink-0 text-muted" aria-hidden />, label: "Not started", ink: "text-muted" },
  optional: { small: <CircleDashed className="size-4 shrink-0 text-muted" aria-hidden />, label: "Optional", ink: "text-muted" },
  anytime: { small: <RefreshCw className="size-4 shrink-0 text-process" aria-hidden />, label: "Any time", ink: "text-process" },
};

/** The step's status line, or the state's name when the step has none. */
export function statusText(step: GuideStepView): string {
  return step.status ?? STATE_META[step.state].label;
}

export function Ring({ done, total, size = 88 }: { done: number; total: number; size?: number }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`${done} of ${total} steps done`} className="shrink-0">
      <circle cx="50" cy="50" r={r} fill="none" strokeWidth="10" className="stroke-line" />
      {done > 0 ? (
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          className="stroke-people"
          strokeDasharray={`${total ? (done / total) * c : 0} ${c}`}
          transform="rotate(-90 50 50)"
        />
      ) : null}
      <text x="50" y="57" textAnchor="middle" className="fill-ink text-[22px] font-extrabold">
        {done}/{total}
      </text>
    </svg>
  );
}

export function Bar({ value, total, className }: { value: number; total: number; className: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className={`h-full rounded-full ${className}`} style={{ width: `${total ? (value / total) * 100 : 0}%` }} />
    </div>
  );
}

/** One bar per phase, two to a row. A phase links to `hrefFor(phase)` when given. */
export function PhaseBars({ steps, hrefFor, className = "" }: { steps: readonly GuideStepView[]; hrefFor?: (phase: GuidePhase) => string; className?: string }) {
  return (
    <ol className={`grid grid-cols-2 gap-x-5 gap-y-2 ${className}`}>
      {phaseProgress(steps).map(({ phase, done, total }) => {
        const p = PHASE_META[phase];
        const label = (
          <>
            <span className={p.ink}>{p.name}</span>
            <span className="text-muted">
              {done}/{total}
            </span>
          </>
        );
        return (
          <li key={phase}>
            {hrefFor ? (
              <a href={hrefFor(phase)} title={`Show the ${p.name} steps`} className="flex items-center justify-between text-[13px] font-bold hover:underline">
                {label}
              </a>
            ) : (
              <div className="flex items-center justify-between text-[13px] font-bold">{label}</div>
            )}
            <div className="mt-1">
              <Bar value={done} total={total} className={p.bg} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ProgressCard({ steps, hrefFor }: { steps: readonly GuideStepView[]; hrefFor?: (phase: GuidePhase) => string }) {
  const c = guideCounts(steps);
  return (
    <section className="card overflow-hidden rounded-xl border border-line bg-surface" aria-labelledby="guide-progress">
      <div className="card-bar flex items-center gap-2 border-b border-line px-5 py-3">
        <ListChecks className="size-5 text-accent-text" aria-hidden />
        <h2 id="guide-progress" className="text-base font-bold text-ink">
          Your progress
        </h2>
      </div>
      <div className="flex items-center gap-4 px-5 pt-4 pb-3">
        <Ring done={c.done} total={c.required} />
        <div className="text-sm">
          <div className="font-bold text-ink">
            {c.required - c.done} {c.required - c.done === 1 ? "step" : "steps"} left
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-product">
            {STATE_META.warn.small} {c.warn} need attention
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-muted">
            {STATE_META.todo.small} {c.todo} not started
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-muted">
            {STATE_META.optional.small} {c.optional} optional
          </div>
        </div>
      </div>
      <PhaseBars steps={steps} hrefFor={hrefFor} className="border-t border-line px-5 py-3" />
    </section>
  );
}

/** A reference card that shows its first lines and opens for the rest. */
export function FoldNote({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <details className="group/fold self-start rounded-xl border border-line bg-surface text-sm">
      <summary className="block cursor-pointer list-none p-4 [&::-webkit-details-marker]:hidden" title={`Show all of ${title}`}>
        <h2 className="flex items-center gap-2 font-bold text-ink">
          <span className="text-accent-text [&_svg]:size-4" aria-hidden>
            {icon}
          </span>
          {title}
          <ChevronDown className="ml-auto size-4 text-muted transition-transform group-open/fold:rotate-180" aria-hidden />
        </h2>
        <div className="mt-1.5 line-clamp-3 group-open/fold:line-clamp-none [&_p+p]:mt-2">{children}</div>
        <span className="mt-1.5 inline-block text-xs font-bold text-accent-text group-open/fold:hidden">Show more</span>
        <span className="mt-1.5 hidden text-xs font-bold text-accent-text group-open/fold:inline-block">Show less</span>
      </summary>
    </details>
  );
}
