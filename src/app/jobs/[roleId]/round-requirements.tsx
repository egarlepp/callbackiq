import {
  ArrowRight,
  CheckCircle2,
  Circle,
  ClipboardList,
  FileText,
  GripVertical,
  HelpCircle,
  LayoutGrid,
  ListChecks,
  ListOrdered,
  MessageCircleQuestion,
  Mic,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Scale,
  Sparkles,
  Presentation,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  adaptRoundAction,
  drillRoundQuestionsAction,
  mockRoundAction,
  addRoundLineAction,
  applyRoundAdaptAction,
  bankRoundQuestionsAction,
  bringBackLineAction,
  discardRoundAdaptAction,
  editRoundLineAction,
  removeRoundLineAction,
  resetRoundOrderAction,
  resetRoundRequirementsAction,
  saveAgendaAction,
  setAgendaRankAction,
  saveRoundNotesAction,
  saveRoundPinsAction,
  saveRoundRequirementsAction,
  tickRoundLineAction,
} from "@/app/jobs/requirements-actions";
import { CopyButton } from "@/components/copy-button";
import { SideDrawer } from "@/components/side-drawer";
import { ShowMore } from "@/components/show-more";
import { SubmitButton } from "@/components/submit-button";
import { Field, inputClass, selectClass } from "@/components/ui";
import type { RoundAgendaPart } from "@/lib/db/schema";
import { roundFormatsLabel, type RoundKind } from "@/lib/jobs/round-catalog";
import {
  MAX_PLAYBOOK_HOW_CHARS,
  MAX_PLAYBOOK_LINE_CHARS,
  PLAYBOOK_LIST_LABELS,
  type PlaybookList,
  type RoundPlaybook,
} from "@/lib/jobs/round-playbooks";
import {
  MAX_ROUND_NOTES_CHARS,
  MAX_ROUND_PINS,
  ROUND_SECTIONS,
  ROUND_SECTION_LABELS,
  sectionSummaries,
  type EditList,
  type RequirementLine,
  type RoundDocument,
  type RoundSection,
  type RoundState,
} from "@/lib/services/round-requirements";
import {
  AgendaBar,
  AgendaIcon,
  RankSelect,
  DrawerSections,
  OpenSection,
  SectionCard,
  type DrawerSection,
} from "./round-live";
import { DragList } from "./drag-list";
import { StyleSelect } from "@/app/mock/style-select";

/*
 * What this round needs from you, under Prep by round: how the round works,
 * what they judge, what to bring and the prep for it. It starts from the
 * round's kind; the round can have its own version, written by hand or
 * adapted by the AI from the round's documents and notes.
 */

function Box({
  icon,
  title,
  aside,
  children,
}: {
  icon: ReactNode;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="overflow-hidden rounded-lg border border-line bg-surface"
    >
      <div className="sub-bar flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 [&_svg]:size-4">
        <span className="text-accent-text" aria-hidden>
          {icon}
        </span>
        <span className="text-xs font-bold tracking-wider text-ink uppercase">
          {title}
        </span>
        {aside ? (
          <span className="ml-auto text-xs text-muted">{aside}</span>
        ) : null}
      </div>
      <div className="px-4 py-3 text-sm">
        <ShowMore label={title.toLowerCase()}>{children}</ShowMore>
      </div>
    </section>
  );
}

const PILL =
  "rounded-full border px-1.5 py-px text-[10px] font-bold tracking-wide uppercase whitespace-nowrap";

function OriginPill({ line }: { line: RequirementLine }) {
  if (line.origin === "kind") return null;
  if (line.origin === "document") {
    return (
      <span
        className={`${PILL} border-accent text-accent-text`}
        title={`From ${line.from ?? "a document"}: the words it rests on are shown under the line`}
      >
        {line.from === "Your notes" ? "Your notes" : "Document"}
      </span>
    );
  }
  return (
    <span
      className={`${PILL} border-line-2 text-muted`}
      title="Only on this round: you added or changed it here"
    >
      This round
    </span>
  );
}

const area = `${inputClass} min-h-24 font-[inherit]`;

/** The six fields of a set of requirements, one line per row in each list. Shared with the kinds editor. */
export function PlaybookFields({
  playbook,
  withAsks,
}: {
  playbook: RoundPlaybook;
  withAsks: boolean;
}) {
  const list = (name: PlaybookList, hint: string) => (
    <Field label={PLAYBOOK_LIST_LABELS[name]} hint={hint}>
      <textarea
        name={name}
        defaultValue={playbook[name].join("\n")}
        rows={Math.max(3, playbook[name].length + 1)}
        className={area}
      />
    </Field>
  );
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field
        label="How this round works"
        hint="A few sentences: who is there, what happens, how long."
        className="md:col-span-2"
      >
        <textarea
          name="how"
          defaultValue={playbook.how}
          rows={3}
          maxLength={MAX_PLAYBOOK_HOW_CHARS}
          className={area}
        />
      </Field>
      {withAsks
        ? list(
            "asks",
            "One per line. What this round asks of you in particular: the task, the deliverable, the time limit.",
          )
        : null}
      {list("judged", "One per line.")}
      {list("bring", "One per line.")}
      {list("prep", "One per line. Each becomes a step you can tick.")}
      <Field
        label="How to rehearse"
        hint="One or two sentences."
        className={withAsks ? "" : "md:col-span-2"}
      >
        <textarea
          name="rehearse"
          defaultValue={playbook.rehearse}
          rows={3}
          maxLength={MAX_PLAYBOOK_HOW_CHARS}
          className={area}
        />
      </Field>
    </div>
  );
}

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "");
const drawerEvent = (stepId: string) => `round-drawer:${stepId}`;

const SECTION_ICONS: Record<RoundSection, ReactNode> = {
  how: <ListOrdered aria-hidden />,
  judged: <Scale aria-hidden />,
  bring: <Package aria-hidden />,
  prep: <ListChecks aria-hidden />,
  questions: <MessageCircleQuestion aria-hidden />,
  unclear: <HelpCircle aria-hidden />,
  documents: <FileText aria-hidden />,
};

/** Where a list of lines is drawn, and what can be done to it there. */
interface Ctx {
  roleId: string;
  stepId: string;
  agenda: readonly RoundAgendaPart[];
  /** Lines can be added, changed and removed (the drawer of a round still ahead). */
  edit: boolean;
  /** Ticks work (not on a finished round). */
  tick: boolean;
  /** On the round itself: a save returns to the round with the drawer closed. */
  onRound: boolean;
}

function Hidden({ ctx, list, sec }: { ctx: Ctx; list?: string; sec: string }) {
  return (
    <>
      {list ? <input type="hidden" name="list" value={list} /> : null}
      <input type="hidden" name="sec" value={sec} />
      {ctx.onRound ? <input type="hidden" name="from" value="round" /> : null}
    </>
  );
}

