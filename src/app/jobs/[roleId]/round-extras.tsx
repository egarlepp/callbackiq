import { Mic, MessagesSquare, NotebookPen, Send } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { startPracticeAction } from "@/app/practice/actions";
import { StepButton, LOOK } from "@/components/home-loop";
import type { FocusQuestion } from "@/lib/services/home-focus";
import type { LoopStep } from "@/lib/services/home-loop";
import type { RoundPrepPlan } from "@/lib/services/prep-steps";
import type { RecapQuestion } from "@/lib/services/round-prep";
import type { RoundView } from "@/lib/services/jobs";
import { PrepChecklist } from "./prep-countdown";

/*
 * What a round's panel under Prep by round adds to the round's own details:
 * for a round still ahead, its prep checklist and the questions to drill; for
 * a finished one, its debrief, what they asked and the thank-you notes.
 */

function Box({ icon, title, aside, children }: { icon: ReactNode; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-lg border border-line">
      <div className="sub-bar flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 [&_svg]:size-4">
        <span className="text-accent-text" aria-hidden>
          {icon}
        </span>
        <span className="text-xs font-bold tracking-wider text-ink uppercase">{title}</span>
        {aside ? <span className="ml-auto text-xs text-muted">{aside}</span> : null}
      </div>
      <div className="px-4 py-3 text-sm">{children}</div>
    </section>
  );
}

/** The questions picked for the round you are on now, each with its own mic, and the drill button. */
function Drill({ questions, next }: { questions: readonly FocusQuestion[]; next: LoopStep | null }) {
  return (
    <Box icon={<Mic />} title={`Drill these ${questions.length}`} aside="picked from the panel and the format">
      <ol className="divide-y divide-line">
        {questions.map((q, i) => (
          <li key={q.id} className="flex items-center gap-2.5 py-2">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-bg">{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-ink">{q.text}</span>
              <span className="block text-xs text-muted">{q.why}</span>
            </span>
            <form action={startPracticeAction}>
              <input type="hidden" name="questions" value={q.id} />
              <button
                type="submit"
                title={`Answer this one out loud: ${q.text}`}
                aria-label={`Answer out loud: ${q.text}`}
                className="grid size-8 place-items-center rounded-full bg-process text-white hover:brightness-110 dark:text-navy"
              >
                <Mic className="size-4" aria-hidden />
              </button>
            </form>
          </li>
        ))}
      </ol>
      {next ? <StepButton step={next} className={`mt-2 ${LOOK.practice.button}`} /> : null}
    </Box>
  );
}

function Debrief({ round, roleId }: { round: RoundView; roleId: string }) {
  const d = round.debrief;
  const page = `/jobs/${encodeURIComponent(roleId)}/interview/${encodeURIComponent(round.id)}?tab=after#debrief`;
  return (
    <Box icon={<NotebookPen />} title="Debrief" aside={round.debriefedAt ? "written" : "not written yet"}>
      {d ? (
        <div className="space-y-2">
          {d.wentWell ? (
            <p className="whitespace-pre-wrap">
              <span className="font-bold text-people">Went well: </span>
              {d.wentWell}
            </p>
          ) : null}
          {d.improve ? (
            <p className="whitespace-pre-wrap">
              <span className="font-bold text-product">Do better: </span>
              {d.improve}
            </p>
          ) : null}
          {d.nextSteps ? (
            <p className="whitespace-pre-wrap">
              <span className="font-bold text-ink">Next steps: </span>
              {d.nextSteps}
            </p>
          ) : null}
          <Link href={page} className="inline-flex text-xs font-bold text-accent-text hover:underline">
            Open the full debrief
          </Link>
        </div>
      ) : (
        <p className="text-muted">
          Not written yet.{" "}
          <Link href={page} className="font-semibold text-accent-text underline">
            Write it while it&apos;s fresh
          </Link>
        </p>
      )}
    </Box>
  );
}

