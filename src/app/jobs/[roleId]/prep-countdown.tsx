import { ArrowDown, ArrowRight, ArrowUp, CalendarClock, CalendarDays, CalendarRange, Check, CheckCircle2, Circle, EyeOff, FileSearch, Flag, ListChecks, ListPlus, Mic, Pencil, RotateCcw, Save, Trash2, Undo2, Users, X } from "lucide-react";
import Link from "next/link";
import {
  addPrepStepAction,
  deletePrepStepAction,
  editPrepStepAction,
  hidePrepStepAction,
  movePrepStepAction,
  resetPrepStepsAction,
  savePrepStepsForKindAction,
  togglePrepAction,
} from "../prep-actions";
import { adaptRoundAction, drillRoundQuestionsAction, mockRoundAction } from "../requirements-actions";
import { SubmitButton } from "@/components/submit-button";
import { inputClass, selectClass } from "@/components/ui";
import { formatDate } from "@/lib/jobs/calendar";
import { offsetLabel, PREP_GROUP_LABELS, PREP_GROUPS, PREP_SOURCE_LABELS, type PrepGroup, type PrepSource, type PrepStepView } from "@/lib/jobs/prep";
import { boardFilterKey, boardFilters, BOARD_FILTER_LABELS, doNow, prepBoard, type BoardColumnKey, type BoardFilterKey } from "@/lib/jobs/prep-board";
import { jobFitHref } from "@/lib/links";
import type { RoundPrepPlan } from "@/lib/services/prep-steps";
import { PrepBoard, type BoardColumnView } from "./prep-board";

const OFFSET_CHOICES = [14, 10, 7, 6, 5, 4, 3, 2, 1, 0, -1, -2];
const offsetChoices = (current: number) => (OFFSET_CHOICES.includes(current) ? OFFSET_CHOICES : [...OFFSET_CHOICES, current].sort((a, b) => b - a));

const SOURCE_HINT: Record<PrepSource, string> = {
  kind: "From this kind of round",
  document: "From this round's documents",
  yours: "Your own step",
};
const SOURCE_CLASS: Record<PrepSource, string> = {
  kind: "border-line text-muted",
  document: "border-accent text-accent-text",
  yours: "border-people text-people",
};

interface Ctx {
  roleId: string;
  companyId: string | null;
  roundId: string;
  /** The hiring step the interview was booked as. */
  stepId: string | null;
}

function stepHref(step: PrepStepView, { roleId, companyId, roundId, stepId }: Ctx): string | null {
  switch (step.link) {
    case "targeting":
      return jobFitHref(roleId);
    case "practice":
      return jobFitHref(roleId, { hash: "practice" });
    case "research":
      return companyId ? `/companies/${companyId}#research` : "/companies";
    case "mock":
      return `/mock?role=${roleId}`;
    case "stories":
      return "/stories";
    case "cv":
      return `/jobs/${roleId}?docs=1#files`;
    case "debrief":
      return `#debrief-${roundId}`;
    case "sheet":
      return `/jobs/${roleId}/sheet/${roundId}`;
    case "round":
      return stepId ? `/jobs/${roleId}?step=${stepId}&req=${stepId}&sec=prep#step-${stepId}` : null;
    default:
      return null;
  }
}

function SourcePill({ source }: { source: PrepSource | null }) {
  if (!source) return null;
  return (
    <span className={`rounded-full border px-1.5 py-px text-[10px] font-bold tracking-wide uppercase ${SOURCE_CLASS[source]}`} title={SOURCE_HINT[source]}>
      {PREP_SOURCE_LABELS[source]}
    </span>
  );
}

