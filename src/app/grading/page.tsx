import { ScoringTabs } from "@/components/scoring-tabs";
import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { ClipboardCheck, Scale } from "lucide-react";
import { calibrateAction } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  CATEGORY_LABELS,
  CATEGORY_TONES,
  Chip,
  METHODOLOGY_HINTS,
  METHODOLOGY_LABELS,
  MethodologyToggle,
  PageHeader,
  tableWrapClass,
} from "@/components/ui";
import { aiLastRun, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import {
  CALIBRATION_GATE,
  gradingCoverage,
  latestCalibration,
  listGradable,
  MIN_ANSWERS_PER_RUBRIC,
  MIN_GRADED_ANSWERS,
  nextToGrade,
} from "@/lib/services/grading";
import { rubricIdFor } from "@/lib/rubrics";
import { agreementRange } from "@/lib/spike/agreement";

const pct = (n: number) => `${Math.round(n * 100)}%`;

export default async function GradingPage({ searchParams }: { searchParams: Promise<{ error?: string; method?: string }> }) {
  const { error, method } = await searchParams;
  const methodology = METHODOLOGIES.find((m) => m === method) ?? DEFAULT_METHODOLOGY;
  const q = methodology === DEFAULT_METHODOLOGY ? "" : `?method=${methodology}`;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const answers = listGradable(db, methodology);
  const graded = answers.filter((a) => a.grades !== null && a.blind);
  const run = latestCalibration(db, methodology);
  const nextUp = nextToGrade(answers);
  const coverage = gradingCoverage(answers);
  const range = run ? agreementRange(Math.round(run.answerAgreement * run.answerCount), run.answerCount) : null;
  const byId = new Map(answers.map((a) => [a.attemptId, a]));
  const hasKey = (await claudeStatus()).ready;

  return (
    <>
      <PageHeader title="Scoring">
        Grade a few answers blind, before you see the AI&apos;s score. The app then scores the same answers and checks it
        lands within one point of you on at least {pct(CALIBRATION_GATE)} of them. Each method is graded and checked
        separately. To go through the AI&apos;s scores quickly instead, use{" "}
        <Link href={`/grading/review${q}`} className="font-semibold text-accent-text underline">
          Review scores
        </Link>
        .
      </PageHeader>
      <ScoringTabs active="check" />
      <MethodologyToggle current={methodology} hrefFor={(m) => (m === DEFAULT_METHODOLOGY ? "/grading" : `/grading?method=${m}`)} />
      <p className="mb-4 text-sm text-muted">
        {METHODOLOGY_LABELS[methodology]}: {METHODOLOGY_HINTS[methodology]}
      </p>
      {methodology !== DEFAULT_METHODOLOGY && !run?.passed ? (
        <Banner tone="info">
          {METHODOLOGY_LABELS[methodology]} scores are uncalibrated: no agreement check has passed for this method yet.
        </Banner>
      ) : null}
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {!hasKey ? (
        <Banner tone="warn">
          The agreement check needs an AI service.{" "}
          <Link href="/settings" className="font-bold underline">
            Connect one in Settings
          </Link>
          .
        </Banner>
      ) : null}

      <section className="mb-10 flex flex-wrap items-center gap-4 rounded-xl border border-line bg-surface p-5">
        <p className="mr-auto text-sm text-text">
          {graded.length} of {answers.length} graded blind. Only blind grades count. Aim for about 15, at least {MIN_GRADED_ANSWERS}, and{" "}
          {MIN_ANSWERS_PER_RUBRIC} of each question type you want calibrated. The next answer comes from the type with the
          fewest grades.
        </p>
        {nextUp ? (
          <ButtonLink title="Open the next answer that has no grade from you" href={`/grading/${nextUp.attemptId}${q}`} icon={<ClipboardCheck />}>
            Grade the next answer
          </ButtonLink>
        ) : null}
        <form action={calibrateAction.bind(null, methodology)}>
          <SubmitButton
            lastRun={aiLastRun(`calibrate:${methodology}`)}
            title="Scores your graded answers with the AI and compares them with your grades (uses your AI service)"
            variant="secondary"
            icon={<Scale />}
            disabled={graded.length < MIN_GRADED_ANSWERS || !hasKey}
            pending="Scoring each answer…"
          >
            Run the agreement check (optional)
          </SubmitButton>
        </form>
      </section>

      {run ? (
        <section className="mb-10 rounded-xl border border-line bg-surface p-5">
          <h2 className="text-lg font-bold text-ink">
            Agreement: {pct(run.answerAgreement)} of {run.answerCount} answers {run.passed ? "· Passed" : "· Not passed yet"}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {pct(run.dimensionAgreement)} of individual grades within one point. Model {run.model}.
            {run.rubricVersions ? ` Rubrics: ${Object.entries(run.rubricVersions).map(([id, v]) => `${id} v${v}`).join(", ")}.` : ""}
          </p>
          {range ? (
            <p className="mt-1 text-sm text-muted">
              With {run.answerCount} answers the true agreement is likely between {pct(range.low)} and {pct(range.high)}.
              {range.low < CALIBRATION_GATE ? " Grade more answers to narrow it." : ""}
            </p>
          ) : null}
          {run.skippedAnswers ? (
            <Banner tone="warn">
              {run.skippedAnswers} graded {run.skippedAnswers === 1 ? "answer was" : "answers were"} left out: graded under a
              rubric that is no longer installed. Regrade them to count them again.
            </Banner>
          ) : null}
          {run.rubricResults ? (
            <SortableTable
              id="types"
              caption="Calibrated by question type"
              wrapClassName={`mt-4 ${tableWrapClass}`}
              columns={[
                { key: "type", label: "Question type" },
                { key: "answers", label: "Answers" },
                { key: "within", label: "Within ±1" },
                { key: "status", label: "Scores" },
              ]}
              rows={Object.entries(run.rubricResults).map(([id, r]) => {
                const category = coverage.find((c) => rubricIdFor(c.category, methodology) === id)?.category;
                const label = category ? CATEGORY_LABELS[category] : id;
                return {
                  key: id,
                  sort: { type: label, answers: r.answers, within: r.agreement, status: r.passed ? 1 : 0 },
                  cells: {
                    type: `${label} (v${r.version})`,
                    answers: r.answers,
                    within: pct(r.agreement),
                    status: r.passed ? (
                      <Chip tone="people">Calibrated</Chip>
                    ) : r.answers < MIN_ANSWERS_PER_RUBRIC ? (
                      <Chip>Needs {MIN_ANSWERS_PER_RUBRIC - r.answers} more</Chip>
                    ) : (
                      <Chip tone="product">Uncalibrated</Chip>
                    ),
                  },
                };
              })}
            />
          ) : null}
          <SortableTable
            id="dims"
            caption="Agreement by dimension"
            wrapClassName={`mt-4 ${tableWrapClass}`}
            columns={[
              { key: "dim", label: "Dimension" },
              { key: "within", label: "Within ±1" },
              { key: "exact", label: "Exact" },
              { key: "diff", label: "Scorer vs you" },
            ]}
            rows={Object.entries(run.perDimension).map(([key, d]) => ({
              key,
              sort: { dim: key, within: d.agreement, exact: d.exact ?? -1, diff: d.meanDifference },
              cells: {
                dim: key,
                within: `${pct(d.agreement)} (${d.count})`,
                exact: d.exact === undefined ? "—" : pct(d.exact),
                diff: `${d.meanDifference > 0 ? "+" : ""}${d.meanDifference.toFixed(1)}`,
              },
            }))}
          />
          {run.disagreements.length ? (
            <ul className="mt-4 space-y-1 text-sm">
              {run.disagreements.map((d) => (
                <li key={`${d.attemptId}-${d.key}`}>
                  <Link href={`/grading/${d.attemptId}${q}`} className="font-semibold text-accent-text underline">{byId.get(d.attemptId)?.question ?? "Answer"}</Link>: {d.key}, you {d.human}, scorer {d.model}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {coverage.length ? (
        <p className="mb-4 flex flex-wrap gap-2 text-sm text-muted">
          <span className="font-bold text-ink">Graded by type:</span>
          {coverage.map((c) => (
            <Chip key={c.category} tone={c.graded >= MIN_ANSWERS_PER_RUBRIC ? CATEGORY_TONES[c.category] : undefined}>
              {CATEGORY_LABELS[c.category]} {c.graded}/{c.total}
            </Chip>
          ))}
        </p>
      ) : null}
      {answers.length ? (
        <SortableTable
          id="answers"
          caption="Answers to grade"
          columns={[
            { key: "question", label: "Answer to" },
            { key: "type", label: "Type" },
            { key: "askedBy", label: "Asked by", tdClassName: "text-muted" },
            { key: "status", label: "Status" },
          ]}
          rows={answers.map((a) => ({
            key: a.attemptId,
            sort: { question: a.question, type: CATEGORY_LABELS[a.category] ?? a.category, askedBy: a.askedBy, status: a.grades ? (a.blind ? 2 : 1) : 0 },
            cells: {
              question: (
                <Link href={`/grading/${a.attemptId}${q}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                  {a.question}
                </Link>
              ),
              type: <Chip tone={CATEGORY_TONES[a.category]}>{CATEGORY_LABELS[a.category]}</Chip>,
              askedBy: a.askedBy ?? "—",
              status: a.grades ? (
                a.blind ? <Chip tone="people">Graded blind</Chip> : <Chip tone="product">Graded after seeing the AI</Chip>
              ) : a.reviewed ? (
                <Chip>Reviewed, not blind</Chip>
              ) : (
                <Chip>Not graded</Chip>
              ),
            },
          }))}
        />
      ) : null}
      {answers.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line-2 p-8 text-center text-sm text-muted">No answers yet. Import a transcript and review its questions; your answers land here.</p>
      ) : null}
    </>
  );
}
