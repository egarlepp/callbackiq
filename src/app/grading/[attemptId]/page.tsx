import Link from "next/link";
import { ArrowLeft, ArrowRight, Save } from "lucide-react";
import { notFound } from "next/navigation";
import { nextGradeAction, saveGradeAction } from "../../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_HINTS, MethodologyToggle, PageHeader } from "@/components/ui";
import { friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { getGradable, MIN_GRADED_DIMENSIONS } from "@/lib/services/grading";

export default async function GradeAnswerPage({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<{ error?: string; method?: string; saved?: string }>;
}) {
  const { attemptId } = await params;
  const { error, method, saved } = await searchParams;
  const methodology = METHODOLOGIES.find((m) => m === method) ?? DEFAULT_METHODOLOGY;
  const ctx = await requireUnlocked();
  const item = getGradable(ctx.database.db, rubrics(), attemptId, methodology);
  if (!item) notFound();
  // After a grade is saved, show it beside Claude's. A regrade from here no longer counts as blind.
  const reveal = saved === "1" && item.grades !== null && item.modelScores !== null;

  return (
    <>
      <PageHeader title={item.question} eyebrow={item.reviewed ? "Grade this answer (you reviewed Claude's score, so this won't count blind)" : "Grade this answer blind"}>
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={CATEGORY_TONES[item.category]}>{CATEGORY_LABELS[item.category]}</Chip>
          {[item.askedBy, item.source].filter(Boolean).join(" · ")}
        </span>
      </PageHeader>
      <MethodologyToggle
        current={methodology}
        hrefFor={(m) => (m === DEFAULT_METHODOLOGY ? `/grading/${attemptId}` : `/grading/${attemptId}?method=${m}`)}
      />
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {item.context ? (
        <section className="mb-4 text-sm text-muted">
          <span className="font-bold text-ink">Just before the question:</span> {item.context}
        </section>
      ) : null}
      <section className="mb-8 whitespace-pre-wrap rounded-xl border-l-4 border-accent bg-surface p-5 text-sm leading-relaxed text-text">{item.answer}</section>

      {reveal ? (
        <section className="mb-8 rounded-xl border border-line bg-surface p-5">
          <h2 className="text-lg font-bold text-ink">Saved. Here is how Claude scored it</h2>
          <p className="mt-1 text-sm text-muted">
            {item.blind
              ? "Your grade was made blind, so it counts in the scorer check."
              : "You had seen Claude's score before this grade, so it doesn't count in the scorer check."}{" "}
            Within one point is an agreement.
          </p>
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1 font-semibold">Dimension</th>
                <th className="py-1 font-semibold">You</th>
                <th className="py-1 font-semibold">Claude</th>
                <th className="py-1 font-semibold">Gap</th>
              </tr>
            </thead>
            <tbody>
              {item.rubric.dimensions.map((d) => {
                  const you = item.grades?.[d.key];
                  if (you === undefined) return null;
                  const claude = item.modelScores?.[d.key];
                  const gap = claude === undefined ? null : claude - you;
                  return (
                    <tr key={d.key} className="border-t border-line">
                      <td className="py-1.5 font-semibold text-ink">{d.name}</td>
                      <td className="py-1.5">{you}</td>
                      <td className="py-1.5">{claude ?? "—"}</td>
                      <td className="py-1.5">
                        {gap === null ? "—" : Math.abs(gap) <= 1 ? <Chip tone="people">{gap === 0 ? "Same" : `${gap > 0 ? "+" : ""}${gap}`}</Chip> : <Chip tone="danger">{`${gap > 0 ? "+" : ""}${gap}`}</Chip>}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          <form action={nextGradeAction.bind(null, attemptId, methodology)} className="mt-4">
            <SubmitButton title="Open the next answer that has no grade from you" icon={<ArrowRight />} pending="Opening…">
              Grade the next answer
            </SubmitButton>
          </form>
        </section>
      ) : null}

      <form action={saveGradeAction.bind(null, attemptId, methodology)} className="space-y-6">
        <p className="text-sm text-muted">
          Grading against {item.rubric.id} v{item.rubric.version}: {METHODOLOGY_HINTS[methodology]} Grade at least{" "}
          {MIN_GRADED_DIMENSIONS} dimensions; leave the rest blank. The descriptions show what a 1, 3 and 5 look like.
        </p>
        {item.rubric.dimensions.map((d) => (
          <fieldset key={d.key} className="rounded-xl border border-line bg-surface p-5">
            <legend className="px-1 text-sm font-bold text-ink">{d.name}</legend>
            <div className="flex flex-wrap gap-3">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line-2 px-3 py-1.5 text-sm font-semibold has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent">
                  <input type="radio" className="sr-only" name={`dim_${d.key}`} value={n} defaultChecked={item.grades?.[d.key] === n} />
                  {n}
                </label>
              ))}
              <label className="flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted">
                <input type="radio" name={`dim_${d.key}`} value="" defaultChecked={item.grades?.[d.key] === undefined} />
                Skip
              </label>
            </div>
            <dl className="mt-3 grid gap-1 text-xs text-muted">
              {(["1", "3", "5"] as const).map((k) => (
                <div key={k} className="flex gap-2">
                  <dt className="w-3 font-bold text-ink">{k}</dt>
                  <dd>{d.anchors[k]}</dd>
                </div>
              ))}
            </dl>
          </fieldset>
        ))}
        <div className="flex items-center gap-4">
          <SubmitButton title="Save your grade and open the next ungraded answer" icon={<Save />} pending="Saving…">Save and grade the next one</SubmitButton>
          <Link title="Return to the list of answers to grade" href={methodology === DEFAULT_METHODOLOGY ? "/grading" : `/grading?method=${methodology}`} className={buttonClass("ghost")}>
            <ArrowLeft />
            Back to the list
          </Link>
        </div>
      </form>
    </>
  );
}