function PartSelect({
  agenda,
  part,
}: {
  agenda: readonly RoundAgendaPart[];
  part: number | null;
}) {
  if (!agenda.length) return null;
  return (
    <select
      name="part"
      aria-label="Agenda part"
      title="The part of the agenda this line belongs to"
      defaultValue={part === null ? "" : (agenda[part]?.name ?? "")}
      className={`${selectClass} max-w-44`}
    >
      <option value="">Whole round</option>
      {agenda.map((a) => (
        <option key={a.name} value={a.name}>
          {a.name}
        </option>
      ))}
    </select>
  );
}

function PartTag({
  agenda,
  part,
}: {
  agenda: readonly RoundAgendaPart[];
  part: number | null;
}) {
  const name = part === null ? null : agenda[part]?.name;
  return name ? (
    <span
      className={`${PILL} border-line-2 text-muted`}
      title={`Belongs to the agenda part ${name}`}
    >
      {name}
    </span>
  ) : null;
}

function Tick({
  ctx,
  list,
  sec,
  text,
  done,
}: {
  ctx: Ctx;
  list: "prep" | "bring";
  sec: string;
  text: string;
  done: boolean;
}) {
  const icon = done ? (
    <CheckCircle2 className="size-5" aria-hidden />
  ) : (
    <Circle className="size-5" aria-hidden />
  );
  if (!ctx.tick)
    return (
      <span
        className={`mt-0.5 shrink-0 ${done ? "text-people" : "text-muted"}`}
        title={done ? "Was ticked" : "Was not ticked"}
      >
        {icon}
      </span>
    );
  const say = `${done ? "Mark as not done" : list === "bring" ? "Mark as ready" : "Mark as done"}: ${text}`;
  return (
    <form
      action={tickRoundLineAction.bind(null, ctx.roleId, ctx.stepId)}
      className="shrink-0"
    >
      <Hidden ctx={ctx} list={list} sec={sec} />
      <input type="hidden" name="line" value={text} />
      <input type="hidden" name="done" value={done ? "0" : "1"} />
      <button
        type="submit"
        title={say}
        aria-label={say}
        className={`mt-0.5 ${done ? "text-people" : "text-muted hover:text-ink"}`}
      >
        {icon}
      </button>
    </form>
  );
}

/** The handle a line is dragged by. A span, not a button: Firefox does not start a drag from a button. */
function Grip({ text, what = "line" }: { text: string; what?: string }) {
  return (
    <span
      role="button"
      tabIndex={0}
      draggable
      data-grip
      aria-label={`Move this ${what}: ${text}`}
      title={`Drag to move this ${what}. With the keyboard: Space picks it up, the arrow keys move it, Enter drops it, Escape puts it back.`}
      className="mt-0.5 shrink-0 cursor-grab rounded text-muted hover:text-ink focus-visible:text-ink active:cursor-grabbing"
    >
      <GripVertical className="size-4" aria-hidden />
    </span>
  );
}

/** Shown once a list is in the user's own order: the way back to the suggested one. */
function OrderNote({
  ctx,
  list,
  sec,
  state,
}: {
  ctx: Ctx;
  list: EditList;
  sec: string;
  state: RoundState;
}) {
  if (!ctx.edit || !state.reordered.includes(list)) return null;
  return (
    <form
      action={resetRoundOrderAction.bind(null, ctx.roleId, ctx.stepId)}
      className="mt-1 flex items-center justify-end gap-1.5 text-xs text-muted"
    >
      <Hidden ctx={ctx} list={list} sec={sec} />
      <span>Order: yours.</span>
      <button
        type="submit"
        title="Put these lines back in the order they had before you moved them"
        className="inline-flex items-center gap-1 font-bold text-accent-text hover:underline"
      >
        <RotateCcw className="size-3" aria-hidden />
        Back to the suggested order
      </button>
    </form>
  );
}

/** A list of lines: draggable into another order where the round can be edited. */
function Lines({
  ctx,
  list,
  label,
  group,
  children,
}: {
  ctx: Ctx;
  list: EditList;
  label: string;
  group?: string;
  children: ReactNode;
}) {
  return ctx.edit ? (
    <DragList
      stepId={ctx.stepId}
      list={list}
      group={group}
      label={label}
      className="divide-y divide-line"
    >
      {children}
    </DragList>
  ) : (
    <ul className="divide-y divide-line">{children}</ul>
  );
}

/** One line of a section, with its source, its agenda part and (in the drawer) Edit and Remove. */
function LineRow({
  ctx,
  list,
  sec,
  text,
  part,
  line,
  tick,
  done = false,
  children,
}: {
  ctx: Ctx;
  list: EditList;
  sec: string;
  text: string;
  part: number | null;
  /** For a requirement: where it comes from. */
  line?: RequirementLine;
  tick?: "prep" | "bring";
  done?: boolean;
  /** Buttons that belong to the line, such as a mic. */
  children?: ReactNode;
}) {
  return (
    <li
      data-line={text}
      data-part={part ?? undefined}
      data-origin={line?.origin}
      className="flex flex-wrap items-start gap-x-2 gap-y-1 py-1.5"
    >
      {ctx.edit ? <Grip text={text} /> : null}
      {tick ? (
        <Tick ctx={ctx} list={tick} sec={sec} text={text} done={done} />
      ) : (
        <span
          className="mt-2 size-1.5 shrink-0 rounded-full bg-accent"
          aria-hidden
        />
      )}
      <span className="min-w-0 flex-1 basis-48">
        <span className={done ? "text-muted line-through" : "text-ink"}>
          {text}
        </span>{" "}
        {line ? <OriginPill line={line} /> : null}{" "}
        <PartTag agenda={ctx.agenda} part={part} />
        {line?.quote ? (
          <span className="mt-0.5 block border-l-2 border-line-2 pl-2 text-xs text-muted italic">
            “{line.quote}” <span className="not-italic">({line.from})</span>
          </span>
        ) : null}
      </span>
      {children}
      {ctx.edit ? (
        <details className="w-full [&:not([open])]:w-auto">
          <summary
            title="Change the words of this line, move it to another agenda part, or remove it from this round"
            className="inline-flex cursor-pointer list-none items-center gap-1 rounded px-1.5 py-0.5 text-xs font-bold text-accent-text hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
          >
            <Pencil className="size-3" aria-hidden />
            Edit
          </summary>
          <form
            action={editRoundLineAction.bind(null, ctx.roleId, ctx.stepId)}
            className="mt-1.5 flex flex-wrap items-center gap-2"
          >
            <Hidden ctx={ctx} list={list} sec={sec} />
            <input type="hidden" name="old" value={text} />
            <input
              name="text"
              defaultValue={text}
              required
              maxLength={MAX_PLAYBOOK_LINE_CHARS}
              aria-label="The line"
              className={`${inputClass} min-w-0 flex-1 basis-64`}
            />
            <PartSelect agenda={ctx.agenda} part={part} />
            <SubmitButton
              variant="secondary"
              icon={<Save />}
              pending="Saving…"
              title="Save this line for this round only"
            >
              Save
            </SubmitButton>
            <SubmitButton
              variant="danger"
              icon={<Trash2 />}
              pending="Removing…"
              formAction={removeRoundLineAction.bind(
                null,
                ctx.roleId,
                ctx.stepId,
              )}
              title="Remove this line from this round. Other rounds keep it."
            >
              Remove
            </SubmitButton>
          </form>
        </details>
      ) : null}
    </li>
  );
}

