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
import { CALIBRATION_GATE, latestCalibration, listGradable, MIN_GRADED_ANSWERS } from "@/lib/services/grading";

const pct = (n: number) => `${Math.round(n * 100)}%`;

export default async function GradingPage({ searchParams }: { searchParams: Promise<{ error?: string; method?: string }> }) {
  const { error, method } = await searchParams;
  const methodology = METHODOLOGIES.find((m) => m === method) ?? DEFAULT_METHODOLOGY;
  const q = methodology === DEFAULT_METHODOLOGY ? "" : `?method=${methodology}`;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const answers = listGradable(db, methodology);
  const graded = answers.filter((a) => a.grades !== null);
  const run = latestCalibration(db, methodology);
  const nextUp = answers.find((a) => a.grades === null);
  const byId = new Map(answers.map((a) => [a.attemptId, a]));
  const hasKey = (await claudeStatus()).ready;

  return (
    <>
      <PageHeader title="Grade your answers" eyebrow="Calibration">
        Score your own answers from 1 to 5. Optionally, the app then scores the same answers and checks it lands within
        one point of you on at least {pct(CALIBRATION_GATE)} of them. Each method is graded and checked separately.
      </PageHeader>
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
          The agreement check needs a Claude API key.{" "}
          <Link href="/settings" className="font-bold underline">
            Add it in Settings
          </Link>
          .
        </Banner>
      ) : null}

      <section className="mb-10 flex flex-wrap items-center gap-4 rounded-xl border border-line bg-surface p-5">
        <p className="mr-auto text-sm text-text">
          {graded.length} of {answers.length} graded. Aim for about 15, at least {MIN_GRADED_ANSWERS}.
        </p>
        {nextUp ? (
          <ButtonLink title="Open the next answer that has no grade from you" href={`/grading/${nextUp.attemptId}${q}`} icon={<ClipboardCheck />}>
            Grade the next answer
          </ButtonLink>
        ) : null}
        <form action={calibrateAction.bind(null, methodology)}>
          <SubmitButton
            lastRun={aiLastRun(`calibrate:${methodology}`)}
            title="Scores your graded answers with Claude and compares them with your grades (uses your API key)"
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
          <SortableTable
            id="dims"
            caption="Agreement by dimension"
            wrapClassName={`mt-4 ${tableWrapClass}`}
            columns={[
              { key: "dim", label: "Dimension" },
              { key: "within", label: "Within ±1" },
              { key: "diff", label: "Scorer vs you" },
            ]}
            rows={Object.entries(run.perDimension).map(([key, d]) => ({
              key,
              sort: { dim: key, within: d.agreement, diff: d.meanDifference },
              cells: {
                dim: key,
                within: `${pct(d.agreement)} (${d.count})`,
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
            sort: { question: a.question, type: CATEGORY_LABELS[a.category] ?? a.category, askedBy: a.askedBy, status: a.grades ? 1 : 0 },
            cells: {
              question: (
                <Link href={`/grading/${a.attemptId}${q}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                  {a.question}
                </Link>
              ),
              type: <Chip tone={CATEGORY_TONES[a.category]}>{CATEGORY_LABELS[a.category]}</Chip>,
              askedBy: a.askedBy ?? "—",
              status: a.grades ? <Chip tone="people">Graded</Chip> : <Chip>Not graded</Chip>,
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
