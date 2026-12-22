import { Check, Lightbulb, Sparkles, Undo2, WandSparkles, X } from "lucide-react";
import type { ReactNode } from "react";
import { addPossibleLessonAction, dismissPossibleLessonAction, lookDeeperAction, matchPossibleLessonAction, reopenPossibleLessonAction } from "./actions";
import { ExpandRow } from "@/components/expand-row";
import { SubmitButton } from "@/components/submit-button";
import { Card, Chip, inputClass, selectClass } from "@/components/ui";
import { formatClock } from "@/lib/ingest/transcript-times";
import type { PossibleLesson, PossibleLessons, SuggestionSource } from "@/lib/services/possible-lessons";

/*
 * What the user's own calls suggest they add to their lessons. The first list
 * comes from counts, scores and debriefs and needs no AI; Look deeper with AI
 * adds to it only when pressed.
 */

const SOURCE: Record<SuggestionSource, { label: string; tone: "people" | "product" | "process" | undefined }> = {
  counted: { label: "Counted", tone: "people" },
  scores: { label: "From your scores", tone: "product" },
  debrief: { label: "From your debrief", tone: "process" },
  ai: { label: "Found by AI", tone: undefined },
};

type Pick = { id: string; title: string };

function Head({ item }: { item: PossibleLesson }) {
  const s = SOURCE[item.source];
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-bold text-ink">{item.title}</span>
        <Chip tone={s.tone}>{s.label}</Chip>
        <span className="text-xs text-muted">{item.seen}</span>
      </span>
      <span className="mt-0.5 block text-sm text-muted">{item.why}</span>
    </>
  );
}

function Actions({ item, lessons, formId, dismissed = false }: { item: PossibleLesson; lessons: readonly Pick[]; formId: string; dismissed?: boolean }) {
  // The lesson it reads like comes first, so Same as is one click away.
  const sorted = item.like ? [item.like, ...lessons.filter((l) => l.id !== item.like?.id)] : lessons;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 max-sm:pl-6">
      <form id={formId} action={addPossibleLessonAction.bind(null, item.key, item.point)}>
        <SubmitButton
          title={
            item.check?.kind === "count"
              ? "Add this to your lessons and count it on every labeled call from now on"
              : item.check
                ? "Add this to your lessons, with a check written for it and scoring switched off"
                : "Add this to your lessons, noting the debrief it came from"
          }
          variant="secondary"
          icon={<Lightbulb />}
          pending="Adding…"
        >
          Add
        </SubmitButton>
      </form>
      {sorted.length ? (
        <form action={matchPossibleLessonAction.bind(null, item.key, item.point)} className="flex items-center gap-1">
          <select name="lesson" required aria-label={`The lesson “${item.title}” is the same as`} className={`${selectClass} w-28 text-sm`} defaultValue={item.like?.id ?? ""}>
            <option value="" disabled>
              Same as…
            </option>
            {sorted.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </select>
          <SubmitButton title="Same: the lesson picked already covers this" variant="ghost" iconOnly icon={<Check />}>
            Same as the lesson picked
          </SubmitButton>
        </form>
      ) : null}
      {dismissed ? (
        <form action={reopenPossibleLessonAction.bind(null, item.key)}>
          <SubmitButton title="Put this back in the list of possible lessons" variant="ghost" iconOnly icon={<Undo2 />}>
            Restore
          </SubmitButton>
        </form>
      ) : (
        <form action={dismissPossibleLessonAction.bind(null, item.key, item.point)}>
          <SubmitButton
            title={
              item.source === "debrief"
                ? "Dismiss: keep this point with its job only. You can reopen it on the job's Lessons tab"
                : item.source === "ai"
                  ? "Dismiss this suggestion"
                  : "Dismiss: it comes back only if it gets clearly worse"
            }
            variant="ghost"
            iconOnly
            icon={<X />}
          >
            Dismiss
          </SubmitButton>
        </form>
      )}
    </div>
  );
}

