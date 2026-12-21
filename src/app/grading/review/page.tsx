import Link from "next/link";
import { Bot, CheckCheck, ClipboardCheck, Hourglass, ListChecks, PencilLine, Sparkles } from "lucide-react";
import { scoreAllAction } from "../../actions";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Card,
  CATEGORY_LABELS,
  CATEGORY_TONES,
  Chip,
  METHODOLOGY_HINTS,
  METHODOLOGY_LABELS,
  MetricCard,
  MethodologyToggle,
  PageHeader,
} from "@/components/ui";
import { aiLastRun, claudeClient, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { MIN_ANSWERS_PER_RUBRIC } from "@/lib/services/grading";
import { isCalibrated } from "@/lib/services/practice";
import { changedKeys, estimateScoreCost, listReviewable, listUnscored, nextToReview, reviewState, reviewSummary } from "@/lib/services/score-review";

const usd = (n: number) => (n < 0.01 ? "under $0.01" : `about $${n.toFixed(2)}`);
const SECONDS_PER_ANSWER = 25;
const SCORE_ALL_CONCURRENCY = 3;

export default async function ReviewScoresPage({ searchParams }: { searchParams: Promise<{ error?: string; method?: string; done?: string }> }) {
  const { error, method, done } = await searchParams;
  const methodology = METHODOLOGIES.find((m) => m === method) ?? DEFAULT_METHODOLOGY;
  const q = methodology === DEFAULT_METHODOLOGY ? "" : `?method=${methodology}`;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const list = listReviewable(db, methodology);
  const summary = reviewSummary(list);
  const next = nextToReview(list);
  const unscored = listUnscored(db);
  const claude = await claudeStatus();
  const model = (await claudeClient())?.modelFor("score-answer") ?? claude.model;
  const estimate = model ? estimateScoreCost(db, model) : null;
  const minutes = Math.max(1, Math.round((unscored.length * SECONDS_PER_ANSWER) / SCORE_ALL_CONCURRENCY / 60));

  return (
    <>
      <PageHeader title="Review Claude's scores">
        Claude scores your answers first. Go through them and agree, or change a score and say why. It is quicker than
        grading from scratch, and your changes show where a rubric needs work.
      </PageHeader>
      <MethodologyToggle current={methodology} hrefFor={(m) => (m === DEFAULT_METHODOLOGY ? "/grading/review" : `/grading/review?method=${m}`)} />
      <p className="mb-4 text-sm text-muted">
        {METHODOLOGY_LABELS[methodology]}: {METHODOLOGY_HINTS[methodology]}
      </p>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {done ? <Banner tone="ok">Nothing left to review under this method.</Banner> : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard icon={<Bot />} label="Scored by Claude" value={summary.scored} />
        <MetricCard icon={<Hourglass />} label="Waiting for you" value={summary.waiting} tone={summary.waiting ? "warn" : undefined} />
        <MetricCard icon={<CheckCheck />} label="You agreed" value={summary.agreed} />
        <MetricCard icon={<PencilLine />} label="You changed" value={summary.changed} detail={summary.changed ? "Rubric hints" : undefined} />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card title="Score all" icon={<Sparkles />}>
          {methodology !== DEFAULT_METHODOLOGY ? (
            <p className="text-sm text-muted">
              Score all uses the Classic method, the one that owns an answer&apos;s stored score. Switch to Classic to run it.
            </p>
          ) : unscored.length === 0 ? (
            <p className="text-sm text-muted">Every answer from your imported interviews has a score. New imports show up here.</p>
          ) : (
            <form action={scoreAllAction} className="space-y-3">
              <p className="text-sm text-text">
                {unscored.length} {unscored.length === 1 ? "answer" : "answers"} from imported interviews {unscored.length === 1 ? "has" : "have"} no score yet.
                Claude scores each against the newest Classic rubric for its question type, a few at a time, in the background.
              </p>
              <p className="text-sm text-muted">
                {estimate
                  ? `Estimated cost ${usd(estimate.perAnswerUsd * unscored.length)} with ${estimate.modelLabel}${estimate.basis === "guess" ? " (a guess until you have scored a few)" : ", from your recent scoring runs"}. `
                  : ""}
                About {minutes} {minutes === 1 ? "minute" : "minutes"}. You can leave the page.
              </p>
              {!claude.ready ? (
                <p className="text-sm text-muted">
                  Needs a Claude API key.{" "}
                  <Link href="/settings" className="font-bold text-accent-text underline">
                    Add it in Settings
                  </Link>
                  .
                </p>
              ) : null}
              <SubmitButton
                lastRun={aiLastRun("score-all")}
                title="Scores every unscored answer from your imported interviews with Claude (uses your API key)"
                icon={<Sparkles />}
                disabled={!claude.ready}
                pending="Scoring…"
              >
                Score all {unscored.length}
              </SubmitButton>
            </form>
          )}
        </Card>
        <Card title="Keep some blind" icon={<ClipboardCheck />}>
          <p className="text-sm text-text">
            Reviewing is fast, but once you have seen Claude&apos;s score you can&apos;t judge it fairly. So the scorer check uses
            only answers you grade <strong>before</strong> seeing Claude&apos;s score. Leave about {MIN_ANSWERS_PER_RUBRIC} answers
            of each question type you care about for{" "}
            <Link href={`/grading${q}`} className="font-semibold text-accent-text underline">
              Check the scorer
            </Link>
            ; answers you review here drop out of that list.
          </p>
          {summary.waitingByType.length ? (
            <p className="mt-3 flex flex-wrap gap-2 text-sm text-muted">
              <span className="font-bold text-ink">Waiting by type:</span>
              {summary.waitingByType.map((t) => (
                <Chip key={t.category} tone={CATEGORY_TONES[t.category]}>
                  {CATEGORY_LABELS[t.category]} {t.count}
                </Chip>
              ))}
            </p>
          ) : null}
        </Card>
      </div>

      {next ? (
        <div className="mb-4">
          <ButtonLink title="Open the next answer waiting for your review" href={`/grading/review/${next.attemptId}${q}`} icon={<ListChecks />}>
            Review the next answer
          </ButtonLink>
        </div>
      ) : null}

      {list.length ? (
        <SortableTable
          id="reviews"
          caption="Answers Claude scored"
          columns={[
            { key: "question", label: "Answer to" },
            { key: "type", label: "Type" },
            { key: "from", label: "From", tdClassName: "text-muted" },
            { key: "score", label: "Claude" },
            { key: "status", label: "Your review" },
          ]}
          rows={list.map((a) => {
            const state = reviewState(a);
            const calibrated = isCalibrated(db, { methodology, rubricId: a.rubric.id, rubricVersion: a.rubric.version, model: a.model });
            const changed = a.review ? changedKeys(a.review).length : 0;
            return {
              key: a.attemptId,
              sort: {
                question: a.question,
                type: CATEGORY_LABELS[a.category] ?? a.category,
                from: a.origin,
                score: a.overallScore,
                status: state === "waiting" ? 0 : state === "changed" ? 1 : 2,
              },
              cells: {
                question: (
                  <Link href={`/grading/review/${a.attemptId}${q}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                    {a.question}
                  </Link>
                ),
                type: <Chip tone={CATEGORY_TONES[a.category]}>{CATEGORY_LABELS[a.category]}</Chip>,
                from: a.origin === "interview" ? [a.askedBy, a.source].filter(Boolean).join(" · ") || "Interview" : "Practice",
                score: (
                  <span className="flex items-center gap-2">
                    <span className="font-bold text-ink">{a.overallScore === null ? "—" : `${Math.round(a.overallScore)}/100`}</span>
                    {calibrated ? null : <Chip tone="product">Uncalibrated</Chip>}
                  </span>
                ),
                status:
                  state === "waiting" ? (
                    <Chip>Waiting</Chip>
                  ) : state === "agreed" ? (
                    <Chip tone="people">Agreed</Chip>
                  ) : (
                    <Chip tone="process">Changed {changed}</Chip>
                  ),
              },
            };
          })}
        />
      ) : (
        <p className="rounded-xl border border-dashed border-line-2 p-8 text-center text-sm text-muted">
          No scored answers under this method yet.{" "}
          {methodology === DEFAULT_METHODOLOGY && unscored.length ? "Press Score all above to start." : "Practice an answer or import a transcript."}
        </p>
      )}
    </>
  );
}
