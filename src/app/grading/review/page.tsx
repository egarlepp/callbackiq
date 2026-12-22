import { ScoringTabs } from "@/components/scoring-tabs";
import Link from "next/link";
import { Bot, CheckCheck, ClipboardCheck, Filter, Hash, ListChecks, MessageCircleWarning, Scale, Sparkles, Timer, UserRound } from "lucide-react";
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
  MetricCard,
  MethodologyToggle,
  PageHeader,
} from "@/components/ui";
import { aiLastRun, claudeClient, claudeStatus, friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { MIN_ANSWERS_PER_RUBRIC } from "@/lib/services/grading";
import { isCalibrated } from "@/lib/services/practice";
import { getWordLists } from "@/lib/services/settings";
import { clock, FACT_FILTERS, FACTS_SOURCE_LABELS, factsView, summarizeFacts, type FactFilter } from "@/lib/text/delivery-facts";
import { getRubricById, overallScore } from "@/lib/rubrics";
import { averageScores, changedKeys, estimateScoreCost, listReviewable, listUnscored, nextToReview, reviewState, reviewSummary } from "@/lib/services/score-review";

const usd = (n: number) => (n < 0.01 ? "under $0.01" : `about $${n.toFixed(2)}`);
const SECONDS_PER_ANSWER = 25;
const SCORE_ALL_CONCURRENCY = 3;

/** Hover text for the table's column headers: what each shows, an example where it helps, and what it measures. */
const COLUMN_HINTS = {
  score:
    "The AI's overall score, 0 to 100, against the rubric for this question type.\nUncalibrated means the scorer check has not passed yet for that rubric, so treat the number as a first opinion.",
  fillers:
    "Filler words such as um, uh, like and you know (Settings, Words counted), with the count per minute.\nImported transcripts often drop um and uh, so those count as written. Highlighted means over the target.",
  length: "How long the answer runs. ≈ means estimated from the word count at 150 words a minute, when there is no recording.\nHighlighted means outside the target for this question type.",
  leadIn: "Words before the real answer starts, such as \"So, that's a great question…\".\nLower is better: the rubric wants the answer within the first 15 seconds.",
  hedges: "Softeners such as I think, maybe, kind of and sort of.\nA few are fine; 4 or more makes the answer sound unsure.",
  iwe:
    "How often you say I, me or my against we, us or our.\nExample: \"I led the rollout and we cut costs 30%\" is 1\u00a0:\u00a01.\nIt measures ownership: behavioral answers should lean on I, so the interviewer hears what you did.",
  numbers: "Figures, amounts and counts in the answer, such as 30%, $2M or 12 people.\nHighlighted at 0: a number makes the result concrete.",
  status: "Waiting: you have not looked at the AI's score yet.\nAgreed: you kept every score.\nChanged N: you changed N of the rubric's dimensions.",
} as const;

export default async function ReviewScoresPage({ searchParams }: { searchParams: Promise<{ error?: string; method?: string; done?: string; f?: string }> }) {
  const { error, method, done, f } = await searchParams;
  const filter = (Object.keys(FACT_FILTERS) as FactFilter[]).find((k) => k === f) ?? null;
  const methodology = METHODOLOGIES.find((m) => m === method) ?? DEFAULT_METHODOLOGY;
  const q = methodology === DEFAULT_METHODOLOGY ? "" : `?method=${methodology}`;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const all = listReviewable(db, methodology);
  const summary = reviewSummary(all);
  const lists = getWordLists(db);
  const installed = rubrics();
  const rubricOf = (id: string, version: number) => {
    try {
      return getRubricById(installed, id, version);
    } catch {
      return null;
    }
  };
  const targetOf = (id: string, version: number) => rubricOf(id, version)?.target ?? null;
  const yourScore = (a: (typeof all)[number]) => {
    const rubric = rubricOf(a.rubric.id, a.rubric.version);
    if (!a.review || !rubric) return null;
    try {
      return overallScore(rubric, a.review.scores);
    } catch {
      return null;
    }
  };
  const averages = averageScores(all.filter((a) => a.review).map((a) => ({ claude: a.overallScore, you: yourScore(a) })));
  const views = new Map(all.map((a) => [a.attemptId, factsView(a.answer, a, targetOf(a.rubric.id, a.rubric.version), lists)]));
  const viewOf = (a: (typeof all)[number]) =>
    views.get(a.attemptId) ?? factsView(a.answer, a, targetOf(a.rubric.id, a.rubric.version), lists);
  const facts = summarizeFacts(all.map((a) => ({ view: viewOf(a), category: a.category })));
  const list = filter ? all.filter((a) => FACT_FILTERS[filter].test(viewOf(a))) : all;
  const filterHref = (k: FactFilter | null) => {
    const parts = [methodology === DEFAULT_METHODOLOGY ? "" : `method=${methodology}`, k ? `f=${k}` : ""].filter(Boolean);
    return parts.length ? `/grading/review?${parts.join("&")}` : "/grading/review";
  };
  /** A detail as an element, so the card shows it under the value instead of squeezing beside it. */
  const below = (d: string | undefined) => (d ? <span>{d}</span> : undefined);
  const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
  const next = nextToReview(list);
  const unscored = listUnscored(db);
  const claude = await claudeStatus();
  const model = (await claudeClient())?.modelFor("score-answer") ?? claude.model;
  const estimate = model ? estimateScoreCost(db, model) : null;
  const minutes = Math.max(1, Math.round((unscored.length * SECONDS_PER_ANSWER) / SCORE_ALL_CONCURRENCY / 60));

  return (
    <>
      <PageHeader title="Scoring">
        The AI scores your answers first. Go through them and agree, or change a score and say why. It is quicker than
        grading from scratch, and your changes show where a rubric needs work.
      </PageHeader>
      <ScoringTabs active="review" />
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <MethodologyToggle
          className=""
          current={methodology}
          hrefFor={(m) => (m === DEFAULT_METHODOLOGY ? "/grading/review" : `/grading/review?method=${m}`)}
        />
        <p className="text-sm text-muted">{METHODOLOGY_HINTS[methodology]}</p>
        {next ? (
          <ButtonLink className="ml-auto" title="Open the next answer waiting for your review" href={`/grading/review/${next.attemptId}${q}`} icon={<ListChecks />}>
            Review the next answer
          </ButtonLink>
        ) : null}
      </div>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {done ? <Banner tone="ok">Nothing left to review under this method.</Banner> : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <MetricCard
          icon={<Bot />}
          label="Scored · waiting"
          value={`${summary.scored} · ${summary.waiting}`}
          tone={summary.waiting ? "warn" : undefined}
          title="Answers the AI scored, and how many of them still wait for your review"
        />
        <MetricCard
          icon={<CheckCheck />}
          label="Agreed · changed"
          value={`${summary.agreed} · ${summary.changed}`}
          detail={below(summary.changed ? "Changes are rubric hints" : undefined)}
          title="Of the answers you reviewed: how many you left as the AI scored them, and how many you changed"
        />
        <MetricCard
          icon={<Scale />}
          label="Average score"
          value={averages ? `${Math.round(averages.claude)} · ${Math.round(averages.you)}` : "—"}
          detail={below(averages ? `The AI · you, ${averages.count} reviewed` : "Review an answer to compare")}
          title="Average 0-100 score, the AI's against yours, over the answers you reviewed. Answers you agreed with count the same for both."
        />
        <MetricCard
          icon={<MessageCircleWarning />}
          label="Fillers per minute"
          value={facts.fillersPerMinute !== null ? facts.fillersPerMinute.toFixed(1) : facts.writtenFillersPerMinute !== null ? `≈ ${facts.writtenFillersPerMinute.toFixed(1)}` : "—"}
          detail={below(facts.topFiller ? `Most used "${facts.topFiller.word}", ${pct(facts.topFiller.share)}` : undefined)}
          title={facts.fillersPerMinute !== null ? `Measured over ${facts.measuredAnswers} practice answers` : "As written in transcripts, over an estimated length"}
        />
        <MetricCard
          icon={<Timer />}
          label="Answer length"
          value={facts.averageSeconds === null ? "—" : `${facts.allLengthsMeasured ? "" : "≈ "}${clock(facts.averageSeconds)}`}
          detail={below(facts.longest ? `Longest ${facts.longest.measured ? "" : "≈ "}${clock(facts.longest.seconds)}` : undefined)}
          title={`Average and longest answer. ≈ means some lengths are estimated from the words at 150 a minute.${facts.withinLengthShare === null ? "" : ` ${pct(facts.withinLengthShare)} are within their question type's target.`}`}
        />
        <MetricCard
          icon={<UserRound />}
          label={`"I" share, behavioral`}
          value={pct(facts.behavioralSelfShare)}
          title={`"I", "me" and "my" as a share of I plus we, over answers to behavioral questions`}
        />
        <MetricCard icon={<Hash />} label="With a number" value={pct(facts.withNumberShare)} title="Answers that use at least one figure, amount or count" />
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
                The AI scores each against the newest Classic rubric for its question type, a few at a time, in the background.
              </p>
              <p className="text-sm text-muted">
                {estimate
                  ? `Estimated cost ${usd(estimate.perAnswerUsd * unscored.length)} with ${estimate.modelLabel}${estimate.basis === "guess" ? " (a guess until you have scored a few)" : ", from your recent scoring runs"}. `
                  : ""}
                About {minutes} {minutes === 1 ? "minute" : "minutes"}. You can leave the page.
              </p>
              {!claude.ready ? (
                <p className="text-sm text-muted">
                  Needs an AI service.{" "}
                  <Link href="/settings" className="font-bold text-accent-text underline">
                    Connect one in Settings
                  </Link>
                  .
                </p>
              ) : null}
              <SubmitButton
                lastRun={aiLastRun("score-all")}
                title="Scores every unscored answer from your imported interviews with the AI (uses your AI service)"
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
            Reviewing is fast, but once you have seen the AI&apos;s score you can&apos;t judge it fairly. So the scorer check uses
            only answers you grade <strong>before</strong> seeing the AI&apos;s score. Leave about {MIN_ANSWERS_PER_RUBRIC} answers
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

      {all.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <Filter className="size-4 text-muted" aria-hidden />
          <span className="font-semibold text-muted">Show</span>
          {([null, ...(Object.keys(FACT_FILTERS) as FactFilter[])] as (FactFilter | null)[]).map((k) => (
            <Link
              key={k ?? "all"}
              href={filterHref(k)}
              title={k ? `Show only answers with: ${FACT_FILTERS[k].label.toLowerCase()}` : "Show every scored answer"}
              className={`rounded-full border px-3 py-1 text-xs font-bold ${filter === k ? "border-accent bg-accent text-on-accent" : "border-line-2 text-text hover:border-accent"}`}
            >
              {k ? FACT_FILTERS[k].label : `All ${all.length}`}
            </Link>
          ))}
        </div>
      ) : null}
      {list.length ? (
        <SortableTable
          id="reviews"
          caption="Answers the AI scored"
          columns={[
            { key: "question", label: "Answer to" },
            { key: "type", label: "Type" },
            { key: "from", label: "From", tdClassName: "text-muted" },
            { key: "score", label: "AI", hint: COLUMN_HINTS.score },
            { key: "fillers", label: "Fillers", hint: COLUMN_HINTS.fillers },
            { key: "length", label: "Length", hint: COLUMN_HINTS.length },
            { key: "leadIn", label: "Lead-in", hint: COLUMN_HINTS.leadIn },
            { key: "hedges", label: "Hedges", hint: COLUMN_HINTS.hedges, hintAlign: "right" },
            { key: "iwe", label: "I : we", hint: COLUMN_HINTS.iwe, hintAlign: "right" },
            { key: "numbers", label: "Numbers", hint: COLUMN_HINTS.numbers, hintAlign: "right" },
            { key: "status", label: "Your review", hint: COLUMN_HINTS.status, hintAlign: "right" },
          ]}
          rows={list.map((a) => {
            const state = reviewState(a);
            const calibrated = isCalibrated(db, { methodology, rubricId: a.rubric.id, rubricVersion: a.rubric.version, model: a.model });
            const changed = a.review ? changedKeys(a.review).length : 0;
            const v = viewOf(a);
            return {
              key: a.attemptId,
              sort: {
                question: a.question,
                type: CATEGORY_LABELS[a.category] ?? a.category,
                from: a.origin,
                score: a.overallScore,
                status: state === "waiting" ? 0 : state === "changed" ? 1 : 2,
                fillers: v.facts.fillers.total,
                length: v.length.seconds,
                leadIn: v.facts.leadInWords,
                hedges: v.facts.hedges.total,
                iwe: v.selfShare ?? -1,
                numbers: v.facts.numbers,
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
                fillers: (
                  <span title={`${FACTS_SOURCE_LABELS[v.source].long}${v.facts.fillers.total ? `: ${v.facts.fillers.byWord.map((w) => `${w.word} ×${w.count}`).join(", ")}` : ""}`}>
                    <span className={`font-bold ${v.flags.fillers ? "text-product" : "text-ink"}`}>{v.facts.fillers.total}</span>
                    <span className="ml-1 text-xs text-muted">
                      {v.fillersPerMinute !== null ? "" : "≈ "}
                      {v.fillersPerMinuteAny.toFixed(1)}/min · {FACTS_SOURCE_LABELS[v.source].short}
                    </span>
                  </span>
                ),
                length: <span className={v.flags.length ? "text-product" : undefined}>{v.length.measured ? clock(v.length.seconds) : `≈ ${clock(v.length.seconds)}`}</span>,
                leadIn: <span className={v.flags.leadIn ? "font-bold text-product" : undefined}>{v.facts.leadInWords} w</span>,
                hedges: <span className={v.facts.hedges.total >= 4 ? "font-bold text-product" : undefined}>{v.facts.hedges.total}</span>,
                iwe: `${v.facts.self} : ${v.facts.team}`,
                numbers: <span className={v.facts.numbers === 0 ? "font-bold text-product" : undefined}>{v.facts.numbers}</span>,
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
          {filter
            ? "No answers match that filter."
            : `No scored answers under this method yet. ${methodology === DEFAULT_METHODOLOGY && unscored.length ? "Press Score all above to start." : "Practice an answer or import a transcript."}`}
        </p>
      )}
    </>
  );
}
