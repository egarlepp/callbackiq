import Link from "next/link";
import { ArrowLeft, CheckCheck, RotateCcw, Save, SkipForward } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { clearScoreReviewAction, saveScoreReviewAction } from "../../../actions";
import { ReviewKeys } from "./review-keys";
import { CleanupCard } from "./cleanup-card";
import { DeliveryFactsPanel, HighlightedAnswer } from "@/components/delivery-facts";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, buttonClass, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { getRubricById, type Rubric } from "@/lib/rubrics";
import { isCalibrated } from "@/lib/services/practice";
import { getWordLists } from "@/lib/services/settings";
import { factsView } from "@/lib/text/delivery-facts";
import { changedKeys, listReviewable, MAX_REVIEW_NOTE_CHARS, nextToReview } from "@/lib/services/score-review";

/** The rubric the score was made under, or null when it is no longer installed. */
function installedRubric(id: string, version: number): Rubric | null {
  try {
    return getRubricById(rubrics(), id, version);
  } catch {
    return null;
  }
}

export default async function ReviewScorePage({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<{ error?: string; method?: string; clean?: string }>;
}) {
  const { attemptId } = await params;
  const { error, method, clean } = await searchParams;
  const methodology = METHODOLOGIES.find((m) => m === method) ?? DEFAULT_METHODOLOGY;
  const q = methodology === DEFAULT_METHODOLOGY ? "" : `?method=${methodology}`;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const list = listReviewable(db, methodology);
  const item = list.find((a) => a.attemptId === attemptId);
  if (!item) {
    // Old links may name a methodology this answer was never scored in: send them to the one it was.
    const other = METHODOLOGIES.filter((m) => m !== methodology).find((m) => listReviewable(db, m).some((a) => a.attemptId === attemptId));
    if (other) redirect(other === DEFAULT_METHODOLOGY ? `/grading/review/${attemptId}` : `/grading/review/${attemptId}?method=${other}`);
    notFound();
  }
  const rubric = installedRubric(item.rubric.id, item.rubric.version);
  const dimensionOf = new Map(rubric?.dimensions.map((d) => [d.key, d]) ?? []);
  const calibrated = isCalibrated(db, { methodology, rubricId: item.rubric.id, rubricVersion: item.rubric.version, model: item.model });
  const skipTo = nextToReview(list, attemptId);
  const changed = new Set(item.review ? changedKeys(item.review) : []);
  const facts = factsView(item.answer, item, rubric?.target ?? null, getWordLists(db));
  const save = saveScoreReviewAction.bind(null, attemptId, methodology);

  return (
    <>
      <ReviewKeys agreeId="review-agree" saveId="review-save" />
      <PageHeader title={item.question} eyebrow="Review Claude's score">
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={CATEGORY_TONES[item.category]}>{CATEGORY_LABELS[item.category]}</Chip>
          {item.origin === "interview" ? [item.askedBy, item.source].filter(Boolean).join(" · ") || "From an interview" : "From practice"}
        </span>
      </PageHeader>
      <p className="mb-4 text-sm text-muted">
        Scored with <span className="font-semibold text-ink">{METHODOLOGY_LABELS[methodology]}</span>. Each answer is reviewed in the
        methodology Claude scored it in; Score all uses Classic.
      </p>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {item.review ? (
        <Banner tone="ok">
          You reviewed this answer{changed.size ? ` and changed ${changed.size} ${changed.size === 1 ? "score" : "scores"}` : " and agreed with Claude"}. Saving again replaces your review.
        </Banner>
      ) : null}
      {item.context ? (
        <section className="mb-4 text-sm text-muted">
          <span className="font-bold text-ink">Just before the question:</span> {item.context}
        </section>
      ) : null}
      <HighlightedAnswer segments={facts.facts.segments} />
      <DeliveryFactsPanel view={facts} />
      <CleanupCard db={db} attemptId={attemptId} answer={item.answer} reviewMethodology={methodology} clean={clean} />

      <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-4">
        <span className="text-sm text-muted">Claude&apos;s overall score</span>
        <span className="text-2xl font-bold text-ink">{item.overallScore === null ? "—" : `${Math.round(item.overallScore)}/100`}</span>
        {calibrated ? <Chip tone="people">Calibrated</Chip> : <Chip tone="product">Uncalibrated</Chip>}
        <span className="ml-auto text-xs text-muted">
          {METHODOLOGY_LABELS[methodology]} · {item.rubric.id} v{item.rubric.version}
          {item.model ? ` · ${item.model}` : ""}
        </span>
      </div>

      <form action={save} className="space-y-4">
        <p className="text-sm text-muted">
          Each score starts on Claude&apos;s. Change any you disagree with and, if you like, say why: notes show where a rubric
          needs work. Press <kbd className="rounded border border-line-2 px-1">A</kbd> to agree with everything and move on,{" "}
          <kbd className="rounded border border-line-2 px-1">S</kbd> to save.
        </p>
        {item.dimensions.map((d) => {
          const dim = dimensionOf.get(d.key);
          const current = item.review?.scores[d.key] ?? d.score;
          return (
            <fieldset key={d.key} className="rounded-xl border border-line bg-surface p-5">
              <legend className="px-1 text-sm font-bold text-ink">
                {dim?.name ?? d.key}
                {changed.has(d.key) ? <span className="ml-2 font-normal text-muted">(you changed this)</span> : null}
              </legend>
              <div className="mb-3 rounded-lg border border-dashed border-line-2 px-4 py-3 text-sm">
                <span className="font-bold text-ink">Claude: {d.score}</span>
                {d.rationale ? <span className="text-text"> · {d.rationale}</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold text-muted">Your score</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <label
                    key={n}
                    title={dim && (n === 1 || n === 3 || n === 5) ? dim.anchors[String(n) as "1" | "3" | "5"] : undefined}
                    className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line-2 px-3 py-1.5 text-sm font-semibold has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
                  >
                    <input type="radio" className="sr-only" name={`dim_${d.key}`} value={n} defaultChecked={current === n} />
                    {n}
                  </label>
                ))}
              </div>
              {dim ? (
                <details className="mt-3 text-xs text-muted">
                  <summary className="cursor-pointer font-semibold">What a 1, 3 and 5 look like</summary>
                  <dl className="mt-2 grid gap-1">
                    {(["1", "3", "5"] as const).map((k) => (
                      <div key={k} className="flex gap-2">
                        <dt className="w-3 font-bold text-ink">{k}</dt>
                        <dd>{dim.anchors[k]}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ) : null}
              <label className="mt-3 block text-xs font-semibold text-muted">
                Why (optional)
                <textarea
                  name={`note_${d.key}`}
                  rows={2}
                  maxLength={MAX_REVIEW_NOTE_CHARS}
                  defaultValue={item.review?.notes[d.key] ?? ""}
                  className="mt-1 block w-full rounded-md border border-line-2 bg-surface px-3 py-2 text-sm font-normal text-text"
                  placeholder="Only if you changed the score, or the reason is off"
                />
              </label>
            </fieldset>
          );
        })}
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton id="review-save" title="Save your scores and notes, then open the next answer waiting" icon={<Save />} pending="Saving…">
            Save and next
          </SubmitButton>
          {skipTo ? (
            <ButtonLink title="Leave this answer for now and open the next one waiting" href={`/grading/review/${skipTo.attemptId}${q}`} variant="ghost" icon={<SkipForward />}>
              Skip
            </ButtonLink>
          ) : null}
          <Link title="Return to the list of scored answers" href={`/grading/review${q}`} className={buttonClass("ghost")}>
            <ArrowLeft />
            Back to the list
          </Link>
        </div>
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <form action={save}>
          <SubmitButton id="review-agree" variant="secondary" title="Keep Claude's score on every dimension and open the next answer waiting" icon={<CheckCheck />} pending="Saving…">
            Agree with all and next
          </SubmitButton>
        </form>
        {item.review ? (
          <form action={clearScoreReviewAction.bind(null, attemptId, methodology)}>
            <SubmitButton variant="ghost" title="Remove your review so this answer waits again" icon={<RotateCcw />} pending="Clearing…">
              Clear my review
            </SubmitButton>
          </form>
        ) : null}
      </div>
    </>
  );
}