function AddLine({
  ctx,
  list,
  sec,
  placeholder,
}: {
  ctx: Ctx;
  list: EditList;
  sec: string;
  placeholder: string;
}) {
  if (!ctx.edit) return null;
  return (
    <form
      action={addRoundLineAction.bind(null, ctx.roleId, ctx.stepId)}
      className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2"
    >
      <Hidden ctx={ctx} list={list} sec={sec} />
      <input
        name="text"
        required
        maxLength={MAX_PLAYBOOK_LINE_CHARS}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${inputClass} min-w-0 flex-1 basis-64`}
      />
      <PartSelect agenda={ctx.agenda} part={null} />
      <SubmitButton
        variant="secondary"
        icon={<Plus />}
        pending="Adding…"
        title="Add this line to this round only"
      >
        Add
      </SubmitButton>
    </form>
  );
}

/** The typical lines a document took the place of, each with a way back. */
function Replaced({
  ctx,
  list,
  sec,
  state,
}: {
  ctx: Ctx;
  list: PlaybookList;
  sec: string;
  state: RoundState;
}) {
  const items = state.replaced.filter((x) => x.list === list);
  if (!items.length) return null;
  return (
    <ul className="mt-1 space-y-1 border-t border-dashed border-line pt-2">
      {items.map((x) => (
        <li
          key={x.text}
          data-origin="kind"
          className="flex flex-wrap items-center gap-2 text-xs text-muted"
        >
          <span className="min-w-0 flex-1 basis-48">
            <span className="line-through">{x.text}</span>
            <span className="block">Replaced by: {x.by}</span>
          </span>
          {ctx.tick ? (
            <form
              action={bringBackLineAction.bind(null, ctx.roleId, ctx.stepId)}
            >
              <Hidden ctx={ctx} list={list} sec={sec} />
              <input type="hidden" name="old" value={x.text} />
              <button
                type="submit"
                title={`Put the typical line back on this round: ${x.text}`}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold text-accent-text hover:bg-surface-2"
              >
                <Undo2 className="size-3" aria-hidden />
                Bring back
              </button>
            </form>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ReqList({
  ctx,
  list,
  sec,
  state,
  tick,
  empty,
  add,
}: {
  ctx: Ctx;
  list: PlaybookList;
  sec: string;
  state: RoundState;
  tick?: "prep" | "bring";
  empty: string;
  add: string;
}) {
  const lines = state.lines[list];
  return (
    <>
      {lines.length ? (
        <Lines
          ctx={ctx}
          list={list}
          label={PLAYBOOK_LIST_LABELS[list]}
          group="requirements"
        >
          {lines.map((l) => (
            <LineRow
              key={l.text}
              ctx={ctx}
              list={list}
              sec={sec}
              text={l.text}
              part={l.part}
              line={l}
              tick={tick}
              done={l.done}
            />
          ))}
        </Lines>
      ) : (
        <p className="text-muted">{empty}</p>
      )}
      <OrderNote ctx={ctx} list={list} sec={sec} state={state} />
      <Replaced ctx={ctx} list={list} sec={sec} state={state} />
      <AddLine ctx={ctx} list={list} sec={sec} placeholder={add} />
    </>
  );
}

function Questions({ ctx, state }: { ctx: Ctx; state: RoundState }) {
  const missing = state.questions.filter((q) => !q.bankId).length;
  return (
    <>
      {state.questions.length ? (
        <>
          <Lines ctx={ctx} list="questions" label="Questions to expect">
            {state.questions.map((q) => (
              <LineRow
                key={q.text}
                ctx={ctx}
                list="questions"
                sec="questions"
                text={q.text}
                part={q.part}
              >
                {ctx.tick ? (
                  <form
                    action={drillRoundQuestionsAction.bind(
                      null,
                      ctx.roleId,
                      ctx.stepId,
                    )}
                    className="shrink-0"
                  >
                    <Hidden ctx={ctx} sec="questions" />
                    <input type="hidden" name="only" value={q.text} />
                    <button
                      type="submit"
                      title={
                        q.bankId
                          ? `Answer this one out loud: ${q.text}`
                          : `Answer this one out loud. It is added to your question bank first, marked as expected: ${q.text}`
                      }
                      aria-label={`Answer out loud: ${q.text}`}
                      className="grid size-7 place-items-center rounded-full bg-process text-white hover:brightness-110 dark:text-navy"
                    >
                      <Mic className="size-3.5" aria-hidden />
                    </button>
                  </form>
                ) : null}
              </LineRow>
            ))}
          </Lines>
          <OrderNote ctx={ctx} list="questions" sec="questions" state={state} />
        </>
      ) : (
        <p className="text-muted">
          No questions listed for this round yet. The AI lists them when it
          reads the round&apos;s documents, or add your own.
        </p>
      )}
      {ctx.tick && !state.questions.length && state.agenda.length ? (
        <div className="mt-2">
          <MockRoundButton ctx={ctx} state={state} />
        </div>
      ) : null}
      {ctx.tick && state.questions.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <form
            action={drillRoundQuestionsAction.bind(
              null,
              ctx.roleId,
              ctx.stepId,
            )}
          >
            <Hidden ctx={ctx} sec="questions" />
            <SubmitButton
              icon={<Mic />}
              pending="Starting…"
              title={`Practice this round's ${state.questions.length} ${state.questions.length === 1 ? "question" : "questions"} out loud.${missing > 0 ? ` ${missing} not yet in your question bank ${missing === 1 ? "is" : "are"} added first, marked as expected.` : ""}`}
            >
              Start the drill
            </SubmitButton>
          </form>
          <MockRoundButton ctx={ctx} state={state} />
          {missing > 0 ? (
            <form
              action={bankRoundQuestionsAction.bind(
                null,
                ctx.roleId,
                ctx.stepId,
              )}
            >
              <Hidden ctx={ctx} sec="questions" />
              <SubmitButton
                variant="secondary"
                icon={<Plus />}
                pending="Adding…"
                title="Add these questions to your question bank, tagged with this job and marked as expected, not asked, without starting a drill"
              >
                {missing === state.questions.length
                  ? `Add all ${missing} to the question bank`
                  : `Add the other ${missing} to the question bank`}
              </SubmitButton>
            </form>
          ) : null}
        </div>
      ) : null}
      <AddLine
        ctx={ctx}
        list="questions"
        sec="questions"
        placeholder="A question you expect in this round"
      />
    </>
  );
}

