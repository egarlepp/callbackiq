import {
  CheckCircle2,
  Circle,
  ClipboardList,
  FileText,
  HelpCircle,
  ListChecks,
  MessageCircleQuestion,
  Pencil,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  adaptRoundAction,
  applyRoundAdaptAction,
  discardRoundAdaptAction,
  resetRoundRequirementsAction,
  saveRoundNotesAction,
  saveRoundRequirementsAction,
  tickRoundPrepAction,
} from "@/app/jobs/requirements-actions";
import { SideDrawer } from "@/components/side-drawer";
import { SubmitButton } from "@/components/submit-button";
import { Field, inputClass } from "@/components/ui";
import type { RoundKind } from "@/lib/jobs/round-catalog";
import {
  MAX_PLAYBOOK_HOW_CHARS,
  PLAYBOOK_LIST_LABELS,
  type PlaybookList,
  type RoundPlaybook,
} from "@/lib/jobs/round-playbooks";
import {
  MAX_ROUND_NOTES_CHARS,
  type RequirementLine,
  type RoundDocument,
  type RoundState,
} from "@/lib/services/round-requirements";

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
      className="overflow-hidden rounded-lg border border-line"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 [&_svg]:size-4">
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
      <div className="px-4 py-3 text-sm">{children}</div>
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

