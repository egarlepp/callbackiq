import { BookmarkPlus, GitCompareArrows, Link2, Sparkles } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { linkImportedAnswersAction, runAnswerImportAction, saveAnswerImportAction } from "../../actions";
import { CitedAnswer } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { Banner, CATEGORY_LABELS, Chip, METHODOLOGY_HINTS, METHODOLOGY_LABELS, PageHeader } from "@/components/ui";
import { aiLastRun, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES, QUESTION_CATEGORIES } from "@/lib/db/schema";
import { getAnswerImport, linkableAnswers } from "@/lib/services/library";
import { listFacts } from "@/lib/services/profile";
import { normalizeText, similarityLabel } from "@/lib/services/similar";

/** A similar bank question at least this alike is picked for the user by default; they can change it. */
const LIKELY_SAME = 0.8;

type Search = {
  error?: string;
  saved?: string;
  skipped?: string;
  facts?: string;
  lessons?: string;
  upgrades?: string;
  linkedAnswers?: string;
  linkedSentences?: string;
};
const plural = (n: string | undefined, one: string, many: string) => `${n ?? "0"} ${n === "1" ? one : many}`;

const select = "rounded-md border border-line-2 bg-field px-3 py-2 text-sm text-ink";

export default async function AnswerImportReviewPage({ params, searchParams }: { params: Promise<{ docId: string }>; searchParams: Promise<Search> }) {
  const { docId } = await params;
  const sp = await searchParams;
  const { error } = sp;
  const ctx = await requireUnlocked();
  const review = getAnswerImport(ctx.database.db, docId);
  if (!review) notFound();
  const { doc, items, methodology } = review;
  const facts = new Map([...review.citedFacts].map(([id, text]) => [id, { text, verified: true }]));
  const hasKey = (await claudeStatus()).ready;

  return (
    <>
      <PageHeader title={doc.title} crumbs={[{ label: "Seed from a document", href: "/library/import" }]}>
        <Link href="/library/import" className="font-semibold text-accent-text underline">All documents</Link>
      </PageHeader>
      {error ? <Banner tone="error">{error}</Banner> : null}

      {doc.status === "reviewed" && sp.saved ? (
        <Banner tone="ok">
          Added {plural(sp.saved, "draft answer", "draft answers")}
          {sp.skipped && sp.skipped !== "0" ? ` (${sp.skipped} skipped: a verified answer was already there)` : ""}
          {sp.facts && sp.facts !== "0" ? `, ${plural(sp.facts, "proof point", "proof points")} as unverified facts` : ""}
          {sp.lessons && sp.lessons !== "0" ? `, ${plural(sp.lessons, "lesson", "lessons")}` : ""}
          {sp.upgrades && sp.upgrades !== "0" ? `, ${plural(sp.upgrades, "answer upgrade", "answer upgrades")}` : ""}.
        </Banner>
      ) : null}
      {sp.linkedAnswers ? (
        <Banner tone="ok">
          Linked {plural(sp.linkedSentences, "sentence", "sentences")} in {plural(sp.linkedAnswers, "answer", "answers")} to your verified facts.
        </Banner>
      ) : null}

      {doc.status === "reviewed" ? (
        <div className="max-w-3xl space-y-4 text-sm">
          <p>
            These answers are in your <Link href="/library" className="font-semibold text-accent-text underline">library</Link> as drafts.
          </p>
          {(() => {
            const open = linkableAnswers(ctx.database.db, doc.id).length;
            const verified = listFacts(ctx.database.db, { verified: true }).length;
            const unverified = listFacts(ctx.database.db, { verified: false }).length;
            if (!open) return <p className="text-muted">Every claim in these answers is linked to a fact or already edited.</p>;
            return (
              <form action={linkImportedAnswersAction.bind(null, doc.id)} className="space-y-3 rounded-xl border border-line bg-surface p-5">
                <h2 className="flex items-center gap-2 font-bold text-ink">
                  <Link2 className="size-4" aria-hidden />
                  Link these answers to your verified facts
                </h2>
                <p className="text-muted">
                  {open} answer{open === 1 ? " has" : "s have"} claims with no fact behind them. Claude reads each sentence and picks the verified
                  facts that back it, numbers included. It never changes your wording, and anything it can&apos;t back stays a gap. Sends these
                  answers and your {verified} verified fact{verified === 1 ? "" : "s"} to the Claude API, about {Math.ceil(open / 8)} small
                  request{Math.ceil(open / 8) === 1 ? "" : "s"}.
                </p>
                {unverified ? (
                  <p className="text-product">
                    {unverified} fact{unverified === 1 ? " is" : "s are"} still unverified.{" "}
                    <Link href="/profile" className="font-semibold underline">Verify them on your Profile</Link> first, so they can be linked.
                  </p>
                ) : null}
                <SubmitButton
                  lastRun={aiLastRun(`link-facts:${doc.id}`)}
                  title="Link the answers to your verified facts"
                  icon={<Link2 />}
                  pending="Linking…"
                  disabled={!hasKey || verified === 0}
                >
                  Link my facts
                </SubmitButton>
                {!hasKey ? <p className="text-xs text-muted">Add a Claude API key in Settings first.</p> : null}
              </form>
            );
          })()}
        </div>
      ) : null}

      {doc.status === "pending" || doc.status === "failed" ? (
        <form action={runAnswerImportAction.bind(null, doc.id)} className="max-w-2xl space-y-4">
          {doc.status === "failed" ? <Banner tone="error">The last attempt failed ({doc.errorCode}). Try again.</Banner> : null}
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-bold text-ink">Which methodology are these answers written for?</legend>
            {METHODOLOGIES.map((m) => (
              <label key={m} className="flex items-start gap-2 text-sm">
                <input type="radio" name="methodology" value={m} defaultChecked={m === DEFAULT_METHODOLOGY} className="mt-1" />
                <span>
                  <span className="font-bold text-ink">{METHODOLOGY_LABELS[m]}</span>
                  <span className="block text-muted">{METHODOLOGY_HINTS[m]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-xs text-muted">
            Sends the document, your verified facts and your bank&apos;s question wording to the Claude API. A long document can take a
            couple of minutes.{!hasKey ? " Add a Claude API key in Settings first." : ""}
          </p>
          <SubmitButton
            lastRun={aiLastRun(`extract-answers:${doc.id}`)}
            title="Claude pulls the answers out of this document (uses your API key)"
            icon={<Sparkles />}
            pending="Reading the answers…"
            disabled={!hasKey}
          >
            Pull out the answers
          </SubmitButton>
        </form>
      ) : null}

      {doc.status === "parsed" && methodology ? (
        items.length === 0 ? (
          <p className="text-sm">No prepared answers were found in this document.</p>
        ) : (
          <form action={saveAnswerImportAction.bind(null, doc.id, items.length)} className="space-y-6">
            {review.reader === "playbook" ? (
              <p className="text-sm text-muted">
                {items.length} questions found in your playbook, read on this computer. {items.filter((i) => i.demoAnswer?.length).length} also
                have an outcome-first version, saved as the {METHODOLOGY_LABELS.demo} answer. Untick any you don&apos;t want. Each answer goes
                into your library as a draft. Nothing is linked to a verified fact yet, so every claim shows as a gap until you link one in
                the library. Themes, rounds and coaching notes are kept with each question and can be filtered on the Question bank.
              </p>
            ) : (
              <p className="text-sm text-muted">
                {items.length} answers found, for {METHODOLOGY_LABELS[methodology]}. Untick any you don&apos;t want. Each one goes into your
                library as a draft; gaps are claims with no verified fact behind them.
              </p>
            )}
            {items.map((item) => (
              <fieldset key={item.index} className="rounded-xl border border-line bg-surface p-5">
                <legend className="sr-only">Answer {item.index + 1}</legend>
                <label className="mb-3 flex items-start gap-2">
                  <input type="checkbox" name={`a${item.index}_include`} defaultChecked className="mt-1" />
                  <span className="font-bold text-ink">{item.question}</span>
                </label>
                <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                  {item.matchedQuestion ? (
                    <select name={`a${item.index}_target`} defaultValue="matched" className={select} aria-label="Which question">
                      <option value="matched">Same as bank question: {item.matchedQuestion.text.slice(0, 80)}</option>
                      <option value="new">Add as a new question</option>
                    </select>
                  ) : item.similarQuestions.length ? (
                    <select
                      name={`a${item.index}_target`}
                      defaultValue={(item.similarQuestions[0]?.score ?? 0) >= LIKELY_SAME ? `similar:${item.similarQuestions[0]?.id}` : "new"}
                      className={`${select} border-product`}
                      aria-label="Which question"
                    >
                      {item.similarQuestions.map((q) => (
                        <option key={q.id} value={`similar:${q.id}`}>
                          File under similar bank question ({similarityLabel(q.score)}): {q.text.slice(0, 80)}
                        </option>
                      ))}
                      <option value="new">Add as a new question</option>
                    </select>
                  ) : (
                    <span className="text-muted">New question for your bank</span>
                  )}
                  <select name={`a${item.index}_category`} defaultValue={item.category} className={select} aria-label="Category">
                    {QUESTION_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                    ))}
                  </select>
                  {item.gaps ? <span className="text-product">{item.gaps} gap{item.gaps === 1 ? "" : "s"}</span> : null}
                </div>
                {item.theme || item.askedIn.length ? (
                  <div className="mb-3 flex flex-wrap gap-2 text-xs">
                    {item.theme ? <Chip>{item.theme}</Chip> : null}
                    {item.askedIn.map((r) => (
                      <Chip key={r} tone="process">{r}</Chip>
                    ))}
                  </div>
                ) : null}
                {!item.matchedQuestion && item.similarQuestions.length ? (
                  <div className="mb-3 rounded-lg border border-product/50 bg-product/5 p-3 text-sm">
                    <p className="flex items-center gap-2 font-semibold text-ink">
                      <GitCompareArrows className="size-4 shrink-0" aria-hidden />
                      Similar to {item.similarQuestions.length === 1 ? "a question" : `${item.similarQuestions.length} questions`} already in your bank
                    </p>
                    <ul className="mt-1 list-disc pl-6 text-muted">
                      {item.similarQuestions.map((q) => (
                        <li key={q.id}>
                          “{q.text}” <span className="text-xs">({similarityLabel(q.score)})</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-muted">Pick one above to file this answer under it, or keep it as a new question.</p>
                  </div>
                ) : null}
                {item.existing === "verified" || item.existingDemo === "verified" ? (
                  <label className="mb-3 flex items-center gap-2 text-sm text-product">
                    <input type="checkbox" name={`a${item.index}_replace`} />
                    You already have a verified answer for this question. Tick to replace it; otherwise it is kept.
                  </label>
                ) : item.existing === "draft" ? (
                  <p className="mb-3 text-sm text-muted">Replaces the draft already in your library.</p>
                ) : null}
                {item.demoAnswer?.length ? (
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div>
                      <h3 className="mb-2 text-xs font-extrabold tracking-widest text-muted uppercase">{METHODOLOGY_LABELS[methodology]}</h3>
                      <CitedAnswer sentences={item.answer} facts={facts} showParts={methodology === "demo"} />
                    </div>
                    <div>
                      <h3 className="mb-2 text-xs font-extrabold tracking-widest text-muted uppercase">{METHODOLOGY_LABELS.demo}</h3>
                      <CitedAnswer sentences={item.demoAnswer} facts={facts} showParts />
                    </div>
                  </div>
                ) : (
                  <CitedAnswer sentences={item.answer} facts={facts} showParts={methodology === "demo"} />
                )}
                {item.tip ? (
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
                    {item.tip.split("\n").map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                ) : null}
              </fieldset>
            ))}
            {review.reader === "playbook" ? <input type="hidden" name="playbook" value="1" /> : null}
            {review.reader === "playbook" && items.some((i) => i.existing || i.existingDemo) ? (
              <label className="flex items-start gap-2 rounded-xl border border-line bg-surface p-4 text-sm">
                <input type="checkbox" name="skip_answers" className="mt-1" />
                <span>
                  <span className="font-bold text-ink">Keep my library answers as they are</span>
                  <span className="block text-muted">Tick to skip every answer above and only add what you pick below.</span>
                </span>
              </label>
            ) : null}
            {review.extras && (review.extras.proof.length || review.extras.lessons.length || review.extras.upgrades.length) ? (
              <section className="space-y-4">
                <h2 className="text-lg font-bold text-ink">Also in this playbook</h2>
                {review.extras.proof.length ? (
                  <fieldset className="rounded-xl border border-line bg-surface p-5 text-sm">
                    <legend className="sr-only">Proof points</legend>
                    <input type="hidden" name="proof_count" value={review.extras.proof.length} />
                    <h3 className="mb-1 font-bold text-ink">Proof points, added to your Profile as unverified facts</h3>
                    <p className="mb-3 text-muted">
                      Untick any you don&apos;t want. Ones already in your profile word for word are skipped. Ones like a fact you have are added
                      but held on your Profile until you choose: keep yours, take the new wording, or keep both.
                    </p>
                    <ul className="space-y-2">
                      {review.extras.proof.map((p, i) => (
                        <li key={i}>
                          {p.match?.level === "same" ? (
                            <span className="flex items-start gap-2 text-muted">
                              <input type="checkbox" disabled className="mt-1" aria-label="Already in your profile" />
                              <span>
                                <span className="line-through">
                                  <span className="font-semibold">{p.label}</span>: {p.text}
                                </span>{" "}
                                Already in your profile word for word.
                              </span>
                            </span>
                          ) : (
                            <label className="flex items-start gap-2">
                              <input type="checkbox" name={`proof_${i}`} defaultChecked className="mt-1" />
                              <span>
                                <span className="font-semibold">{p.label}</span>: {p.text}
                                {p.match ? (
                                  <span className="mt-1 flex items-start gap-1.5 text-product">
                                    <GitCompareArrows className="mt-0.5 size-4 shrink-0" aria-hidden />
                                    <span>
                                      Like your {p.match.verified ? "verified" : "unverified"} fact “{p.match.text}” ({similarityLabel(p.match.score)}).
                                    </span>
                                  </span>
                                ) : null}
                              </span>
                            </label>
                          )}
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                ) : null}
                {review.extras.upgrades.length ? (
                  <fieldset className="rounded-xl border border-line bg-surface p-5 text-sm">
                    <legend className="sr-only">Answer upgrades</legend>
                    <input type="hidden" name="upgrade_count" value={review.extras.upgrades.length} />
                    <h3 className="mb-1 font-bold text-ink">Answer upgrades, attached to their questions</h3>
                    <p className="mb-3 text-muted">
                      Shown in Practice and Drill: what happened last time and the stronger answer. One with no matching question is added as a new
                      question. A question holds one upgrade, so attaching replaces the one it has.
                    </p>
                    <ul className="space-y-2">
                      {review.extras.upgrades.map((u, i) => {
                        const unchanged = u.existingUpgrade !== null && normalizeText(u.existingUpgrade) === normalizeText(u.stronger);
                        return (
                          <li key={i}>
                            <label className="flex items-start gap-2">
                              <input type="checkbox" name={`upgrade_${i}`} defaultChecked={!unchanged} className="mt-1" />
                              <span>
                                <span className="font-semibold text-ink">{u.question}</span>{" "}
                                <span className="text-muted">→ {u.attachesTo ? `attaches to "${u.attachesTo}"` : "new question"}</span>
                                {u.existingUpgrade ? (
                                  <span className="mt-1 flex items-start gap-1.5 text-product">
                                    <GitCompareArrows className="mt-0.5 size-4 shrink-0" aria-hidden />
                                    <span>
                                      {unchanged
                                        ? "This question already has this upgrade."
                                        : `Replaces the upgrade it has now: “${u.existingUpgrade.slice(0, 240)}${u.existingUpgrade.length > 240 ? "…" : ""}”`}
                                    </span>
                                  </span>
                                ) : null}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ) : null}
                {review.extras.lessons.length ? (
                  <fieldset className="rounded-xl border border-line bg-surface p-5 text-sm">
                    <legend className="sr-only">Lessons learned</legend>
                    <input type="hidden" name="lesson_count" value={review.extras.lessons.length} />
                    <h3 className="mb-1 font-bold text-ink">Lessons learned, shown on every job page</h3>
                    <p className="mb-3 text-muted">Where a lesson is like one you have, choose what happens to it.</p>
                    <ul className="space-y-3">
                      {review.extras.lessons.map((l, i) =>
                        l.match ? (
                          <li key={i} className="rounded-lg border border-product/50 bg-product/5 p-3">
                            <p>
                              <span className="font-semibold">{l.title}</span> {l.text}
                            </p>
                            <p className="mt-1 flex items-start gap-1.5 text-product">
                              <GitCompareArrows className="mt-0.5 size-4 shrink-0" aria-hidden />
                              <span>
                                {l.match.level === "same" ? "Same headline as your lesson" : `Like your lesson (${similarityLabel(l.match.score)})`} “
                                {l.match.title}” {l.match.text}
                              </span>
                            </p>
                            <div className="mt-2 flex flex-wrap gap-4" role="radiogroup" aria-label={`What to do with "${l.title}"`}>
                              <label className="flex items-center gap-1.5">
                                <input type="radio" name={`lesson_${i}`} value="skip" defaultChecked />
                                Keep mine
                              </label>
                              <label className="flex items-center gap-1.5">
                                <input type="radio" name={`lesson_${i}`} value="replace" />
                                Use this one instead
                              </label>
                              <label className="flex items-center gap-1.5">
                                <input type="radio" name={`lesson_${i}`} value="add" />
                                Keep both
                              </label>
                            </div>
                          </li>
                        ) : (
                          <li key={i}>
                            <label className="flex items-start gap-2">
                              <input type="checkbox" name={`lesson_${i}`} value="add" defaultChecked className="mt-1" />
                              <span>
                                <span className="font-semibold">{l.title}</span> {l.text}
                              </span>
                            </label>
                          </li>
                        ),
                      )}
                    </ul>
                  </fieldset>
                ) : null}
              </section>
            ) : null}
            <SubmitButton title="Add the ticked answers to My best answers" icon={<BookmarkPlus />} pending="Saving…">Add to my library</SubmitButton>
          </form>
        )
      ) : null}
    </>
  );
}