/** A full mock of the round: its parts in order with a clock each, its questions with follow-ups, then your questions. */
function MockRoundButton({ ctx, state }: { ctx: Ctx; state: RoundState }) {
  const parts = state.agenda.length;
  const n = state.questions.length;
  const shape = [
    parts ? `its ${parts} ${parts === 1 ? "part" : "parts"} in order` : null,
    n
      ? `its ${n} ${n === 1 ? "question" : "questions"} to expect with follow-ups`
      : null,
    "then your questions for them",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <form action={mockRoundAction.bind(null, ctx.roleId, ctx.stepId)} className="flex flex-wrap items-center gap-2">
      <Hidden ctx={ctx} sec="questions" />
      <StyleSelect label="Interviewer for the mock" />
      <SubmitButton
        variant="secondary"
        icon={<Presentation />}
        pending="Setting up the round…"
        title={`Rehearse the whole round in one sitting, out loud: ${shape}. Scored and debriefed at the end on what this round judges.`}
      >
        Run a full mock of this round
      </SubmitButton>
    </form>
  );
}

function Unclear({
  ctx,
  state,
  name,
}: {
  ctx: Ctx;
  state: RoundState;
  name: string;
}) {
  const email = `Hi,\n\nBefore the ${name} round, could you help me with a few things the brief leaves open?\n\n${state.unclear.map((u) => `- ${u}`).join("\n")}\n\nThank you`;
  return (
    <>
      {state.unclear.length ? (
        <>
          <Lines ctx={ctx} list="unclear" label="Still unclear, ask them">
            {state.unclear.map((u) => (
              <LineRow
                key={u}
                ctx={ctx}
                list="unclear"
                sec="unclear"
                text={u}
                part={null}
              />
            ))}
          </Lines>
          <OrderNote ctx={ctx} list="unclear" sec="unclear" state={state} />
          <div className="mt-2">
            <CopyButton text={email} label="Copy as an email" />
          </div>
        </>
      ) : (
        <p className="text-muted">
          Nothing left open. The AI lists what a document does not say, or add
          what you want to ask them.
        </p>
      )}
      <AddLine
        ctx={ctx}
        list="unclear"
        sec="unclear"
        placeholder="Something to ask them before the round"
      />
    </>
  );
}

function AgendaList({
  ctx,
  agenda,
}: {
  ctx: Ctx;
  agenda: readonly RoundAgendaPart[];
}) {
  if (!agenda.length) return null;
  const box = "divide-y divide-line rounded-md border border-line";
  const wrap = (children: ReactNode) =>
    ctx.edit ? (
      <DragList
        stepId={ctx.stepId}
        list="agenda"
        label="Agenda"
        ordered
        className={box}
      >
        {children}
      </DragList>
    ) : (
      <ol className={box}>{children}</ol>
    );
  return (
    <div className="space-y-1">
      {wrap(
        agenda.map((a, i) => (
          <li
            key={a.name}
            data-line={a.name}
            className="flex items-baseline gap-2 px-3 py-1.5"
          >
            {ctx.edit ? (
              <span className="self-center">
                <Grip text={a.name} what="part" />
              </span>
            ) : null}
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-bg">
              {i + 1}
            </span>
            <AgendaIcon
              name={a.name}
              note={a.note}
              className="size-4 shrink-0 self-center text-accent-text"
            />
            <span className="min-w-0 flex-1">
              <span className="font-bold text-ink">{a.name}</span>
              {a.note ? <span className="text-muted">: {a.note}</span> : null}
            </span>
            <span className="shrink-0 text-xs text-muted">
              {a.minutes ? `${a.minutes} min` : ""}
            </span>
            {ctx.edit ? (
              <form
                action={setAgendaRankAction.bind(
                  null,
                  ctx.roleId,
                  ctx.stepId,
                  a.name,
                )}
                className="shrink-0 self-center"
              >
                <Hidden ctx={ctx} sec="how" />
                <RankSelect
                  key={a.rank ?? 0}
                  name={a.name}
                  rank={a.rank ?? null}
                  count={agenda.length}
                />
              </form>
            ) : a.rank ? (
              <span
                className={`${PILL} shrink-0 border-line-2 text-muted`}
                title={`Importance ${a.rank}${a.rank === 1 ? ": the main part of this round" : ""}`}
              >
                {a.rank === 1 ? "1 · main" : a.rank}
              </span>
            ) : null}
          </li>
        )),
      )}
      {ctx.edit ? (
        <p className="text-xs text-muted">
          Importance: 1 is the main part and gets the darkest color on the
          round&apos;s agenda. Parts left on &quot;By length&quot; are shaded by
          their minutes, lighter than the ones you numbered.
        </p>
      ) : null}
    </div>
  );
}

function HowItRuns({
  ctx,
  state,
  kind,
  documents,
}: {
  ctx: Ctx;
  state: RoundState;
  kind: RoundKind | null;
  /** How many documents with readable text the round has. */
  documents: number;
}) {
  const tests = state.tests ?? kind?.tests ?? null;
  return (
    <div className="space-y-3">
      {tests ? (
        <p>
          <span className="font-bold text-ink">
            {state.tests
              ? "What this round tests: "
              : "What it usually tests: "}
          </span>
          <span className="text-ink">{tests}</span>
        </p>
      ) : null}
      <p className="text-ink">
        {state.playbook.how}{" "}
        {state.howChanged ? (
          <span
            className={`${PILL} border-line-2 text-muted`}
            title="Written for this round, not the typical text for its kind"
          >
            This round
          </span>
        ) : null}
      </p>
      <AgendaList ctx={ctx} agenda={state.agenda} />
      {ctx.edit && !state.agenda.length && documents > 0 ? (
        <form
          action={adaptRoundAction.bind(null, ctx.roleId, ctx.stepId)}
          className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface-2 px-3 py-2"
        >
          <SubmitButton
            icon={<Sparkles />}
            pending="Starting…"
            title="Have the AI read this round's documents again. It suggests the agenda with minutes, what the round tests and which typical lines the documents replace. Nothing changes until you apply it."
          >
            Build the agenda from the documents
          </SubmitButton>
          <span className="text-sm text-muted">
            No agenda yet. A read of the documents suggests one for you to
            review.
          </span>
        </form>
      ) : null}
      {ctx.edit ? (
        <details className="rounded-md border border-line">
          <summary
            title="Change the parts of this round, their minutes, and what the round tests"
            className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-bold text-ink [&::-webkit-details-marker]:hidden [&_svg]:size-4"
          >
            <Pencil className="text-accent-text" aria-hidden />
            {state.agenda.length ? "Edit the agenda" : "Add an agenda"}
          </summary>
          <form
            action={saveAgendaAction.bind(null, ctx.roleId, ctx.stepId)}
            className="space-y-3 border-t border-line p-3"
          >
            <Hidden ctx={ctx} sec="how" />
            <Field
              label="Agenda"
              hint="One part per line, in order: the name, then its minutes, then a few words on what happens, then its importance if you want one (1 is the main part). Example: Presentation | 25 | you present, they listen | 1"
            >
              <textarea
                name="agenda"
                rows={Math.max(4, state.agenda.length + 1)}
                defaultValue={state.agenda
                  .map((a) =>
                    [a.name, a.minutes ?? "", a.note, a.rank ?? ""]
                      .join(" | ")
                      .replace(/( \| )+$/, ""),
                  )
                  .join("\n")}
                className={area}
              />
            </Field>
            <Field
              label="What this round tests"
              hint="One or two lines. Leave empty to show what its kind usually tests."
            >
              <textarea
                name="tests"
                rows={2}
                maxLength={400}
                defaultValue={state.tests ?? ""}
                className={area}
              />
            </Field>
            <SubmitButton
              variant="secondary"
              icon={<Save />}
              pending="Saving…"
              title="Save the agenda and what this round tests, for this round only"
            >
              Save the agenda
            </SubmitButton>
          </form>
        </details>
      ) : null}
      <div>
        <p className="text-xs font-bold tracking-wider text-muted uppercase">
          {PLAYBOOK_LIST_LABELS.asks}
        </p>
        <ReqList
          ctx={ctx}
          list="asks"
          sec="how"
          state={state}
          empty="Nothing particular to this round yet."
          add="Something this round asks of you: the task, the time limit"
        />
      </div>
    </div>
  );
}

