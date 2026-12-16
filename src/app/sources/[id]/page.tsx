import { ArrowRightLeft, GitCompareArrows, Link2Off, Save, Sparkles, Trash2, Undo2, UserPen, Users } from "lucide-react";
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
import { speakerNameChoices } from "@/lib/services/speakers";
import { clearSpeakersAction, labelSpeakersAction, manualSpeakersAction } from "./speaker-actions";
import { SpeakerEditor } from "./speaker-editor";
import { deleteSourceAction, moveSourceAction, unlinkSourceAction } from "./manage-actions";
import { JobInterviewPicker } from "@/components/job-interview-picker";
import { deletePreview, type DeletePreview } from "@/lib/services/source-delete";
import { importInterviewChoices } from "@/lib/services/interview-link";
import { jobOptions } from "@/lib/services/jobs";

/** The best match is pre-picked for merging, as before; the user can pick another or keep the question new. */
const MERGE_BY_DEFAULT = DUPLICATE_THRESHOLD;
export default async function SourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; moved?: string; unlinked?: string }>;
}) {
  const { id } = await params;
  const { error, saved, moved, unlinked } = await searchParams;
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
  const isTranscript = doc.kind === "transcript" && Boolean(doc.parsedText?.trim());
  const speakerNames = isTranscript ? speakerNameChoices(ctx.database.db, id) : [];
  const preview = deletePreview(ctx.database.db, id);
  const jobs = jobOptions(ctx.database.db);
  const interviewChoices = importInterviewChoices(ctx.database.db).interviews;
  const moveRounds = Object.fromEntries(
    Object.entries(interviewChoices).map(([roleId, list]) => [roleId, list.map((o) => ({ id: o.id, label: o.label }))]),
  );
  const roundName = doc.roundId && doc.roleId ? (interviewChoices[doc.roleId] ?? []).find((o) => o.id === doc.roundId)?.label : null;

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
      {moved ? <Banner tone="ok">Moved. Questions from this import moved with it; the old interview&apos;s debrief and notes stay where they were.</Banner> : null}
      {unlinked ? <Banner tone="ok">Unlinked. It stays here in Sources, and its questions stay in your bank.</Banner> : null}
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

      {isTranscript ? (
        <section id="speakers" className="mt-10 scroll-mt-24" aria-labelledby="speakers-title">
          <h2 id="speakers-title" className="text-lg font-extrabold text-ink">
            Who said what
          </h2>
          {doc.speakers ? (
            <>
              <p className="mt-1 mb-4 text-sm text-muted">
                {doc.speakers.labeledBy === "claude" ? "Claude labelled the speakers. " : null}
                Click a name to change it, for that part only or for everything that person said. The words are exactly as imported.
              </p>
              <SpeakerEditor
                key={doc.speakers.parts.map((p) => p.speaker).join(",") + doc.speakers.speakers.map((s) => s.name).join(",")}
                docId={id}
                speakers={doc.speakers.speakers}
                parts={doc.speakers.parts}
                names={speakerNames}
              />
              <div className="mt-4 flex flex-wrap gap-3">
                {hasKey ? (
                  <form action={labelSpeakersAction.bind(null, id)}>
                    <SubmitButton variant="secondary" title="Claude labels the speakers again from the text as imported, replacing these names (uses your API key)" icon={<Sparkles />} pending="Starting…">
                      Label again with Claude
                    </SubmitButton>
                  </form>
                ) : null}
                <form action={clearSpeakersAction.bind(null, id)}>
                  <SubmitButton variant="ghost" title="Take the speaker names off and put back the text as it was imported" icon={<Undo2 />} pending="Undoing…">
                    Undo speaker labels
                  </SubmitButton>
                </form>
              </div>
            </>
          ) : (
            <>
              <p className="mt-1 mb-4 text-sm text-muted">
                This transcript has no speaker names. Claude can work out who said what from the text and the interview&apos;s panel, or you can name each part yourself.
                Either way the words stay exactly as imported{doc.status === "pending" ? ", and extraction tells questions from answers more easily" : ""}.
              </p>
              <div className="flex flex-wrap gap-3">
                <form action={labelSpeakersAction.bind(null, id)}>
                  <SubmitButton title="Claude labels who said what (sends the transcript and the panel's names, uses your API key)" disabled={!hasKey} icon={<Users />} pending="Starting…">
                    Label speakers with Claude
                  </SubmitButton>
                </form>
                <form action={manualSpeakersAction.bind(null, id)}>
                  <SubmitButton variant="secondary" title="Split the transcript into short parts so you can name each speaker yourself" icon={<UserPen />} pending="Opening…">
                    Name speakers yourself
                  </SubmitButton>
                </form>
              </div>
              <details className="mt-6 text-sm">
                <summary className="cursor-pointer font-semibold text-accent-text">Source text</summary>
                <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-line bg-surface p-4 text-xs whitespace-pre-wrap">{doc.parsedText}</pre>
              </details>
            </>
          )}
        </section>
      ) : (
        <details className="mt-10 text-sm">
          <summary className="cursor-pointer font-semibold text-accent-text">Source text</summary>
          <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-line bg-surface p-4 text-xs whitespace-pre-wrap">{doc.parsedText}</pre>
        </details>
      )}

      <section id="manage" className="mt-10 scroll-mt-24 rounded-xl border border-line bg-surface p-5 text-sm" aria-labelledby="manage-title">
        <h2 id="manage-title" className="text-lg font-extrabold text-ink">
          Manage this import
        </h2>
        <p className="mt-1 text-muted">
          {doc.roleId && row.role
            ? `Linked to ${[row.company, row.role].filter(Boolean).join(" · ")}${roundName ? `, ${roundName}` : ", not to one of its interviews"}.`
            : "Not linked to a job."}
        </p>
        <form action={moveSourceAction.bind(null, id)} className="mt-4 grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
          <JobInterviewPicker
            jobs={jobs}
            rounds={moveRounds}
            jobLabel={doc.roleId ? "Move to a job" : "Link to a job"}
            emptyLabel="Pick a job"
            noInterviewLabel="The job as a whole"
            pickLabel="And interview"
          />
          <SubmitButton variant="secondary" title="Tie this import, and the questions from it, to the job and interview picked" icon={<ArrowRightLeft />} pending="Moving…">
            {doc.roleId ? "Move" : "Link"}
          </SubmitButton>
        </form>
        <div className="mt-4 flex flex-wrap gap-3">
          {doc.roleId ? (
            <form action={unlinkSourceAction.bind(null, id)}>
              <SubmitButton variant="ghost" title="Take this import off its job and interview; it stays in Sources and its questions stay in your bank" icon={<Link2Off />} pending="Unlinking…">
                Unlink from the job
              </SubmitButton>
            </form>
          ) : null}
        </div>
        <details className="mt-4 rounded-lg border border-line-2 p-4">
          <summary className="cursor-pointer font-semibold text-danger">Delete this import…</summary>
          <form action={deleteSourceAction.bind(null, id)} className="mt-3 space-y-3">
            <p>
              Deleting removes the import and its encrypted file{doc.format === "audio" ? " (the recording)" : ""}. An interview&apos;s debrief and
              thank-you notes, and your practice answers, are never touched. Choose what happens to what came from it:
            </p>
            <DeleteChoices preview={preview} />
            <div className="flex flex-wrap gap-3">
              <SubmitButton variant="danger" name="scope" value="import" title="Delete the import and its file; questions and answers from it stay in your bank" icon={<Trash2 />} pending="Deleting…">
                Delete the import only
              </SubmitButton>
              <SubmitButton
                variant="danger"
                name="scope"
                value="everything"
                title="Delete the import and everything listed that came only from it; this can't be undone"
                icon={<Trash2 />}
                pending="Deleting…"
              >
                Delete it and what came only from it
              </SubmitButton>
            </div>
          </form>
        </details>
      </section>
    </>
  );
}