/** Where a step is done: a link, or a button that starts this round's drill or mock. */
function StepGo({ s, ctx }: { s: PrepStepView; ctx: Ctx }) {
  if (s.done) return null;
  const go = "inline-flex items-center gap-1 font-bold text-accent-text";
  if (ctx.stepId && (s.link === "drill" || s.link === "round-mock")) {
    const drill = s.link === "drill";
    return (
      <form action={(drill ? drillRoundQuestionsAction : mockRoundAction).bind(null, ctx.roleId, ctx.stepId)}>
        <input type="hidden" name="from" value="round" />
        <button type="submit" className={go} title={drill ? "Start a practice drill on this round's questions to expect" : "Start a full mock of this round: its agenda, its questions and yours"}>
          {drill ? <Mic className="size-3.5" aria-hidden /> : <Users className="size-3.5" aria-hidden />}
          {drill ? "Start the drill" : "Run the mock"}
        </button>
      </form>
    );
  }
  const href = stepHref(s, ctx);
  if (!href) return null;
  return (
    <Link href={href} className={go} aria-label={`Go: ${s.title}`} title={s.link === "round" ? "Open this step in the round's structure" : `Go: ${s.title}`}>
      {s.link === "round" ? "In the round" : "Go"}
      <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}

const COLUMN_ICON: Record<BoardColumnKey, typeof Flag> = { early: CalendarRange, d4: CalendarDays, d3: CalendarDays, d2: CalendarDays, d1: CalendarClock, day: Flag };
const FILTER_TONE: Record<BoardFilterKey, string> = { ...SOURCE_CLASS, kind: "border-line text-ink", every: "border-line text-ink", job: "border-line text-ink" };

function TickButton({ s, ctx }: { s: PrepStepView; ctx: Ctx }) {
  return (
    <form action={togglePrepAction.bind(null, ctx.roleId, ctx.roundId, s.id, !s.done)}>
      <button
        title={s.autoDone ? `Done in the app: ${s.title}` : s.done ? `Mark "${s.title}" as not done` : `Mark "${s.title}" as done`}
        type="submit"
        disabled={s.autoDone}
        aria-label={s.done ? `Mark "${s.title}" not done` : `Mark "${s.title}" done`}
        className="-m-1 grid size-7 place-items-center rounded-full hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent"
      >
        {s.done ? <CheckCircle2 className="size-5 text-people" aria-hidden /> : <Circle className="size-5 text-muted" aria-hidden />}
      </button>
    </form>
  );
}

/** A pill saying what a step is: who wrote it, or the set every round or the whole job gets. */
function KindPill({ s }: { s: PrepStepView }) {
  if (s.source) return <SourcePill source={s.source} />;
  if (s.group === "round") return null;
  return (
    <span className="rounded-full border border-line px-1.5 py-px text-[10px] font-bold tracking-wide text-muted uppercase" title={s.group === "every" ? "A step every round gets" : "A step for the whole job, done once"}>
      {BOARD_FILTER_LABELS[s.group]}
    </span>
  );
}

/** One step as a card on the board. `day` is shown when its column holds more than one day. */
function StepCard({ s, ctx, day }: { s: PrepStepView; ctx: Ctx; day: boolean }) {
  return (
    <div className={`flex items-start gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-sm ${s.done ? "text-muted" : ""}`}>
      <TickButton s={s} ctx={ctx} />
      <div className="min-w-0 flex-1">
        <span className={`leading-snug font-semibold ${s.done ? "line-through decoration-1" : "text-ink"}`}>{s.title}</span>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
          <KindPill s={s} />
          {s.autoDone ? <span className="rounded-full bg-people-soft px-2 py-0.5 text-[11px] font-bold text-people">Done in the app</span> : null}
          {s.overdue || s.dueNow || day ? (
            <span
              className={s.overdue ? "font-bold text-product" : s.dueNow ? "font-bold text-accent-text" : "text-muted"}
              title={
                s.overdue
                  ? `Due ${formatDate(s.dueDate, true)}. Overdue because the interview is less than 24 hours away`
                  : s.dueNow
                    ? `Due ${formatDate(s.dueDate, true)}. Not overdue yet: that only starts 24 hours before the interview`
                    : `Due ${formatDate(s.dueDate, true)}`
              }
            >
              {s.overdue ? "Overdue" : s.dueNow ? "Do now" : ""}
              {(s.overdue || s.dueNow) && day ? " · " : ""}
              {day ? offsetLabel(s.offsetDays) : ""}
            </span>
          ) : null}
          <StepGo s={s} ctx={ctx} />
        </div>
      </div>
      {s.custom ? (
        <form action={deletePrepStepAction.bind(null, ctx.roleId, ctx.roundId, s.id)}>
          <button title={`Delete the step "${s.title}"`} type="submit" className="grid size-6 place-items-center rounded text-muted hover:text-danger" aria-label={`Delete "${s.title}"`}>
            <Trash2 className="size-4" aria-hidden />
          </button>
        </form>
      ) : null}
    </div>
  );
}

/** The one step to do first, above the board, with its button and the step after it. */
function DoNowStrip({ steps, today, ctx }: { steps: readonly PrepStepView[]; today: string; ctx: Ctx }) {
  const next = doNow(steps, today);
  if (!next) {
    return (
      <p className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold text-people">
        <CheckCircle2 className="size-4" aria-hidden />
        Every step for this round is done.
      </p>
    );
  }
  const { step, due, then } = next;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-surface-2 px-4 py-2.5 text-sm" aria-label={due ? "Do now" : "Next up"}>
      <span className={`text-[11px] font-bold tracking-wider uppercase ${step.overdue ? "text-product" : "text-accent-text"}`} title={`Due ${formatDate(step.dueDate, true)}`}>
        {step.overdue ? "Overdue" : due ? "Do now" : "Next up"}
      </span>
      <span className="font-bold text-ink">{step.title}</span>
      <KindPill s={step} />
      {then ? <span className="min-w-0 truncate text-xs text-muted">then: {then.title}</span> : null}
      <span className="ml-auto flex items-center gap-3 text-xs">
        <StepGo s={step} ctx={ctx} />
        {step.autoDone ? null : (
          <form action={togglePrepAction.bind(null, ctx.roleId, ctx.roundId, step.id, true)}>
            <button type="submit" className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-bold text-ink hover:bg-surface-2" title={`Mark "${step.title}" as done`}>
              <Check className="size-3.5" aria-hidden />
              Mark done
            </button>
          </form>
        )}
      </span>
    </div>
  );
}