function Documents({
  ctx,
  state,
  documents,
  adapt,
}: {
  ctx: Ctx;
  state: RoundState;
  documents: readonly RoundDocument[];
  adapt: { disabled: boolean; hint: string; lastRun?: string } | null;
}) {
  return (
    <div className="space-y-4">
      {documents.length ? (
        <ul className="space-y-1">
          {documents.map((d) => (
            <li key={d.id} className="flex items-center gap-2">
              <FileText className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 truncate text-ink">{d.title}</span>
              <span className="shrink-0 text-xs text-muted">
                {d.chars
                  ? `${d.chars.toLocaleString("en-US")} characters of text`
                  : "no text the app can read (a scan or an image)"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted">
          No documents on this round.
          {ctx.edit ? (
            <>
              {" "}
              Attach the brief, the invitation or the instructions to it under{" "}
              <Link
                href={`/jobs/${encodeURIComponent(ctx.roleId)}?tab=artifacts&attach=1#artifacts`}
                title="Open this job's documents to attach one to this round"
                className="font-bold text-accent-text hover:underline"
              >
                Artifacts
              </Link>
              .
            </>
          ) : null}
        </p>
      )}
      {ctx.edit ? (
        <form
          action={saveRoundNotesAction.bind(null, ctx.roleId, ctx.stepId)}
          className="space-y-2"
        >
          <Field
            label="What you were told about this round"
            hint="Paste the recruiter's email or write it in your own words: the task, the time you get, who is in the room."
          >
            <textarea
              name="notes"
              defaultValue={state.notes ?? ""}
              rows={3}
              maxLength={MAX_ROUND_NOTES_CHARS}
              className={area}
            />
          </Field>
          <SubmitButton
            variant="secondary"
            icon={<Save />}
            pending="Saving…"
            title="Save these notes on this round"
          >
            Save notes
          </SubmitButton>
        </form>
      ) : state.notes ? (
        <div>
          <p className="text-xs font-bold tracking-wider text-muted uppercase">
            What you were told
          </p>
          <p className="mt-1 whitespace-pre-wrap text-ink">{state.notes}</p>
        </div>
      ) : null}
      {adapt ? (
        <form
          action={adaptRoundAction.bind(null, ctx.roleId, ctx.stepId)}
          className="flex flex-wrap items-center gap-3 border-t border-line pt-3"
        >
          <SubmitButton
            icon={<Sparkles />}
            pending="Starting…"
            disabled={adapt.disabled}
            title={adapt.hint}
            lastRun={adapt.lastRun}
          >
            Adapt from documents
          </SubmitButton>
          <span className="min-w-0 flex-1 text-xs text-muted">
            {adapt.hint}
          </span>
        </form>
      ) : null}
    </div>
  );
}

const CHECK = "mt-1 size-4 shrink-0 accent-[var(--accent)]";

function Pick({
  name,
  value,
  checked,
  children,
}: {
  name: string;
  value?: number;
  checked: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer gap-2.5">
      <input
        type="checkbox"
        name={name}
        value={value}
        defaultChecked={checked}
        className={CHECK}
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-xs font-bold tracking-wider text-muted uppercase">
        {title}
      </p>
      <div className="mt-1.5 space-y-2">{children}</div>
    </div>
  );
}

/** The AI's read, waiting for an OK: what the document replaces, takes off, adds and leaves standing. */
function Proposal({
  roleId,
  stepId,
  state,
}: {
  roleId: string;
  stepId: string;
  state: RoundState;
}) {
  const p = state.proposal;
  if (!p) return null;
  const agenda = p.agenda ?? [];
  const keep = p.keep ?? [];
  const logistics = [
    p.minutes ? `${p.minutes} min` : null,
    roundFormatsLabel(p.formats ?? []),
  ].filter(Boolean);
  const indexed = p.add.map((a, i) => ({ a, i }));
  const replace = indexed.filter((x) => x.a.replaces);
  const add = indexed.filter((x) => !x.a.replaces);
  const nothing =
    !p.add.length &&
    !p.drop.length &&
    !p.how &&
    !p.rehearse &&
    !agenda.length &&
    !p.tests &&
    !logistics.length;
  const source = (a: (typeof p.add)[number]) =>
    a.found && a.quote ? (
      <span className="mt-0.5 block border-l-2 border-line-2 pl-2 text-xs text-muted italic">
        “{a.quote}” <span className="not-italic">({a.from})</span>
      </span>
    ) : (
      <span
        className={`${PILL} border-line-2 text-muted`}
        title="The AI gave no words from your documents or notes for this line, or they could not be found there"
      >
        Suggestion
      </span>
    );
  const listName = (l: PlaybookList) => (
    <span className="text-xs font-bold text-muted">
      {l === "bring" ? "Deliverables" : PLAYBOOK_LIST_LABELS[l]}:{" "}
    </span>
  );
  return (
    <div className="rounded-lg border border-accent bg-surface-2 p-4 text-sm">
      <p className="flex items-center gap-2 font-bold text-ink">
        <Sparkles className="size-4 text-accent-text" aria-hidden />
        What the documents change on this round
      </p>
      <p className="mt-1 text-xs text-muted">
        Read: {p.read.join(", ") || "nothing"}. Where a document asks for
        something else than the typical line, it takes that line&apos;s place.
        Lines with words found in what was read are ticked; a line marked
        Suggestion has no source, so it starts unticked. Nothing changes until
        you apply it.
      </p>
      <form
        action={applyRoundAdaptAction.bind(null, roleId, stepId)}
        className="mt-3 space-y-4"
      >
        {agenda.length || p.tests || logistics.length ? (
          <Group title="The round itself">
            {p.tests ? (
              <Pick name="tests" checked>
                <span className="text-xs font-bold text-muted">
                  What this round tests:{" "}
                </span>
                <span className="text-ink">{p.tests}</span>
              </Pick>
            ) : null}
            {logistics.length ? (
              <Pick name="logistics" checked>
                <span className="text-xs font-bold text-muted">
                  Length and format:{" "}
                </span>
                <span className="text-ink">{logistics.join(" · ")}</span>
                <span className="block text-xs text-muted">
                  Written to the round&apos;s Format and Minutes.
                </span>
              </Pick>
            ) : null}
            {agenda.length ? (
              <Pick name="agenda" checked>
                <span className="text-xs font-bold text-muted">Agenda: </span>
                <span className="text-ink">
                  {agenda
                    .map((a) =>
                      a.minutes ? `${a.name} (${a.minutes} min)` : a.name,
                    )
                    .join(", ")}
                </span>
              </Pick>
            ) : null}
          </Group>
        ) : null}
        {replace.length ? (
          <Group title="Replace: the document asks for something else">
            {replace.map(({ a, i }) => (
              <Pick
                key={`${a.list}-${a.text}`}
                name="add"
                value={i}
                checked={a.found}
              >
                {listName(a.list)}
                <span className="text-muted line-through">{a.replaces}</span>
                <span className="flex items-start gap-1.5 text-ink">
                  <ArrowRight
                    className="mt-1 size-3.5 shrink-0 text-accent-text"
                    aria-hidden
                  />
                  <span>{a.text}</span>
                </span>
                {source(a)}
              </Pick>
            ))}
          </Group>
        ) : null}
        {p.drop.length ? (
          <Group title="Take off: does not fit this round">
            {p.drop.map((d, i) => (
              <Pick key={`${d.list}-${d.text}`} name="drop" value={i} checked>
                {listName(d.list)}
                <span className="text-ink line-through decoration-muted">
                  {d.text}
                </span>
                <span className="block text-xs text-muted">{d.reason}</span>
              </Pick>
            ))}
          </Group>
        ) : null}
        {add.length ? (
          <Group title="Add: new for this round">
            {add.map(({ a, i }) => (
              <Pick
                key={`${a.list}-${a.text}`}
                name="add"
                value={i}
                checked={a.found}
              >
                {listName(a.list)}
                <span className="text-ink">{a.text}</span> {source(a)}
              </Pick>
            ))}
          </Group>
        ) : null}
        {p.how ? (
          <Pick name="how" checked>
            <span className="text-xs font-bold text-muted">
              How this round works:{" "}
            </span>
            <span className="text-ink">{p.how}</span>
          </Pick>
        ) : null}
        {p.rehearse ? (
          <Pick name="rehearse" checked>
            <span className="text-xs font-bold text-muted">
              How to rehearse:{" "}
            </span>
            <span className="text-ink">{p.rehearse}</span>
          </Pick>
        ) : null}
        {keep.length ? (
          <details>
            <summary
              title="The typical lines the documents leave standing, with why"
              className="cursor-pointer text-xs font-bold text-accent-text"
            >
              Kept as is: {keep.length} typical{" "}
              {keep.length === 1 ? "line" : "lines"} still fit
            </summary>
            <ul className="mt-1.5 space-y-1.5">
              {keep.map((k) => (
                <li key={`${k.list}-${k.text}`} className="text-ink">
                  {listName(k.list)}
                  {k.text}
                  <span className="block text-xs text-muted">{k.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {nothing ? (
          <p className="text-muted">
            Nothing to change: what the round shows already fits what was read.
          </p>
        ) : null}
        {p.unclear.length || p.questions.length ? (
          <p className="text-xs text-muted">
            Applying also keeps{" "}
            {[
              p.questions.length
                ? `${p.questions.length} ${p.questions.length === 1 ? "question" : "questions"} to expect`
                : null,
              p.unclear.length
                ? `${p.unclear.length} ${p.unclear.length === 1 ? "thing" : "things"} to ask them first`
                : null,
            ]
              .filter(Boolean)
              .join(" and ")}
            .
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <SubmitButton
            icon={<CheckCircle2 />}
            pending="Applying…"
            title="Apply the ticked changes to this round only. Other rounds and the kind itself stay as they are."
          >
            Apply ticked to this round
          </SubmitButton>
          <SubmitButton
            variant="ghost"
            icon={<X />}
            pending="Discarding…"
            formAction={discardRoundAdaptAction.bind(null, roleId, stepId)}
            title="Throw these suggestions away. The round stays as it is."
          >
            Discard
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}

function sourceLabel(state: RoundState, kind: RoundKind | null): string {
  const kindName = kind?.label ?? "Interview";
  return state.own || state.adaptedAt
    ? `adapted for this round${state.adaptedFrom.length ? ` from ${state.adaptedFrom.join(", ")}` : ""}`
    : kind
      ? `typical ${kindName} round${state.kindEdited ? " (your version)" : ""}`
      : "typical interview";
}

function adaptHint(
  hasKey: boolean,
  canRead: boolean,
  readable: number,
): string {
  return !hasKey
    ? "Adapt from documents needs an AI service: connect one in Settings. You can still edit the round by hand."
    : !canRead
      ? "Adapt from documents: nothing to read yet. Attach the brief or the invitation to this round under Artifacts, or write what you were told in the round's structure."
      : `Adapt from documents: sends this round's ${readable ? `${readable === 1 ? "document" : `${readable} documents`} and ` : ""}notes to the AI. It suggests changes; you choose which to keep.`;
}

export interface RoundProps {
  roleId: string;
  stepId: string;
  kind: RoundKind | null;
  state: RoundState;
  documents: readonly RoundDocument[];
  hasKey: boolean;
  /** The round's own details have notes; the AI reads those too. */
  hasRoundNotes: boolean;
  lastRun?: string;
  /** The round is done or its date has passed: its structure can be read, not changed. */
  past: boolean;
  number: number;
  name: string;
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * The two icons at the top right of a round: its structure, in a drawer, and
 * the AI's read of its documents. A finished round keeps the first, to look at.
 */
export function RoundTools({
  open,
  section,
  ...r
}: RoundProps & {
  /** Show the drawer on load: after a save made in it, or when the AI's suggestions are ready. */
  open: boolean;
  /** The section to unfold on load. */
  section?: string;
}) {
  const { state, kind, documents, stepId, roleId } = r;
  const kindName = kind?.label ?? "Interview";
  const readable = documents.filter((d) => d.chars > 0).length;
  const canRead = readable > 0 || Boolean(state.notes) || r.hasRoundNotes;
  const hint = adaptHint(r.hasKey, canRead, readable);
  const disabled = !r.hasKey || !canRead;
  const ctx: Ctx = {
    roleId,
    stepId,
    agenda: state.agenda,
    edit: !r.past,
    tick: !r.past,
    onRound: false,
  };
  const fromDoc = (list: PlaybookList) =>
    state.lines[list].some((l) => l.origin === "document");
  const done = state.prep.filter((p) => p.done).length;
  const ready = state.lines.bring.filter((l) => l.done).length;
  const body: Record<
    RoundSection,
    Omit<DrawerSection, "key" | "label" | "icon">
  > = {
    how: {
      status: state.agenda.length
        ? `${state.agendaMinutes ? `${state.agendaMinutes} min, ` : ""}${count(state.agenda.length, "part")}`
        : "no agenda",
      fromDocument: fromDoc("asks") || Boolean(state.tests),
      body: (
        <HowItRuns ctx={ctx} state={state} kind={kind} documents={readable} />
      ),
    },
    judged: {
      status: count(state.lines.judged.length, "line"),
      fromDocument: fromDoc("judged"),
      body: (
        <ReqList
          ctx={ctx}
          list="judged"
          sec="judged"
          state={state}
          empty="Nothing listed."
          add="Something they judge in this round"
        />
      ),
    },
    bring: {
      status: `${ready} of ${state.lines.bring.length} ready`,
      fromDocument: fromDoc("bring"),
      body: (
        <ReqList
          ctx={ctx}
          list="bring"
          sec="bring"
          state={state}
          tick="bring"
          empty="Nothing to bring or hand in."
          add="Something to bring or hand in"
        />
      ),
    },
    prep: {
      status: `${done} of ${state.prep.length} done`,
      fromDocument: fromDoc("prep"),
      body: (
        <div className="space-y-3">
          <div>
            <ReqList
              ctx={ctx}
              list="prep"
              sec="prep"
              state={state}
              tick="prep"
              empty="No prep listed for this round."
              add="A prep step for this round"
            />
          </div>
          {state.playbook.rehearse ? (
            <p>
              <span className="font-bold text-ink">How to rehearse: </span>
              <span className="text-ink">{state.playbook.rehearse}</span>{" "}
              {state.rehearseChanged ? (
                <span
                  className={`${PILL} border-line-2 text-muted`}
                  title="Written for this round, not the typical text for its kind"
                >
                  This round
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      ),
    },
    questions: {
      status: count(state.questions.length, "question"),
      fromDocument: false,
      body: <Questions ctx={ctx} state={state} />,
    },
    unclear: {
      status: `${state.unclear.length} open`,
      fromDocument: false,
      body: <Unclear ctx={ctx} state={state} name={r.name} />,
    },
    documents: {
      status: documents.length ? count(documents.length, "file") : "no files",
      fromDocument: false,
      body: (
        <Documents
          ctx={ctx}
          state={state}
          documents={documents}
          adapt={r.past ? null : { disabled, hint, lastRun: r.lastRun }}
        />
      ),
    },
  };
  const sections: DrawerSection[] = ROUND_SECTIONS.map((key) => ({
    key,
    label: ROUND_SECTION_LABELS[key],
    icon: SECTION_ICONS[key],
    ...body[key],
  }));
  const source = sourceLabel(state, kind);
  const badge = r.past
    ? undefined
    : state.proposal
      ? "!"
      : state.prep.length
        ? `${done}/${state.prep.length}`
        : undefined;
  return (
    <div className="flex items-center gap-1.5">
      <SideDrawer
        label="Round structure"
        iconOnly
        badge={badge}
        icon={<ClipboardList aria-hidden />}
        title={
          r.past
            ? `Round structure, to look at: built from ${source}. This round is done, so nothing here changes.`
            : state.proposal
              ? `Round structure: the AI's suggestions are waiting for your OK. Built from ${source}.`
              : `Round structure: built from ${source}.${state.prep.length ? ` Prep ${done} of ${state.prep.length} done.` : ""} Open it to see and change how it runs, what they judge, the deliverables, the prep, the questions to expect and its documents.`
        }
        heading={`Round ${r.number}: ${r.name}`}
        sub={
          r.past
            ? `View only: this round is done. Built from: ${source}`
            : `Built from: ${source}`
        }
        defaultOpen={open}
        openOn={drawerEvent(stepId)}
      >
        <div data-round={safeId(stepId)} className="space-y-3">
          {r.past ? null : (
            <Proposal roleId={roleId} stepId={stepId} state={state} />
          )}
          <DrawerSections
            stepId={stepId}
            initial={section}
            sections={sections}
          />
          {r.past ? null : (
            <div className="space-y-2 border-t border-line pt-3">
              <details className="rounded-lg border border-line">
                <summary
                  title="Choose which sections show as boxes on the round itself"
                  className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-bold text-ink [&::-webkit-details-marker]:hidden [&_svg]:size-4"
                >
                  <LayoutGrid className="text-accent-text" aria-hidden />
                  Boxes shown on the round
                  <span className="ml-auto text-xs font-normal text-muted">
                    {state.pins
                      .map((s) => ROUND_SECTION_LABELS[s])
                      .join(", ") || "none"}{" "}
                    (
                    {state.pinsFrom === "round"
                      ? "this round's choice"
                      : state.pinsFrom === "kind"
                        ? `every ${kindName} round`
                        : "the default, set under Roles, Rounds"}
                    )
                  </span>
                </summary>
                <form
                  action={saveRoundPinsAction.bind(
                    null,
                    roleId,
                    stepId,
                    kind?.key ?? null,
                  )}
                  className="space-y-3 border-t border-line p-3 text-sm"
                >
                  <p className="text-xs text-muted">
                    Tick up to {MAX_ROUND_PINS}. The other sections show as
                    small cards under them.
                  </p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {ROUND_SECTIONS.map((s) => (
                      <label key={s} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          name="pin"
                          value={s}
                          defaultChecked={state.pins.includes(s)}
                          className="size-4 accent-[var(--accent)]"
                        />
                        {ROUND_SECTION_LABELS[s]}
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <SubmitButton
                      variant="secondary"
                      icon={<Save />}
                      pending="Saving…"
                      name="scope"
                      value="round"
                      title="Show the ticked sections as boxes on this round only"
                    >
                      Save for this round
                    </SubmitButton>
                    {kind ? (
                      <SubmitButton
                        variant="secondary"
                        icon={<Save />}
                        pending="Saving…"
                        name="scope"
                        value="kind"
                        title={`Show the ticked sections as boxes on every ${kindName} round, on all jobs, unless a round has its own choice`}
                      >
                        Save for every {kindName} round
                      </SubmitButton>
                    ) : null}
                    {state.pinsFrom === "round" ? (
                      <SubmitButton
                        variant="ghost"
                        icon={<RotateCcw />}
                        pending="Saving…"
                        name="scope"
                        value="follow"
                        title="Drop this round's own choice and show what its kind shows"
                      >
                        Follow the kind again
                      </SubmitButton>
                    ) : null}
                  </div>
                </form>
              </details>
              <details className="rounded-lg border border-line">
                <summary
                  className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-bold text-ink [&::-webkit-details-marker]:hidden [&_svg]:size-4"
                  title="Change every list of this round as plain text, one line per row. Only this round changes."
                >
                  <Pencil className="text-accent-text" aria-hidden />
                  Edit everything as text
                </summary>
                <form
                  action={saveRoundRequirementsAction.bind(
                    null,
                    roleId,
                    stepId,
                  )}
                  className="space-y-4 border-t border-line p-3"
                >
                  <PlaybookFields playbook={state.playbook} withAsks />
                  <div className="flex flex-wrap items-center gap-2">
                    <SubmitButton
                      icon={<Save />}
                      pending="Saving…"
                      title="Save these requirements for this round only"
                    >
                      Save for this round
                    </SubmitButton>
                    {state.own || state.adapted ? (
                      <SubmitButton
                        variant="ghost"
                        icon={<RotateCcw />}
                        pending="Resetting…"
                        formAction={resetRoundRequirementsAction.bind(
                          null,
                          roleId,
                          stepId,
                        )}
                        title={`Drop this round's own version, its agenda and its questions, and follow the ${kindName} kind again. Your notes and documents are kept.`}
                      >
                        Back to the typical {kindName} round
                      </SubmitButton>
                    ) : null}
                    {kind ? (
                      <Link
                        href={`/roles/rounds?open=${encodeURIComponent(kind.key)}#kind-${kind.key}`}
                        title={`Change what every ${kindName} round needs, on all jobs`}
                        className="ml-auto text-sm font-bold text-accent-text hover:underline"
                      >
                        Edit every {kindName} round
                      </Link>
                    ) : null}
                  </div>
                </form>
              </details>
            </div>
          )}
        </div>
      </SideDrawer>
      {r.past ? null : (
        <form action={adaptRoundAction.bind(null, roleId, stepId)}>
          <SubmitButton
            iconOnly
            icon={<Sparkles />}
            disabled={disabled}
            title={hint}
            lastRun={r.lastRun}
          >
            Adapt from documents
          </SubmitButton>
        </form>
      )}
    </div>
  );
}

/**
 * Under a round's details, for a round still ahead: its agenda as a bar that
 * filters by part, up to three sections as boxes, and the rest as small cards
 * that open the drawer at their section. A round that only follows its kind
 * shows the cards alone.
 */
export function RoundBody(r: RoundProps) {
  const { state, kind, documents, stepId, roleId } = r;
  if (r.past) return null;
  const ctx: Ctx = {
    roleId,
    stepId,
    agenda: state.agenda,
    edit: false,
    tick: true,
    onRound: true,
  };
  const summaries = sectionSummaries(state, documents);
  const byKey = new Map(summaries.map((s) => [s.section, s] as const));
  const withBoxes = state.showBoxes;
  const boxes = withBoxes ? state.pins.filter((s) => !byKey.get(s)?.empty) : [];
  const cards = summaries.filter((s) => !s.empty && !boxes.includes(s.section));
  const tagged = (i: number) =>
    [...Object.values(state.lines).flat(), ...state.questions].filter(
      (l) => l.part === i,
    ).length;
  const readable = documents.filter((d) => d.chars > 0).length;
  const box: Record<RoundSection, () => ReactNode> = {
    how: () => (
      <HowItRuns ctx={ctx} state={state} kind={kind} documents={readable} />
    ),
    judged: () => (
      <ReqList
        ctx={ctx}
        list="judged"
        sec="judged"
        state={state}
        empty=""
        add=""
      />
    ),
    bring: () => (
      <ReqList
        ctx={ctx}
        list="bring"
        sec="bring"
        state={state}
        tick="bring"
        empty=""
        add=""
      />
    ),
    prep: () => (
      <ReqList
        ctx={ctx}
        list="prep"
        sec="prep"
        state={state}
        tick="prep"
        empty=""
        add=""
      />
    ),
    questions: () => <Questions ctx={ctx} state={state} />,
    unclear: () => <Unclear ctx={ctx} state={state} name={r.name} />,
    documents: () => (
      <Documents
        ctx={ctx}
        state={state}
        documents={documents}
        adapt={{
          disabled:
            !r.hasKey ||
            !(readable > 0 || Boolean(state.notes) || r.hasRoundNotes),
          hint: adaptHint(
            r.hasKey,
            readable > 0 || Boolean(state.notes) || r.hasRoundNotes,
            readable,
          ),
          lastRun: r.lastRun,
        }}
      />
    ),
  };
  return (
    <div data-round={safeId(stepId)} className="space-y-3">
      {state.proposal ? (
        <OpenSection
          stepId={stepId}
          section="how"
          title="Open the round's structure to review what the AI found in the documents"
          className="flex w-full items-center gap-2 rounded-lg border border-accent bg-surface-2 px-4 py-2 text-left text-sm font-bold text-ink hover:brightness-105"
        >
          <Sparkles className="size-4 text-accent-text" aria-hidden />
          The AI read this round&apos;s documents. Review what they change.
        </OpenSection>
      ) : null}
      {state.agenda.length ? (
        <AgendaBar
          stepId={stepId}
          total={state.agendaMinutes}
          parts={state.agenda.map((a, i) => ({ ...a, count: tagged(i) }))}
        />
      ) : null}
      {boxes.length ? (
        <div
          className={`grid gap-3 ${boxes.length === 1 ? "" : boxes.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}
        >
          {boxes.map((s) => (
            <Box
              key={s}
              icon={SECTION_ICONS[s]}
              title={ROUND_SECTION_LABELS[s]}
              aside={
                <span className="flex items-center gap-2">
                  {byKey.get(s)?.status}
                  <OpenSection
                    stepId={stepId}
                    section={s}
                    title={`Open ${ROUND_SECTION_LABELS[s]} in the round's structure to add, change or remove lines`}
                  >
                    Edit
                  </OpenSection>
                </span>
              }
            >
              {box[s]()}
            </Box>
          ))}
        </div>
      ) : null}
      {cards.length ? (
        <div>
          <p className="mb-1.5 text-xs font-bold tracking-wider text-muted uppercase">
            {boxes.length ? "More on this round" : "This round's structure"}
          </p>
          <div className="flex flex-wrap gap-2">
            {cards.map((c) => (
              <SectionCard
                key={c.section}
                stepId={stepId}
                section={c.section}
                icon={SECTION_ICONS[c.section]}
                label={ROUND_SECTION_LABELS[c.section]}
                status={c.status}
                facts={c.facts}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