function CallBars({ item }: { item: PossibleLesson }) {
  const at = item.limitAt;
  return (
    <div>
      <p className="mb-2 font-bold text-ink">By call</p>
      <ul className="space-y-2.5">
        {item.calls.map((c) => (
          <li key={c.docId}>
            <span className="flex justify-between gap-2 text-xs">
              <span className="text-text">{c.label}</span>
              <b className={`shrink-0 ${c.over ? "text-danger" : "text-ink"}`}>{c.shown}</b>
            </span>
            <span className="relative mt-1 block h-2 rounded-full bg-chip" aria-hidden>
              <span className={`block h-full rounded-full ${c.over ? "bg-danger" : "bg-people"}`} style={{ width: `${Math.round(Math.min(1, c.fill) * 100)}%` }} />
              {at !== null ? <span className="absolute -top-0.5 h-3 w-0.5 bg-ink" style={{ left: `${Math.round(at * 100)}%` }} /> : null}
            </span>
            {c.note ? <span className="mt-0.5 block text-xs text-muted">{c.note}</span> : null}
          </li>
        ))}
      </ul>
      {item.check?.kind === "count" && at !== null ? <p className="mt-2 text-xs text-muted">The line marks {item.check.target} {item.check.unit}.</p> : null}
      {item.source === "scores" ? <p className="mt-2 text-xs text-muted">The line marks 3 of 5. Your own score counts where you changed the AI&apos;s.</p> : null}
    </div>
  );
}