function Lines({
  title,
  lines,
  empty,
}: {
  title: string;
  lines: readonly RequirementLine[];
  empty?: string;
}) {
  if (!lines.length && !empty) return null;
  return (
    <div>
      <p className="text-xs font-bold tracking-wider text-muted uppercase">
        {title}
      </p>
      {lines.length ? (
        <ul className="mt-1.5 space-y-1.5">
          {lines.map((l) => (
            <li key={l.text} className="flex gap-2">
              <span
                className="mt-2 size-1.5 shrink-0 rounded-full bg-accent"
                aria-hidden
              />
              <span className="min-w-0">
                <span className="text-ink">{l.text}</span>{" "}
                <OriginPill line={l} />
                {l.quote ? (
                  <span className="mt-0.5 block border-l-2 border-line-2 pl-2 text-xs text-muted italic">
                    “{l.quote}” <span className="not-italic">({l.from})</span>
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-muted">{empty}</p>
      )}
    </div>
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
  const nothing = !p.add.length && !p.drop.length && !p.how && !p.rehearse;
  const check = "mt-1 size-4 shrink-0 accent-[var(--accent)]";
  return (
    <div className="rounded-lg border border-accent bg-surface-2 p-4">
      <p className="flex items-center gap-2 font-bold text-ink">
        <Sparkles className="size-4 text-accent-text" aria-hidden />
        Suggested for this round
      </p>
      <p className="mt-1 text-xs text-muted">
        Read: {p.read.join(", ") || "nothing"}. Lines with words found in what
        was read are ticked. A line marked Suggestion has no source, so it
        starts unticked. Nothing changes until you add it.
      </p>
      <form
        action={applyRoundAdaptAction.bind(null, roleId, stepId)}
        className="mt-3 space-y-3"
      >
        {p.add.length ? (
          <ul className="space-y-2">
            {p.add.map((a, i) => (
              <li key={`${a.list}-${a.text}`}>
                <label className="flex cursor-pointer gap-2.5">
                  <input
                    type="checkbox"
                    name="add"
                    value={i}
                    defaultChecked={a.found}
                    className={check}
                  />
                  <span className="min-w-0">
                    <span className="text-xs font-bold text-muted">
                      {PLAYBOOK_LIST_LABELS[a.list]}:{" "}
                    </span>
                    <span className="text-ink">{a.text}</span>{" "}
                    {a.found ? null : (
                      <span
                        className={`${PILL} border-line-2 text-muted`}
                        title="The AI gave no words from your documents or notes for this line, or they could not be found there"
                      >
                        Suggestion
                      </span>
                    )}
                    {a.found && a.quote ? (
                      <span className="mt-0.5 block border-l-2 border-line-2 pl-2 text-xs text-muted italic">
                        “{a.quote}”{" "}
                        <span className="not-italic">({a.from})</span>
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        {p.drop.length ? (
          <div>
            <p className="text-xs font-bold tracking-wider text-muted uppercase">
              Take off this round
            </p>
            <ul className="mt-1.5 space-y-2">
              {p.drop.map((d, i) => (
                <li key={`${d.list}-${d.text}`}>
                  <label className="flex cursor-pointer gap-2.5">
                    <input
                      type="checkbox"
                      name="drop"
                      value={i}
                      className={check}
                    />
                    <span className="min-w-0">
                      <span className="text-ink line-through decoration-muted">
                        {d.text}
                      </span>
                      <span className="block text-xs text-muted">
                        {d.reason}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {p.how ? (
          <label className="flex cursor-pointer gap-2.5">
            <input
              type="checkbox"
              name="how"
              defaultChecked
              className={check}
            />
            <span className="min-w-0">
              <span className="text-xs font-bold text-muted">
                How this round works:{" "}
              </span>
              <span className="text-ink">{p.how}</span>
            </span>
          </label>
        ) : null}
        {p.rehearse ? (
          <label className="flex cursor-pointer gap-2.5">
            <input
              type="checkbox"
              name="rehearse"
              defaultChecked
              className={check}
            />
            <span className="min-w-0">
              <span className="text-xs font-bold text-muted">
                How to rehearse:{" "}
              </span>
              <span className="text-ink">{p.rehearse}</span>
            </span>
          </label>
        ) : null}
        {nothing ? (
          <p className="text-muted">
            Nothing to add or take off: what the round shows already fits what
            was read.
          </p>
        ) : null}
        {p.unclear.length || p.questions.length ? (
          <p className="text-xs text-muted">
            Adding also keeps what the documents leave open and the questions to
            expect, shown under this box.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <SubmitButton
            icon={<CheckCircle2 />}
            pending="Adding…"
            title="Add the ticked lines to this round only. Other rounds and the kind itself stay as they are."
          >
            Add ticked to this round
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

export function RoundRequirements({
  roleId,
  stepId,
  kind,
  state,
  documents,
  hasKey,
  hasRoundNotes,
  lastRun,
  open,
  number,
  name,
}: {
  roleId: string;
  stepId: string;
  kind: RoundKind | null;
  state: RoundState;
  documents: readonly RoundDocument[];
  hasKey: boolean;
  /** The round's own details have notes; the AI reads those too. */
  hasRoundNotes: boolean;
  lastRun?: string;
  /** Show the drawer on load: after a save made in it, or when the AI's suggestions are ready. */
  open: boolean;
  number: number;
  name: string;
}) {
  const kindName = kind?.label ?? "Interview";
  const readable = documents.filter((d) => d.chars > 0);
  const canRead = readable.length > 0 || Boolean(state.notes) || hasRoundNotes;
  const done = state.prep.filter((p) => p.done).length;
  const hint = !hasKey
    ? "Needs an AI connection: add your Claude API key or another AI service in Settings. You can still edit the round by hand below."
    : !canRead
      ? "Nothing to read yet: attach the brief or the invitation to this round under Artifacts, or write what you were told below."
      : `Sends this round's ${readable.length ? `${readable.length === 1 ? "document" : `${readable.length} documents`} and ` : ""}notes to the AI. It suggests changes; you choose which to keep.`;
  const body = (
    <div className="space-y-3">
      <Proposal roleId={roleId} stepId={stepId} state={state} />
      <Box
        icon={<ClipboardList />}
        title="What this round needs"
        aside={
          state.own
            ? `Adapted for this round${state.adaptedFrom.length ? ` from ${state.adaptedFrom.join(", ")}` : ""}`
            : kind
              ? `Typical for a ${kindName} round${state.kindEdited ? " (your version)" : ""}`
              : "Typical interview: pick a kind on the round for more specific requirements"
        }
      >
        <div className="space-y-4">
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
          {state.lines.asks.length ? (
            <Lines title={PLAYBOOK_LIST_LABELS.asks} lines={state.lines.asks} />
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            <Lines
              title={PLAYBOOK_LIST_LABELS.judged}
              lines={state.lines.judged}
              empty="Nothing listed."
            />
            <Lines
              title={PLAYBOOK_LIST_LABELS.bring}
              lines={state.lines.bring}
              empty="Nothing listed."
            />
          </div>
          <div>
            <p className="text-xs font-bold tracking-wider text-muted uppercase">
              How to rehearse
            </p>
            <p className="mt-1.5 text-ink">
              {state.playbook.rehearse || "Nothing listed."}{" "}
              {state.rehearseChanged ? (
                <span
                  className={`${PILL} border-line-2 text-muted`}
                  title="Written for this round, not the typical text for its kind"
                >
                  This round
                </span>
              ) : null}
            </p>
          </div>
          <details className="group rounded-lg border border-line">
            <summary
              className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-bold text-ink [&_svg]:size-4"
              title="Change what this round needs. Only this round changes."
            >
              <Pencil className="text-accent-text" aria-hidden />
              Edit for this round
            </summary>
            <form
              action={saveRoundRequirementsAction.bind(null, roleId, stepId)}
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
                {state.own ? (
                  <SubmitButton
                    variant="ghost"
                    icon={<RotateCcw />}
                    pending="Resetting…"
                    formAction={resetRoundRequirementsAction.bind(
                      null,
                      roleId,
                      stepId,
                    )}
                    title={`Drop this round's own version and follow the ${kindName} kind again. Your notes and documents are kept.`}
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
      </Box>

      <Box
        icon={<ListChecks />}
        title="Prep for this round"
        aside={
          state.prep.length ? `${done} of ${state.prep.length} done` : undefined
        }
      >
        {state.prep.length ? (
          <ol className="divide-y divide-line">
            {state.prep.map((p) => (
              <li key={p.text}>
                <form
                  action={tickRoundPrepAction.bind(null, roleId, stepId)}
                  className="flex items-start gap-2.5 py-2"
                >
                  <input type="hidden" name="line" value={p.text} />
                  <input type="hidden" name="done" value={p.done ? "0" : "1"} />
                  <button
                    type="submit"
                    title={
                      p.done
                        ? `Mark as not done: ${p.text}`
                        : `Mark as done: ${p.text}`
                    }
                    aria-label={
                      p.done
                        ? `Mark as not done: ${p.text}`
                        : `Mark as done: ${p.text}`
                    }
                    className={`mt-0.5 shrink-0 ${p.done ? "text-people" : "text-muted hover:text-ink"}`}
                  >
                    {p.done ? (
                      <CheckCircle2 className="size-5" aria-hidden />
                    ) : (
                      <Circle className="size-5" aria-hidden />
                    )}
                  </button>
                  <span
                    className={p.done ? "text-muted line-through" : "text-ink"}
                  >
                    {p.text}
                  </span>
                </form>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted">
            No prep listed for this round. Add lines under Edit for this round.
          </p>
        )}
      </Box>

      <Box
        icon={<FileText />}
        title="Documents and what you were told"
        aside="what makes this round different from the typical one"
      >
        <div className="space-y-4">
          {documents.length ? (
            <ul className="space-y-1">
              {documents.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <FileText
                    className="size-4 shrink-0 text-muted"
                    aria-hidden
                  />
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
              No documents on this round yet. Attach the brief, the invitation
              or the instructions to it under{" "}
              <Link
                href={`/jobs/${encodeURIComponent(roleId)}?tab=artifacts&attach=1#artifacts`}
                title="Open this job's documents to attach one to this round"
                className="font-bold text-accent-text hover:underline"
              >
                Artifacts
              </Link>
              .
            </p>
          )}
          <form
            action={saveRoundNotesAction.bind(null, roleId, stepId)}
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
          <form
            action={adaptRoundAction.bind(null, roleId, stepId)}
            className="flex flex-wrap items-center gap-3 border-t border-line pt-3"
          >
            <SubmitButton
              icon={<Sparkles />}
              pending="Starting…"
              disabled={!hasKey || !canRead}
              title={hint}
              lastRun={lastRun}
            >
              Adapt from documents
            </SubmitButton>
            <span className="min-w-0 flex-1 text-xs text-muted">{hint}</span>
          </form>
          {state.unclear.length ? (
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-muted uppercase">
                <HelpCircle className="size-3.5" aria-hidden />
                Left open: worth asking them
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink">
                {state.unclear.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {state.questions.length ? (
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-muted uppercase">
                <MessageCircleQuestion className="size-3.5" aria-hidden />
                Questions to expect
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink">
                {state.questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </Box>
    </div>
  );
  const source = state.own
    ? `adapted for this round${state.adaptedFrom.length ? ` from ${state.adaptedFrom.join(", ")}` : ""}`
    : kind
      ? `typical ${kindName} round${state.kindEdited ? " (your version)" : ""}`
      : "typical interview";
  const adapt = (
    <form action={adaptRoundAction.bind(null, roleId, stepId)}>
      <SubmitButton
        icon={<Sparkles />}
        pending="Starting…"
        disabled={!hasKey || !canRead}
        title={hint}
        lastRun={lastRun}
      >
        Adapt from documents
      </SubmitButton>
    </form>
  );
  return (
    <section
      aria-label="What this round needs"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-surface-2 px-4 py-2.5"
    >
      <div className="min-w-0 flex-1 basis-72">
        <p className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-ink">
          <ClipboardList className="size-4 text-accent-text" aria-hidden />
          Built from: {source}
          {state.prep.length ? (
            <span className="font-normal text-muted">
              · prep {done} of {state.prep.length} done
            </span>
          ) : null}
          {state.proposal ? (
            <span className={`${PILL} border-accent text-accent-text`}>
              Suggestions waiting
            </span>
          ) : null}
        </p>
        <p className="mt-0.5 line-clamp-1 text-xs text-muted">
          {state.playbook.how}
        </p>
      </div>
      <SideDrawer
        label={state.proposal ? "Review suggestions" : "Round structure"}
        icon={<ClipboardList aria-hidden />}
        title="Open what this round needs: how it works, what they judge, what to bring, the prep list, its documents, and where each line comes from"
        heading={`Round ${number}: ${name}`}
        sub={`Built from: ${source}`}
        defaultOpen={open}
      >
        {body}
      </SideDrawer>
      {adapt}
    </section>
  );
}
