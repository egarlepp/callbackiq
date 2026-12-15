import { GitCompareArrows, Save, Sparkles } from "lucide-react";
import { backToJobLabel, jobCrumbs } from "@/lib/links";
import Link from "next/link";
import { notFound } from "next/navigation";
import { extractAction, saveReviewAction } from "../../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, CATEGORY_LABELS, Chip, inputClass, PageHeader, selectClass } from "@/components/ui";
import { claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { QUESTION_CATEGORIES } from "@/lib/db/schema";
import { DUPLICATE_THRESHOLD } from "@/lib/services/dedup";
import { prepareReview } from "@/lib/services/review";
import { similarityLabel } from "@/lib/services/similar";
import { getSource } from "@/lib/services/sources";
import { ExtractOptionsFields } from "@/components/extract-options-fields";
import { optionLabel, pickedOptions } from "@/lib/ingest/extract-options";


/** The best match is pre-picked for merging, as before; the user can pick another or keep the question new. */
const MERGE_BY_DEFAULT = DUPLICATE_THRESHOLD;
export default async function SourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { id } = await params;
  const { error, saved } = await searchParams;
  const ctx = await requireUnlocked();
  const row = getSource(ctx.database.db, id);
  if (!row) notFound();
  const { doc } = row;
  const review = doc.status === "parsed" ? prepareReview(ctx.database.db, id) : null;
  const hasKey = (await claudeStatus()).keySource !== null;
  const hasInterview = Boolean(doc.roundId);
  const picks = pickedOptions(doc.extractPlan);
  const interviewHref = doc.roleId && doc.roundId ? `/jobs/${doc.roleId}#round-${doc.roundId}` : null;
  const results = doc.extractPlan?.results ?? [];

  return (
    <>
      <PageHeader
        title={doc.title}
        crumbs={
          doc.roleId && row.role
            ? jobCrumbs({ id: doc.roleId, title: row.role, company: row.company, companyId: doc.companyId })
            : [{ label: "Imported sources", href: "/sources" }]
        }
      >
        {[row.company, row.role, doc.interviewDate, doc.interviewerHints.join(", ")].filter(Boolean).join(" · ")}
        {doc.roleId ? (
          <>
            {" "}
            <Link href={`/jobs/${doc.roleId}${doc.roundId ? `#round-${doc.roundId}` : ""}`} title="Return to the job page" className="font-semibold text-accent-text underline">
              {backToJobLabel(row.company)}
            </Link>
          </>
        ) : null}
      </PageHeader>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {saved ? (
        <Banner tone="ok">
          Saved to the <Link href="/questions" className="font-bold underline">question bank</Link>. Your answers are ready for{" "}
          <Link href="/grading" className="font-bold underline">grading</Link>.
          {doc.roundId && doc.roleId ? (
            <>
              {" "}
              <Link href={`/jobs/${doc.roleId}#round-${doc.roundId}`} className="font-bold underline">
                Back to the interview
              </Link>{" "}
              {picks.some((o) => o === "prepQuestions" || o === "bestAnswers")
                ? "to see what you ticked there as it's written."
                : "to draft best answers and prep questions."}
            </>
          ) : null}
        </Banner>
      ) : null}

      {results.length ? (
        <section className="mb-8 rounded-xl border border-line bg-surface p-5 text-sm" aria-label="Also done with this transcript">
          <h2 className="font-bold text-ink">Also done with this transcript</h2>
          <ul className="mt-2 space-y-1">
            {results.map((r) => (
              <li key={r.option}>
                <span className={r.ok ? "font-semibold text-ink" : "font-semibold text-product"}>
                  {optionLabel(r.option)}: {r.ok ? "done" : "didn't finish"}.
                </span>{" "}
                {r.code ? friendlyError(r.code) : r.detail}
              </li>
            ))}
          </ul>
          {interviewHref ? (
            <Link href={interviewHref} title="Open the interview these were made for" className="mt-2 inline-block font-semibold text-accent-text underline">
              See them on the interview
            </Link>
          ) : null}
        </section>
      ) : null}

      {doc.status === "pending" || doc.status === "failed" ? (
        <form action={extractAction.bind(null, id)} className="mb-8 space-y-4 rounded-xl border border-line bg-surface p-5">
          <p className="text-sm">
            Extraction sends this text to the Claude API to find each question you were asked and your answer to it. A
            long interview takes a few minutes.
          </p>
          <ExtractOptionsFields picked={picks} available={hasInterview} showCore />
          <SubmitButton title="Claude pulls the interview questions out of this source (uses your API key)" disabled={!hasKey} icon={<Sparkles />} pending="Extracting… this can take a few minutes">
            {doc.status === "failed" ? "Try extraction again" : "Extract questions"}
          </SubmitButton>
          {!hasKey ? (
            <p className="text-sm font-semibold text-product">
              Add your Claude API key in <Link href="/settings" className="underline">Settings</Link> first.
            </p>
          ) : null}
        </form>
      ) : null}

      {review ? (
        <form action={saveReviewAction.bind(null, id, review.length)} className="space-y-4">
          <p className="text-sm">
            <span className="font-bold text-ink">{review.length} questions found.</span> Untick anything you were not really asked and fix the wording. Where a
            question is like one already in your bank, choose to merge it into that one or keep it as a new question.
          </p>
          <ol className="space-y-4">
            {review.map(({ index, extracted, duplicate, similar }) => (
              <li key={index} className="rounded-xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm font-bold text-ink">
                    <input type="checkbox" name={`q${index}_include`} defaultChecked className="size-4 accent-[var(--accent)]" />
                    Keep #{index + 1}
                  </label>
                  {extracted.followUpOf !== null ? <Chip>Follow-up to #{extracted.followUpOf + 1}</Chip> : null}
                  <select name={`q${index}_category`} defaultValue={extracted.category} className={selectClass} aria-label="Category">
                    {QUESTION_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <input name={`q${index}_askedBy`} defaultValue={extracted.askedBy ?? ""} placeholder="Asked by" aria-label="Asked by" className={`${inputClass} !w-48`} />
                </div>
                <textarea name={`q${index}_text`} defaultValue={extracted.question} rows={2} className={`${inputClass} mt-3`} aria-label="Question" />
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer font-semibold text-accent-text">
                    As said, and your answer{extracted.answer ? "" : " (none found)"}
                  </summary>
                  <blockquote className="mt-2 border-l-2 border-accent pl-3 italic">{extracted.verbatim}</blockquote>
                  {extracted.answer ? <p className="mt-2 whitespace-pre-wrap">{extracted.answer}</p> : null}
                </details>
                {similar.length ? (
                  <div className="mt-3 rounded-lg border border-product/50 bg-product/5 p-3 text-sm">
                    <p className="flex items-center gap-2 font-semibold text-ink">
                      <GitCompareArrows className="size-4 shrink-0" aria-hidden />
                      Similar to {similar.length === 1 ? "a question" : `${similar.length} questions`} already in your bank
                    </p>
                    <select
                      name={`q${index}_mergeId`}
                      defaultValue={(duplicate?.score ?? 0) >= MERGE_BY_DEFAULT ? duplicate?.id : ""}
                      className={`${selectClass} mt-2 w-full`}
                      aria-label="Merge into an existing question"
                    >
                      {similar.map((q) => (
                        <option key={q.id} value={q.id}>
                          Merge into “{q.text.slice(0, 100)}” ({similarityLabel(q.score)})
                        </option>
                      ))}
                      <option value="">Keep as a new question</option>
                    </select>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
          {hasInterview ? (
            <div className="rounded-xl border border-line bg-surface p-5">
              <ExtractOptionsFields picked={picks} available show="review" legend="When you save, also" />
            </div>
          ) : null}
          <SubmitButton title="Save the ticked questions to your question bank" icon={<Save />} pending="Saving…">Save to question bank</SubmitButton>
        </form>
      ) : null}

      {doc.status === "reviewed" && !saved ? (
        <p className="text-sm">
          Reviewed. See it in the <Link href="/questions" className="underline">question bank</Link>.
        </p>
      ) : null}

      <details className="mt-10 text-sm">
        <summary className="cursor-pointer font-semibold text-accent-text">Source text</summary>
        <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-line bg-surface p-4 text-xs whitespace-pre-wrap">{doc.parsedText}</pre>
      </details>
    </>
  );
}
