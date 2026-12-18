import { ArrowRight, Mic } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { startPracticeAction } from "@/app/practice/actions";
import { CompanyBadge } from "@/components/company-badge";
import { CornerIcon } from "@/components/ui";
import { LOOK, Ring, StepButton } from "@/components/home-loop";
import { ScoreRing } from "@/components/score-ring";
import type { CrossColumn, CrossItem, CrossLoop } from "@/lib/services/job-loops";
import type { LoopKey } from "@/lib/services/home-loop";
import type { LastAnswerCard } from "@/lib/services/last-answer";

/*
 * Home's loop across every job. Prepare lists each job's next prep step,
 * soonest interview first; Practice drills the questions for the next round;
 * Prove holds what is owed (debriefs, thank-you notes, late prep) and the last
 * scored answer. Each job's own loop, with its stage, is on the job page.
 */

function Head({ k, count, done, total, focus }: { k: LoopKey; count: string; done: number; total: number; focus: boolean }) {
  const look = LOOK[k];
  return (
    <div className="flex items-center justify-between gap-2">
      <div>
        <h3 className={`text-sm font-extrabold tracking-widest uppercase ${look.ink}`}>{look.name}</h3>
        <div className="text-xs">{count}</div>
      </div>
      <div className="flex items-center gap-2">
        {focus ? <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white dark:text-navy ${look.button}`}>FOCUS NOW</span> : null}
        <Ring done={done} total={total} stroke={look.stroke} label={`${look.name}: ${total ? `${done} of ${total} done` : "nothing to count yet"}`} />
      </div>
    </div>
  );
}

/** One P's card. With nothing to show yet it stays compact: its own height, not the tallest card's. */
function Shell({ k, focus, compact = false, children }: { k: LoopKey; focus: boolean; compact?: boolean; children: ReactNode }) {
  const look = LOOK[k];
  const Icon = look.icon;
  return (
    <div
      className={`relative flex flex-col rounded-xl dark:border dark:border-t-4 dark:border-line [&>*:not([aria-hidden])]:relative ${compact ? "gap-1.5 self-start p-4" : "gap-3 p-4.5"} ${look.soft} ${focus ? `ring-2 ${look.ring}` : ""}`}
    >
      <CornerIcon icon={<Icon />} color={look.ink} big={!compact} />
      {children}
    </div>
  );
}

/** The one line a compact card shows under its heading. */
function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-sm font-semibold text-ink">{children}</p>;
}

function Who({ item }: { item: CrossItem }) {
  return (
    <span className={`block text-[13px] ${item.late ? "font-semibold text-danger" : "text-muted"}`}>
      {item.company ? `${item.company} · ` : ""}
      {item.when}
    </span>
  );
}

function Items({ col, k, moreHref }: { col: CrossColumn; k: LoopKey; moreHref: string }) {
  const [top, ...rest] = col.items;
  const look = LOOK[k];
  if (!top) return <div className="rounded-lg bg-surface p-3.5 text-sm font-semibold text-ink">All done here for now.</div>;
  return (
    <>
      <div className="flex flex-col gap-2 rounded-lg bg-surface p-3.5">
        <span className="text-xs font-bold tracking-[0.08em] text-muted uppercase">Next step</span>
        <div className="flex items-start gap-2.5">
          {top.look ? <CompanyBadge look={top.look} size="md" label={top.company} /> : null}
          <div className="min-w-0">
            <div className="font-bold text-ink">{top.title}</div>
            <Who item={top} />
          </div>
        </div>
        <Link href={top.href} title={top.title} className={`mt-1 inline-flex min-h-10 items-center self-start rounded-md px-3.5 text-sm font-bold text-white hover:brightness-110 dark:text-navy ${look.button}`}>
          {top.cta}
        </Link>
      </div>
      {rest.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-lg bg-surface/60 text-sm">
          {rest.map((i) => (
            <li key={i.key}>
              <Link href={i.href} title={i.title} className="flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-surface">
                {i.look ? <CompanyBadge look={i.look} label={i.company} /> : null}
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-ink">{i.title}</span>
                  <Who item={i} />
                </span>
                <ArrowRight className={`size-4 shrink-0 ${look.ink}`} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {col.more ? (
        <Link href={moreHref} className={`text-[13px] font-bold ${look.ink} hover:underline`}>
          +{col.more} more
        </Link>
      ) : null}
    </>
  );
}

function LastAnswer({ last }: { last: LastAnswerCard }) {
  return (
    <div className="mt-auto flex items-center gap-3 rounded-lg border border-line bg-surface px-3.5 py-2.5">
      <div className="-my-4 -mr-8 origin-left scale-[0.6]">
        <ScoreRing score={last.score} />
      </div>
      <div className="min-w-0 flex-1 text-[13px]">
        <div className="font-bold text-ink">Last answer · {last.score}</div>
        <div className="truncate text-muted" title={last.fix?.text ?? last.questionText}>
          {last.fix ? `Next time: ${last.fix.text}` : last.questionText}
        </div>
      </div>
      <Link href={`/practice/attempts/${last.attemptId}`} title="See the feedback on your last answer" className="text-[13px] font-bold whitespace-nowrap text-accent-text underline">
        See feedback
      </Link>
    </div>
  );
}

export function HomeCrossLoop({ loop, last }: { loop: CrossLoop; last: LastAnswerCard | null }) {
  const { prepare, practice, prove } = loop;
  const practiceHasData = Boolean(practice.round || practice.questions.length || practice.next);
  return (
    <section id="loop" aria-labelledby="loop-title" className="mt-9 scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-bold tracking-[0.14em] text-accent-text uppercase">The loop · across all your jobs</div>
          <h2 id="loop-title" className="mt-2 text-3xl font-extrabold">
            Prepare<span className="text-accent">.</span> Practice<span className="text-accent">.</span> Prove<span className="text-accent">.</span>
          </h2>
        </div>
        <p className="text-[13px] text-muted">Soonest interview first, then what is most overdue. Each job&apos;s own loop is on its page.</p>
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Shell k="prepare" focus={loop.focus === "prepare"} compact={!prepare.items.length}>
          <Head k="prepare" count={prepare.count} done={prepare.done} total={prepare.total} focus={loop.focus === "prepare"} />
          {prepare.items.length ? <Items col={prepare} k="prepare" moreHref="/jobs" /> : <Quiet>All done here for now.</Quiet>}
        </Shell>

        <Shell k="practice" focus={loop.focus === "practice"} compact={!practiceHasData}>
          <Head k="practice" count={practice.count} done={practice.done} total={practice.total} focus={loop.focus === "practice"} />
          {practiceHasData ? (
            <div className="flex flex-col gap-2 rounded-lg bg-surface p-3.5">
              <span className="text-xs font-bold tracking-[0.08em] text-muted uppercase">{practice.round ? "Next round" : "Up next"}</span>
              {practice.round ? (
                <Link href={practice.round.href} className="flex items-center gap-2.5 hover:underline" title={`Open the loop for ${practice.round.company}`}>
                  {practice.round.look ? <CompanyBadge look={practice.round.look} size="md" label={practice.round.company} /> : null}
                  <span className="min-w-0">
                    <span className="block font-bold text-ink">{practice.round.title}</span>
                    <span className="block text-[13px] text-muted">
                      {practice.round.company} · {practice.round.when}
                    </span>
                  </span>
                </Link>
              ) : null}
              {practice.questions.length ? (
                <ol className="mt-1 flex flex-col divide-y divide-line">
                  {practice.questions.map((q, i) => (
                    <li key={q.id} className="flex items-center gap-2.5 py-2">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-navy text-xs font-bold text-white">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-ink" title={`${q.text}\n${q.why}`}>
                        {q.text}
                      </span>
                      <form action={startPracticeAction}>
                        <input type="hidden" name="question" value={q.id} />
                        <button type="submit" title="Practice this question out loud" aria-label={`Practice out loud: ${q.text}`} className="grid size-8 shrink-0 place-items-center rounded-full bg-process text-white hover:brightness-110 dark:text-navy">
                          <Mic className="size-4" aria-hidden />
                        </button>
                      </form>
                    </li>
                  ))}
                </ol>
              ) : null}
              {practice.next ? <StepButton step={practice.next} className={LOOK.practice.button} /> : null}
            </div>
          ) : (
            <Quiet>Nothing to practice yet.</Quiet>
          )}
          {practiceHasData && practice.then ? (
            <div className="rounded-lg bg-surface/60 px-3.5 py-2.5 text-[13px] text-ink">Then: {practice.then.charAt(0).toLowerCase() + practice.then.slice(1)}</div>
          ) : null}
        </Shell>

        <Shell k="prove" focus={loop.focus === "prove"} compact={!prove.items.length && !last}>
          <Head k="prove" count={prove.count} done={prove.done} total={prove.total} focus={loop.focus === "prove"} />
          {prove.items.length || last ? <Items col={prove} k="prove" moreHref="/thank-you-notes" /> : <Quiet>All done here for now.</Quiet>}
          {last ? <LastAnswer last={last} /> : null}
        </Shell>
      </div>
    </section>
  );
}