function Examples({ item }: { item: PossibleLesson }) {
  return (
    <div>
      <p className="mb-2 font-bold text-ink">Where it showed</p>
      <ul className="space-y-2 text-[13px] text-muted">
        {item.examples.map((e, i) => (
          <li key={i}>
            <span className="font-semibold text-ink">
              {e.label}
              {e.at ? `, ${e.at.exact ? "" : "about "}${formatClock(e.at.ms)}` : ""}
            </span>
            {e.quote ? <span className="italic"> &ldquo;{e.quote}&rdquo;</span> : null} {e.note}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CheckPreview({ item, formId }: { item: PossibleLesson; formId: string }) {
  const c = item.check;
  if (!c) return null;
  if (c.kind === "count") {
    return (
      <div>
        <p className="mb-2 font-bold text-ink">Added with this check</p>
        <label className="flex flex-wrap items-center gap-2 text-text">
          {c.metric === "numbers" ? "At least" : "At most"}
          <input type="number" name="target" form={formId} min={c.min} max={c.max} step="any" defaultValue={c.target} required className={`${inputClass} !w-20 !py-1.5`} />
          {c.unit}
        </label>
        <p className="mt-2">
          <Chip tone="people">Counted on every labeled call, no AI</Chip>
        </p>
        <p className="mt-2 text-xs text-muted">Change the number before you add it, or later in the lesson&apos;s check.</p>
      </div>
    );
  }
  return (
    <div>
      <p className="mb-2 font-bold text-ink">Added with this check</p>
      {c.keptWhen ? (
        <p className="text-text">
          <b className="text-ink">Kept when:</b> {c.keptWhen}
        </p>
      ) : null}
      {c.missedWhen ? (
        <p className="mt-1 text-text">
          <b className="text-ink">Missed when:</b> {c.missedWhen}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-muted">Judged by the AI, {c.kind === "call" ? "across the whole call" : "in each answer"}. Saved with scoring off: read it, then turn it on.</p>
    </div>
  );
}

function Row({ item, lessons, dismissed }: { item: PossibleLesson; lessons: readonly Pick[]; dismissed?: boolean }) {
  const formId = `add-${item.key.replace(/[^a-z0-9]+/gi, "-")}`;
  const panels: ReactNode[] = [
    item.calls.length ? <CallBars key="calls" item={item} /> : null,
    item.check ? <CheckPreview key="check" item={item} formId={formId} /> : null,
    item.examples.length ? <Examples key="examples" item={item} /> : null,
  ].filter(Boolean);
  return (
    <li className="py-3 first:pt-0">
      <ExpandRow label={`“${item.title}”`} head={<Head item={item} />} actions={<Actions item={item} lessons={lessons} formId={formId} dismissed={dismissed} />}>
        {panels.length ? (
          <div className="grid gap-5 rounded-lg border border-line bg-surface-2 p-4 text-sm xl:grid-cols-2">
            {item.text ? <p className="text-text xl:col-span-2">{item.text}</p> : null}
            {panels}
          </div>
        ) : null}
      </ExpandRow>
    </li>
  );
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details>
      <summary className="cursor-pointer font-semibold text-muted">{label}</summary>
      <ul className="mt-3 divide-y divide-line">{children}</ul>
    </details>
  );
}

export function PossibleLessonsCard({ view, lessons, readable, hasKey, lastRun }: { view: PossibleLessons; lessons: readonly Pick[]; /** Calls the AI run would read. */ readable: number; hasKey: boolean; lastRun: string }) {
  const picks = lessons.map(({ id, title }) => ({ id, title }));
  const folds = view.known.length + view.once.length + view.dismissed.length > 0;
  return (
    <Card
      id="possible"
      className="scroll-mt-28"
      title={`Possible lessons (${view.suggested.length})`}
      icon={<Sparkles />}
      actions={<span className="text-sm text-muted">From {view.calls} labeled {view.calls === 1 ? "call" : "calls"}, your scores and debriefs</span>}
    >
      {view.suggested.length ? (
        <ul className="divide-y divide-line">
          {view.suggested.map((item) => (
            <Row key={item.key} item={item} lessons={picks} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          {view.calls === 0
            ? "Nothing to go on yet. Label who said what on a call's transcript, or write a debrief, and patterns worth a lesson show here."
            : "No pattern shows in two or more of your calls that isn't already a lesson."}
        </p>
      )}
      {folds ? (
        <div className="mt-1 space-y-2.5 border-t border-line pt-3 text-sm">
          {view.known.map(({ item, lesson, guess }) => (
            <div key={item.key} className="flex items-start gap-2 text-muted">
              <Check className="mt-0.5 size-4 shrink-0 text-people" aria-hidden />
              <span className="min-w-0 flex-1">
                <b className="text-ink">Already a lesson:</b> {lesson.title}. {item.why}
              </span>
              {guess ? (
                <form action={reopenPossibleLessonAction.bind(null, item.key)} className="shrink-0">
                  <SubmitButton title={`Not the same: suggest “${item.title}” as its own lesson`} variant="ghost" iconOnly icon={<Undo2 />}>
                    Not the same
                  </SubmitButton>
                </form>
              ) : null}
            </div>
          ))}
          {view.once.length ? (
            <Fold label={`Seen in one call only (${view.once.length})`}>
              {view.once.map((item) => (
                <Row key={item.key} item={item} lessons={picks} />
              ))}
            </Fold>
          ) : null}
          {view.dismissed.length ? (
            <Fold label={`Dismissed (${view.dismissed.length})`}>
              {view.dismissed.map((item) => (
                <Row key={item.key} item={item} lessons={picks} dismissed />
              ))}
            </Fold>
          ) : null}
        </div>
      ) : null}
      <form action={lookDeeperAction} className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2 p-3">
        <SubmitButton
          title={
            !hasKey
              ? "Connect an AI service in Settings first"
              : readable
                ? `Sends your own answers from your newest ${readable === 1 ? "labeled call" : `${readable} labeled calls`}, and the headlines of your lessons, so they aren't repeated; uses your AI service`
                : "Label who said what on a call's transcript first"
          }
          variant="secondary"
          disabled={!hasKey || !readable}
          icon={<WandSparkles />}
          pending="Starting…"
          lastRun={lastRun}
        >
          Look deeper with AI
        </SubmitButton>
        <span className="min-w-48 flex-1 text-xs text-muted">Optional. Finds what counting can&apos;t, such as a question you didn&apos;t answer. Runs only when you press it.</span>
      </form>
    </Card>
  );
}
