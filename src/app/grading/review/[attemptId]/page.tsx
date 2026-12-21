import Link from "next/link";
import { ArrowLeft, CheckCheck, Gauge, MessageSquareText, RotateCcw, Save, SkipForward, SlidersHorizontal } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { clearScoreReviewAction, saveScoreReviewAction } from "../../../actions";
import { ReviewKeys } from "./review-keys";
import { CleanupResult, CleanupStart } from "./cleanup-card";
import { DeliveryFactsPanel, HighlightedAnswer } from "@/components/delivery-facts";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, buttonClass, CATEGORY_LABELS, CATEGORY_TONES, Chip, CollapsibleCard, HoverInfo, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { FACTS_SOURCE_LABELS } from "@/lib/text/delivery-facts";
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
      <CollapsibleCard
        open
        className="mb-6"
        icon={<Gauge />}
        title="Score and delivery"
        summary={`Claude ${item.overallScore === null ? "—" : `${Math.round(item.overallScore)}/100`} · ${calibrated ? "calibrated" : "uncalibrated"} · ${Object.values(facts.flags).filter(Boolean).length} delivery ${Object.values(facts.flags).filter(Boolean).length === 1 ? "flag" : "flags"}`}
      >
        <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="relative flex flex-col gap-3 rounded-xl bg-navy p-5 text-on-brand">
            <span className="text-xs font-bold tracking-wide text-on-brand-muted uppercase">Claude&apos;s overall score</span>
            <span className="text-5xl font-extrabold leading-none">
              {item.overallScore === null ? "—" : Math.round(item.overallScore)}
              <span className="text-xl font-bold text-on-brand-muted">/100</span>
            </span>
            <span>{calibrated ? <Chip tone="people">Calibrated</Chip> : <Chip tone="product">Uncalibrated</Chip>}</span>
            <ul className="space-y-1.5 text-sm">
              {item.dimensions.map((d) => (
                <li key={d.key} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-on-brand-muted">{dimensionOf.get(d.key)?.name ?? d.key}</span>
                  <span className="flex gap-0.5" aria-hidden>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span key={n} className={`h-2 w-3 rounded-sm ${n <= (item.review?.scores[d.key] ?? d.score) ? "bg-teal" : "bg-navy-line"}`} />
                    ))}
                  </span>
                  <span className="w-3 text-right font-bold">{item.review?.scores[d.key] ?? d.score}</span>
                </li>
              ))}
            </ul>
            <span className="mt-auto text-xs text-on-brand-muted">
              {METHODOLOGY_LABELS[methodology]} · {item.rubric.id} v{item.rubric.version}
              {item.model ? ` · ${item.model}` : ""}
            </span>
          </div>
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-ink">Delivery facts</h3>
              <span className="text-xs text-muted">Counted on this computer from the text. Nothing is sent for this.</span>
              <span className="ml-auto" title={FACTS_SOURCE_LABELS[facts.source].long}>
                <Chip tone={facts.source === "measured" ? "people" : "product"}>{FACTS_SOURCE_LABELS[facts.source].long}</Chip>
              </span>
            </div>
            <DeliveryFactsPanel view={facts} bare />
          </div>
        </div>
      </CollapsibleCard>

      <div className="mb-6 grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex flex-col gap-6 lg:sticky lg:top-28">
        <CollapsibleCard open icon={<MessageSquareText />} title="Your answer" summary={`${facts.facts.words} words`}>
          {item.context ? (
            <p className="mb-3 rounded-lg bg-surface-2 px-3 py-2 text-sm text-muted">
              <span className="font-bold text-ink">Just before the question:</span> {item.context}
            </p>
          ) : null}
          <div className="max-h-[40vh] overflow-y-auto pr-1">
            <HighlightedAnswer segments={facts.facts.segments} bare />
          </div>
        </CollapsibleCard>
        <CleanupStart db={db} attemptId={attemptId} answer={item.answer} reviewMethodology={methodology} clean={clean} />
        </div>
        <CollapsibleCard open icon={<SlidersHorizontal />} title="Your scores" summary={item.review ? (changed.size ? `You changed ${changed.size}` : "You agreed") : "Waiting for your review"}>
      <form action={save} className="space-y-2.5">
        <p className="text-sm text-muted">
          Each score starts on Claude&apos;s. Change any you disagree with and, if you like, say why: notes show where a rubric
          needs work. Hover a dimension's name to see what a 1, 3 and 5 look like. Press <kbd className="rounded border border-line-2 px-1">A</kbd> to agree with everything and move on,{" "}
          <kbd className="rounded border border-line-2 px-1">S</kbd> to save.
        </p>
        {item.dimensions.map((d) => {
          const dim = dimensionOf.get(d.key);
          const current = item.review?.scores[d.key] ?? d.score;
          return (
            <fieldset key={d.key} className="rounded-lg border border-line bg-surface px-3 py-2.5">
              <legend className="sr-only">{dim?.name ?? d.key}</legend>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="flex min-w-0 flex-1 basis-48 items-center gap-1.5 text-sm font-bold text-ink">
                  {dim ? (
                    <HoverInfo text={(["1", "3", "5"] as const).map((k) => `${k}: ${dim.anchors[k]}`).join("\n")}>
                      <span className="cursor-help underline decoration-dotted decoration-line-2 underline-offset-4">{dim.name}</span>
                    </HoverInfo>
                  ) : (
                    d.key
                  )}
                  {changed.has(d.key) ? <Chip tone="product">You changed this</Chip> : null}
                </span>
                <span className="rounded-md border border-dashed border-line-2 px-2 py-1 text-xs font-bold text-ink" title="Claude's score for this dimension">
                  Claude {d.score}
                </span>
                <span className="flex gap-1" role="radiogroup" aria-label={`Your score for ${dim?.name ?? d.key}`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <label
                      key={n}
                      title={dim && (n === 1 || n === 3 || n === 5) ? dim.anchors[String(n) as "1" | "3" | "5"] : `Score ${n}`}
                      className="flex size-8 cursor-pointer items-center justify-center rounded-md border border-line-2 text-sm font-semibold has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
                    >
                      <input type="radio" className="sr-only" name={`dim_${d.key}`} value={n} defaultChecked={current === n} />
                      {n}
                    </label>
                  ))}
                </span>
              </div>
              {d.rationale ? <p className="mt-1.5 text-sm text-text">{d.rationale}</p> : null}
              <details className="mt-1.5 text-xs text-muted" open={Boolean(item.review?.notes[d.key])}>
                <summary className="cursor-pointer font-semibold" title="Say why, if you changed the score or the reason is off">
                  {item.review?.notes[d.key] ? "Your note" : "Add a note"}
                </summary>
                <textarea
                  name={`note_${d.key}`}
                  rows={2}
                  aria-label={`Why, for ${dim?.name ?? d.key} (optional)`}
                  maxLength={MAX_REVIEW_NOTE_CHARS}
                  defaultValue={item.review?.notes[d.key] ?? ""}
                  className="mt-1 block w-full rounded-md border border-line-2 bg-surface px-3 py-2 text-sm font-normal text-text"
                  placeholder="Only if you changed the score, or the reason is off"
                />
              </details>
            </fieldset>
          );
        })}
        <div className="flex flex-wrap items-center gap-3 pt-2">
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
        </CollapsibleCard>
      </div>

      <CleanupResult db={db} attemptId={attemptId} answer={item.answer} reviewMethodology={methodology} clean={clean} />
    </>
  );
}