const iconButton = "grid size-8 place-items-center rounded border border-line text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent";

/** One step in edit mode: its words, its day, its place, and a way to take it off. */
function EditRow({ s, ctx, first, last }: { s: PrepStepView; ctx: Ctx; first: boolean; last: boolean }) {
  const { roleId, roundId } = ctx;
  const formId = `prep-edit-${roundId}-${s.id.replace(/[^a-z0-9]+/gi, "-")}`;
  return (
    <li className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
      <form id={formId} action={editPrepStepAction.bind(null, roleId, roundId, s.id)} className="w-full">
        <input name="title" required maxLength={200} defaultValue={s.title} aria-label="Step" className={inputClass} />
      </form>
      <select form={formId} name="offsetDays" defaultValue={s.offsetDays} aria-label="Due" className={selectClass} title="When this step is due, counted from the interview">
        {offsetChoices(s.offsetDays).map((n) => (
          <option key={n} value={n}>
            {offsetLabel(n)}
          </option>
        ))}
      </select>
      <SourcePill source={s.source} />
      <div className="ml-auto flex items-center gap-1">
        <button form={formId} type="submit" className={iconButton} title={s.line !== null ? "Save the words and the day. New words also change this step in the round's structure" : "Save the words and the day for this round"} aria-label={`Save "${s.title}"`}>
          <Save className="size-4" aria-hidden />
        </button>
        <form action={movePrepStepAction.bind(null, roleId, roundId, s.id, "up")}>
          <button type="submit" disabled={first} className={iconButton} title="Move up among the steps due the same day" aria-label={`Move "${s.title}" up`}>
            <ArrowUp className="size-4" aria-hidden />
          </button>
        </form>
        <form action={movePrepStepAction.bind(null, roleId, roundId, s.id, "down")}>
          <button type="submit" disabled={last} className={iconButton} title="Move down among the steps due the same day" aria-label={`Move "${s.title}" down`}>
            <ArrowDown className="size-4" aria-hidden />
          </button>
        </form>
        {s.custom ? (
          <form action={deletePrepStepAction.bind(null, roleId, roundId, s.id)}>
            <input type="hidden" name="edit" value="1" />
            <button type="submit" className={`${iconButton} hover:text-danger`} title={`Delete the step "${s.title}"`} aria-label={`Delete "${s.title}"`}>
              <Trash2 className="size-4 text-danger" aria-hidden />
            </button>
          </form>
        ) : (
          <form action={hidePrepStepAction.bind(null, roleId, roundId, s.id, true)}>
            <button type="submit" className={iconButton} title="Take this step off this round. You can bring it back below" aria-label={`Take "${s.title}" off`}>
              <EyeOff className="size-4" aria-hidden />
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

function GroupHeading({ group, count }: { group: PrepGroup; count: number }) {
  return (
    <div className="flex items-center gap-2 bg-surface-2 px-4 py-1.5 text-[11px] font-bold tracking-wider text-muted uppercase">
      {PREP_GROUP_LABELS[group]}
      <span className="font-semibold normal-case tracking-normal">{count}</span>
    </div>
  );
}

const byGroup = (steps: readonly PrepStepView[]) => PREP_GROUPS.map((group) => ({ group, steps: steps.filter((s) => s.group === group) })).filter((g) => g.steps.length);

/**
 * The prep steps for one booked round, inside its panel under Prep by round:
 * a board with a column per day counting back from the interview, the step to
 * do first named above it, finished days folded to a strip and a filter for
 * each kind of step. Edit steps switches to a plain list, which
 * changes the words, the day, the order and what is on the list. Every step's
 * due date counts back from the interview.
 */
export function PrepChecklist({
  roleId,
  companyId,
  interviewId,
  plan,
  editing = false,
}: {
  roleId: string;
  companyId: string | null;
  interviewId: string;
  plan: RoundPrepPlan;
  editing?: boolean;
}) {
  const { steps, off, round } = plan;
  const ctx: Ctx = { roleId, companyId, roundId: interviewId, stepId: round?.stepId ?? null };
  const completed = steps.filter((s) => s.done);
  const columns: BoardColumnView[] = editing
    ? []
    : prepBoard(steps, plan.today, plan.roundDate).map((c) => {
        const Icon = COLUMN_ICON[c.key];
        const mixed = new Set(c.steps.map((s) => s.offsetDays)).size > 1;
        return {
          key: c.key,
          label: c.label,
          dateLabel: c.date ? `${formatDate(c.date)}${c.today && c.key !== "day" ? " · today" : ""}` : c.today ? "Today" : null,
          today: c.today,
          done: c.done,
          total: c.steps.length,
          complete: c.complete,
          icon: <Icon aria-hidden />,
          cards: c.steps.map((s) => ({ id: s.id, filter: boardFilterKey(s), node: <StepCard s={s} ctx={ctx} day={mixed} /> })),
        };
      });
  const pct = steps.length ? Math.round((completed.length / steps.length) * 100) : 0;
  const here = `/jobs/${roleId}?tab=prep&prep=${interviewId}`;
  const addForm = (
    <form action={addPrepStepAction.bind(null, roleId, interviewId)} className="mt-3 flex flex-wrap items-end gap-3">
      {editing ? <input type="hidden" name="edit" value="1" /> : null}
      <label className="w-full text-sm">
        <span className="font-bold text-ink">Step</span>
        <input name="title" required maxLength={200} className={`${inputClass} mt-1.5`} placeholder="Print the org chart" />
      </label>
      <label className="text-sm">
        <span className="font-bold text-ink">Due</span>
        <select name="offsetDays" defaultValue="2" className={`${selectClass} mt-1.5 block`}>
          {OFFSET_CHOICES.map((n) => (
            <option key={n} value={n}>
              {offsetLabel(n)}
            </option>
          ))}
        </select>
      </label>
      <SubmitButton title="Add this step to this round's prep" icon={<ListPlus />} variant="secondary" pending="Adding…">
        Add step
      </SubmitButton>
    </form>
  );
  return (
    <section id={`prep-${interviewId}`} aria-label="Prep steps" className="scroll-mt-32 overflow-hidden rounded-lg border border-line">
      <div className="sub-bar flex items-center gap-3 border-b border-line bg-surface-2 px-4 py-2">
        <ListChecks className="size-4 text-accent-text" aria-hidden />
        <span className="text-xs font-bold tracking-wider text-ink uppercase">Prep steps</span>
        <span className="text-xs text-muted">
          {completed.length} of {steps.length} done
        </span>
        <span className="ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-line-2" aria-hidden>
          <span className="block h-full rounded-full bg-people" style={{ width: `${pct}%` }} />
        </span>
        <Link
          href={editing ? `${here}#prep-${interviewId}` : `${here}&prepEdit=1#prep-${interviewId}`}
          className="inline-flex items-center gap-1 text-xs font-bold"
          title={editing ? "Leave edit mode" : "Reword steps, change their day or order, take steps off and add your own"}
        >
          {editing ? <X className="size-3.5" aria-hidden /> : <Pencil className="size-3.5" aria-hidden />}
          {editing ? "Done editing" : "Edit steps"}
        </Link>
      </div>
      {round ? (
        <p className="border-b border-line px-4 py-2 text-xs text-muted">
          Built for {round.kindName ? `a ${round.kindName} round` : "this round"}
          {round.adaptedAt ? " and what its documents ask for" : ""}
          {round.kindSaved ? ", starting from the steps you saved for this kind" : ""}. Days count back from the interview.
        </p>
      ) : null}
      {editing ? (
        <>
          {byGroup(steps).map(({ group, steps: list }) => (
            <div key={group} className="border-b border-line">
              <GroupHeading group={group} count={list.length} />
              <ol className="divide-y divide-line" aria-label={`${PREP_GROUP_LABELS[group]}: edit steps`}>
                {list.map((s, i) => {
                  const peer = (o: PrepStepView | undefined) => Boolean(o && o.offsetDays === s.offsetDays && o.done === s.done);
                  return <EditRow key={s.id} s={s} ctx={ctx} first={!peer(list[i - 1])} last={!peer(list[i + 1])} />;
                })}
              </ol>
            </div>
          ))}
          {off.length ? (
            <div className="border-b border-line">
              <div className="bg-surface-2 px-4 py-1.5 text-[11px] font-bold tracking-wider text-muted uppercase">Taken off this round</div>
              <ul className="divide-y divide-line">
                {off.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 px-4 py-2 text-sm text-muted">
                    <span className="min-w-0 flex-1 line-through decoration-1">{s.title}</span>
                    <SourcePill source={s.source} />
                    <form action={hidePrepStepAction.bind(null, roleId, interviewId, s.id, false)}>
                      <button type="submit" className="inline-flex items-center gap-1 text-xs font-bold text-accent-text" title={`Put "${s.title}" back on this round's list`}>
                        <Undo2 className="size-3.5" aria-hidden />
                        Bring back
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="border-b border-line px-4 py-3">
            <div className="flex items-center gap-1.5 text-sm font-bold text-ink">
              <ListPlus className="size-4" aria-hidden />
              Add your own step
            </div>
            {addForm}
          </div>
          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            {round && round.documents > 0 ? (
              <form action={adaptRoundAction.bind(null, roleId, round.stepId)}>
                <SubmitButton
                  title={`Has the AI read this round's ${round.documents === 1 ? "document" : `${round.documents} documents`} and suggest the steps they call for. You tick the ones to keep; they replace the kind's steps here`}
                  icon={<FileSearch />}
                  variant="secondary"
                  pending="Starting…"
                >
                  {round.adaptedAt ? "Read the documents again (AI)" : "Suggest steps from the documents (AI)"}
                </SubmitButton>
              </form>
            ) : null}
            <form action={resetPrepStepsAction.bind(null, roleId, interviewId)}>
              <SubmitButton title="Put the words, days, order and taken-off steps back to the typical ones for this kind of round. Your ticks and the steps you added stay" icon={<RotateCcw />} variant="secondary" pending="Resetting…">
                Reset to the typical steps
              </SubmitButton>
            </form>
            {round?.kindKey ? (
              <form action={savePrepStepsForKindAction.bind(null, roleId, interviewId)}>
                <SubmitButton
                  title={`Start every ${round.kindName} round, on every job, from these days, this order and the steps you added or took off. Rounds you already changed keep their own`}
                  icon={<Save />}
                  variant="secondary"
                  pending="Saving…"
                >
                  Use these for every {round.kindName} round
                </SubmitButton>
              </form>
            ) : null}
            {round && round.documents === 0 ? <span className="text-xs text-muted">Add a document to this round and the AI can suggest steps from it.</span> : null}
          </div>
        </>
      ) : (
        <>
          <DoNowStrip steps={steps} today={plan.today} ctx={ctx} />
          <PrepBoard columns={columns} filters={boardFilters(steps).map((f) => ({ ...f, tone: FILTER_TONE[f.key] }))} total={steps.length} />
          <details className="border-t border-line px-4 py-3">
            <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
              <ListPlus className="size-4" aria-hidden />
              Add your own step
            </summary>
            {addForm}
          </details>
        </>
      )}
    </section>
  );
}
