import Link from "next/link";
import { ArrowLeft, ArrowRight, Mic, RotateCcw, Square } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { endSessionAction, retryAction } from "../../actions";
import { SaveToLibrary } from "@/app/library/save-to-library";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, type CitedSentence } from "@/lib/db/schema";
import { getRubricById, type Rubric } from "@/lib/rubrics";
import { getAttemptView } from "@/lib/services/practice";

const PART_LABELS: Record<string, string> = { headline: "Headline", how: "How", proof: "Proof", handoff: "Hand-off" };

function scoreTone(n: number): string {
  if (n >= 75) return "text-people";
  if (n >= 50) return "text-product";
  return "text-danger";
}

function findRubric(id: string | null, version: number | null): Rubric | null {
  if (!id || version === null) return null;
  try {
    return getRubricById(rubrics(), id, version);
  } catch {
    return null;
  }
}

export default async function AttemptResultPage({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<{ error?: string; suggestion?: string }>;
}) {
  const { attemptId } = await params;
  const { error, suggestion } = await searchParams;
  const ctx = await requireUnlocked();
  const view = getAttemptView(ctx.database.db, attemptId);
  if (!view) notFound();
  const { attempt, question, session } = view;
  const isMock = session.mode === "mock";
  if (attempt.status !== "scored") redirect(isMock ? `/mock/${session.id}` : `/practice/${session.id}`);
  const methodology = attempt.methodology ?? DEFAULT_METHODOLOGY;
  const rubric = findRubric(attempt.rubricId, attempt.rubricVersion);
  const dimNames = new Map(rubric?.dimensions.map((d) => [d.key, d.name]) ?? []);
  const overall = attempt.overallScore ?? 0;
  const previous = view.history.find((h) => h.methodology === methodology && h.createdAt < attempt.createdAt);
  const sentences = attempt.improvedAnswer ?? [];
  const gaps = sentences.filter((s) => s.gap).length;
  const open = !session.endedAt;

  return (
    <>
      <PageHeader title={question.text} eyebrow="Feedback">
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={CATEGORY_TONES[question.category]}>{CATEGORY_LABELS[question.category]}</Chip>
          <Chip>{METHODOLOGY_LABELS[methodology]}</Chip>
          {attempt.attemptNo > 1 ? <span>attempt {attempt.attemptNo}</span> : null}
        </span>
      </PageHeader>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {suggestion ? (
        <Banner tone="error">The score was saved, but the suggested answer could not be written: {friendlyError(suggestion)}</Banner>
      ) : null}

      <section className="mb-8 flex flex-wrap items-center gap-6 rounded-xl border border-line bg-surface p-6">
        <div>
          <p className={`text-5xl font-extrabold ${scoreTone(overall)}`}>{overall}</p>
          <p className="text-xs text-muted">out of 100</p>
        </div>
        <div className="text-sm">
          {previous?.overallScore != null ? (
            <p>
              {overall - previous.overallScore >= 0 ? "+" : ""}
              {overall - previous.overallScore} on your last {METHODOLOGY_LABELS[methodology]} attempt
            </p>
          ) : null}
          <p className="text-muted">
            Rubric {attempt.rubricId} v{attempt.rubricVersion}
            {attempt.scoredModel ? ` · ${attempt.scoredModel}` : ""}
          </p>
          {view.calibrated ? (
            <p className="font-semibold text-people">Calibrated against your own grades.</p>
          ) : (
            <p className="mt-2 inline-block rounded-md border border-product/40 bg-product-soft px-2.5 py-1 text-xs text-ink" title="No agreement check has passed for this methodology, rubric version and model.">
              Uncalibrated: the scorer has not been checked against your grades for this method yet. Treat the number as a guide.{" "}
              <Link href={methodology === DEFAULT_METHODOLOGY ? "/grading" : `/grading?method=${methodology}`} className="underline">
                Run the check
              </Link>
            </p>
          )}
        </div>
      </section>

      <Delivery attempt={attempt} rubric={rubric} />

      <section className="mb-8 rounded-xl border border-line bg-surface p-5">
        <h2 className="mb-3 text-lg font-bold text-ink">Rubric</h2>
        <table className="w-full text-sm">
          <tbody>
            {(attempt.dimensionScores ?? []).map((d) => (
              <tr key={d.key} className="border-t border-line align-top">
                <td className="w-48 py-2.5 pr-4 font-bold text-ink">{dimNames.get(d.key) ?? d.key}</td>
                <td className="w-16 py-2.5 pr-4 font-semibold whitespace-nowrap text-accent-text">{d.score} / 5</td>
                <td className="py-2.5 text-text">{d.rationale}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mb-8 grid gap-4 sm:grid-cols-3">
        {(
          [
            ["Good", attempt.good, "border-t-people"],
            ["Bad", attempt.bad, "border-t-product"],
            ["Ugly", attempt.ugly, "border-t-danger"],
          ] as const
        ).map(([label, items, border]) => (
          <div key={label} className={`rounded-xl border border-t-4 border-line bg-surface p-4 text-sm ${border}`}>
            <h3 className="mb-2 font-bold text-ink">{label}</h3>
            {items?.length ? (
              <ul className="list-disc space-y-1 pl-4">
                {items.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">Nothing here.</p>
            )}
          </div>
        ))}
      </section>

      <section className="mb-8 rounded-xl border border-line bg-surface p-5">
        <h2 className="mb-1 text-lg font-bold text-ink">Suggested answer</h2>
        <p className="mb-3 text-sm text-muted">
          Every claim cites a fact you verified on your <Link href="/profile" className="font-semibold text-accent-text underline">profile</Link>. Anything without
          one is marked as a gap{gaps ? ` (${gaps} here)` : ""}: fill it with something true, or leave it out.
        </p>
        {sentences.length ? (
          <SuggestedAnswer sentences={sentences} facts={view.citedFacts} showParts={methodology === "demo"} />
        ) : (
          <p className="text-sm text-muted">No suggested answer for this attempt.</p>
        )}
        {sentences.length ? <SaveToLibrary attemptId={attempt.id} /> : null}
      </section>

      <details className="mb-8 rounded-xl border border-line bg-surface p-5">
        <summary className="cursor-pointer text-sm font-bold text-ink">Your answer as scored</summary>
        <p className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-2 p-4 text-sm leading-relaxed text-text">{attempt.transcript}</p>
        {attempt.transcriber ? <p className="mt-1 text-xs text-muted">Transcript: {attempt.transcriber}{attempt.transcriptSource === "edited" ? ", edited by you" : ""}</p> : null}
      </details>

      {isMock ? (
        <ButtonLink title="Return to the mock interview's debrief" href={`/mock/${session.id}`} variant="secondary" icon={<ArrowLeft />}>
          Back to the mock interview debrief
        </ButtonLink>
      ) : open ? (
        <div className="flex flex-wrap items-center gap-4">
          <ButtonLink title="Go to the next question in this session" href={`/practice/${session.id}`} icon={<ArrowRight />}>
            Next question
          </ButtonLink>
          <form action={retryAction.bind(null, session.id, attempt.id)}>
            <SubmitButton title="Answer this question again" variant="secondary" icon={<RotateCcw />} pending="Opening…">
              Try this one again
            </SubmitButton>
          </form>
          <form action={endSessionAction.bind(null, session.id)}>
            <SubmitButton title="End this practice session" variant="ghost" icon={<Square />} pending="Ending…">
              End session
            </SubmitButton>
          </form>
        </div>
      ) : (
        <ButtonLink title="Return to Practice out loud" href="/practice" variant="secondary" icon={<Mic />}>
          Back to practice
        </ButtonLink>
      )}
    </>
  );
}

function Delivery({
  attempt,
  rubric,
}: {
  attempt: { durationSeconds: number | null; wordsPerMinute: number | null; fillerCount: number | null; longPauses: number | null };
  rubric: Rubric | null;
}) {
  if (attempt.durationSeconds === null && attempt.wordsPerMinute === null) return null;
  const t = rubric?.target;
  const fpm = attempt.fillerCount !== null && attempt.durationSeconds ? attempt.fillerCount / (attempt.durationSeconds / 60) : null;
  const rows: { label: string; value: string; target: string | null; ok: boolean | null }[] = [
    {
      label: "Length",
      value: attempt.durationSeconds !== null ? `${Math.round(attempt.durationSeconds)} s` : "–",
      target: t ? `${t.durationSeconds.min}–${t.durationSeconds.max} s` : null,
      ok: t && attempt.durationSeconds !== null ? attempt.durationSeconds >= t.durationSeconds.min && attempt.durationSeconds <= t.durationSeconds.max : null,
    },
    {
      label: "Pace",
      value: attempt.wordsPerMinute !== null ? `${Math.round(attempt.wordsPerMinute)} words/min` : "–",
      target: t ? `${t.wordsPerMinute.min}–${t.wordsPerMinute.max}` : null,
      ok: t && attempt.wordsPerMinute !== null ? attempt.wordsPerMinute >= t.wordsPerMinute.min && attempt.wordsPerMinute <= t.wordsPerMinute.max : null,
    },
    {
      label: "Fillers",
      value: fpm !== null ? `${fpm.toFixed(1)} per min (${attempt.fillerCount})` : "not counted",
      target: t ? `at most ${t.maxFillersPerMinute} per min` : null,
      ok: t && fpm !== null ? fpm <= t.maxFillersPerMinute : null,
    },
  ];
  if (attempt.longPauses !== null) rows.push({ label: "Pauses over 2 s", value: String(attempt.longPauses), target: null, ok: null });
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-lg font-bold text-ink">Delivery</h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {rows.map((r) => (
          <div key={r.label} className="rounded-xl border border-line bg-surface p-4">
            <dt className="text-xs font-bold tracking-wide text-muted uppercase">{r.label}</dt>
            <dd className={`mt-1 text-base font-bold ${r.ok === false ? "text-product" : "text-ink"}`}>{r.value}</dd>
            {r.target ? <dd className="text-xs text-muted">target {r.target}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}

function SuggestedAnswer({
  sentences,
  facts,
  showParts,
}: {
  sentences: CitedSentence[];
  facts: Map<string, { text: string; verified: boolean }>;
  showParts: boolean;
}) {
  const order = [...new Set(sentences.flatMap((s) => s.factIds))];
  const num = (id: string) => order.indexOf(id) + 1;
  return (
    <>
      <ol className="space-y-2 text-sm leading-relaxed">
        {sentences.map((s, i) => {
          const missing = s.factIds.filter((id) => !facts.get(id)?.verified);
          const gap = s.gap ?? (missing.length ? "A fact this cites was deleted or unverified since." : null);
          return (
            <li key={i} className={gap ? "rounded-md border border-dashed border-product px-2 py-1" : ""}>
              {showParts && s.part ? <span className="mr-2 text-xs font-bold tracking-wide text-accent-text uppercase">{PART_LABELS[s.part]}</span> : null}
              <span className={s.framing ? "text-muted" : "text-text"}>{s.text}</span>
              {s.factIds.map((id) => (
                <sup key={id} className="ml-0.5 text-xs font-bold text-accent-text" title={facts.get(id)?.text ?? "Fact no longer exists"}>
                  [{num(id)}]
                </sup>
              ))}
              {gap ? <span className="ml-2 text-xs font-semibold text-product">Gap: {gap}</span> : null}
            </li>
          );
        })}
      </ol>
      {order.length ? (
        <ol className="mt-4 space-y-1 border-t border-line pt-3 text-xs text-muted">
          {order.map((id) => (
            <li key={id}>
              [{num(id)}] {facts.get(id)?.text ?? "This fact was deleted."}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}