function Asked({ questions, roleId, roundId }: { questions: readonly RecapQuestion[]; roleId: string; roundId: string }) {
  const shown = questions.slice(0, 6);
  return (
    <Box icon={<MessagesSquare />} title="What they asked" aside={String(questions.length)}>
      {questions.length ? (
        <>
          <ol className="divide-y divide-line">
            {shown.map((q, i) => (
              <li key={q.sourceId} className="flex items-start gap-2.5 py-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-bold text-bg">{i + 1}</span>
                <span className="min-w-0 flex-1 text-ink">{q.text}</span>
                {q.best?.status === "verified" ? (
                  <span className="shrink-0 rounded-full bg-people-soft px-2 py-0.5 text-[11px] font-bold text-people">Best answer</span>
                ) : q.best ? (
                  <span className="shrink-0 rounded-full bg-product-soft px-2 py-0.5 text-[11px] font-bold text-product">Draft answer</span>
                ) : null}
              </li>
            ))}
          </ol>
          <Link href={`/jobs/${encodeURIComponent(roleId)}?tab=interviews&open=transcript-${roundId}#transcript-${roundId}`} className="mt-1 inline-flex text-xs font-bold text-accent-text hover:underline">
            {questions.length > shown.length ? `All ${questions.length}, with your answers` : "With your answers"}
          </Link>
        </>
      ) : (
        <p className="text-muted">No transcript or notes for this round yet, so no questions to show.</p>
      )}
    </Box>
  );
}

function Thanks({ round }: { round: RoundView }) {
  const notes = round.thankYou ?? [];
  const sent = notes.filter((n) => n.sentAt).length;
  return (
    <Box icon={<Send />} title="Thank-you notes" aside={notes.length ? `${sent} of ${notes.length} sent` : undefined}>
      {notes.length ? (
        <ul className="space-y-1">
          {notes.map((n, i) => (
            <li key={`${n.to}-${i}`} className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">{n.to}</span>
              <span className={n.sentAt ? "text-xs font-bold text-people" : "text-xs text-muted"}>{n.sentAt ? "Sent" : "Not sent"}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted">None drafted yet. They are drafted from the debrief on the interview page.</p>
      )}
    </Box>
  );
}

export function RoundExtras({
  roleId,
  companyId,
  round,
  past,
  prep,
  editingPrep = false,
  drill,
  asked,
}: {
  roleId: string;
  companyId: string | null;
  /** The round's interview, once it is booked. */
  round: RoundView | null;
  /** The interview has happened (or the round was marked done). */
  past: boolean;
  /** The prep steps, for a booked round still ahead. */
  prep: RoundPrepPlan | null;
  /** The prep steps are open for editing. */
  editingPrep?: boolean;
  /** The questions to drill, only for the round you are on now. */
  drill: { questions: readonly FocusQuestion[]; next: LoopStep | null } | null;
  asked: readonly RecapQuestion[];
}) {
  const boxes: ReactNode[] = [];
  // The prep steps are a board with a column per day, so they take the panel's full width.
  const board = !past && round && prep ? <PrepChecklist roleId={roleId} companyId={companyId} interviewId={round.id} plan={prep} editing={editingPrep} /> : null;
  if (!past && drill && drill.questions.length) boxes.push(<Drill key="drill" questions={drill.questions} next={drill.next} />);
  if (past && round) {
    boxes.push(<Debrief key="debrief" round={round} roleId={roleId} />);
    boxes.push(<Asked key="asked" questions={asked} roleId={roleId} roundId={round.id} />);
    boxes.push(<Thanks key="thanks" round={round} />);
  }
  if (!boxes.length) return board;
  const grid = <div className={`grid items-start gap-4 ${boxes.length >= 3 ? "xl:grid-cols-3" : "lg:grid-cols-2"}`}>{boxes}</div>;
  return board ? (
    <div className="space-y-4">
      {board}
      {grid}
    </div>
  ) : (
    grid
  );
}