/** What each delete choice does with what came from the import. */
function DeleteChoices({ preview }: { preview: DeletePreview }) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const lines = [
    preview.questions ? plural(preview.questions, "question that came only from it", "questions that came only from it") : null,
    preview.interviewAnswers ? plural(preview.interviewAnswers, "answer you gave in the interview, read from it", "answers you gave in the interview, read from it") : null,
    preview.libraryAnswers ? plural(preview.libraryAnswers, "library answer seeded from it", "library answers seeded from it") : null,
    preview.lessons ? plural(preview.lessons, "lesson", "lessons") : null,
    preview.unverifiedFacts ? plural(preview.unverifiedFacts, "unverified profile fact", "unverified profile facts") : null,
  ].filter((l): l is string => l !== null);
  return (
    <ul className="space-y-1.5">
      <li>
        <span className="font-semibold text-ink">The import only:</span> everything that came from it stays and simply no longer points at it.
      </li>
      <li>
        <span className="font-semibold text-ink">It and what came only from it:</span>{" "}
        {lines.length ? `also deletes ${lines.join(", ")}.` : "nothing else came only from it, so this is the same as the import only."}
        {preview.keptQuestions
          ? ` ${plural(preview.keptQuestions, "question stays", "questions stay")}, because you practiced or answered it, or it came from somewhere else too.`
          : ""}
      </li>
      {preview.jobsUsingIt ? (
        <li className="text-muted">
          {plural(preview.jobsUsingIt, "job uses", "jobs use")} it as a job description or CV and will just lose the link.
        </li>
      ) : null}
    </ul>
  );
}
