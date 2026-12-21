import type { ReactNode } from "react";
import { BookmarkPlus, ExternalLink, MessageSquareText, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { CitedAnswer, LIBRARY_STATUS_LABELS } from "@/components/cited-answer";
import { buttonClass, Chip } from "@/components/ui";
import { modelLabel } from "@/lib/ai/pricing";
import type { MyAnswer, MyAnswerKind, QuestionAnswers } from "@/lib/services/bank-answers";
import { deleteAiAnswerAction, saveAiAnswerAction } from "./actions";

const KIND_LABELS: Record<MyAnswerKind, string> = { interview: "Interview", practice: "Practice", mock: "Mock interview", flashcard: "Flashcard drill", written: "Written" };
const METHOD_LABELS = { classic: "Classic STAR", demo: "Outcome first" } as const;
/** Own answers listed per question before "and N more". */
const SHOW_MINE = 4;

const dateLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** The one-line summary of a question's answers, for the Answers column. */
export function AnswerCounts({ answers, shared = 0 }: { answers: QuestionAnswers; /** Answers given to it with other questions, saved under one of those. */ shared?: number }) {
  const { mine, best, ai } = answers;
  if (!mine.length && !best.length && !ai.length && !shared) return <span className="text-muted">None yet</span>;
  const verified = best.some((b) => b.status === "verified");
  const gapTotal = ai.reduce((n, a) => n + a.gaps, 0);
  return (
    <ul className="min-w-28 space-y-1 text-[13px] whitespace-nowrap">
      {mine.length ? <li className="font-semibold text-ink">{mine.length} by you</li> : null}
      {shared ? <li className="font-semibold text-process" title="Answered together with other questions; saved under one of them">{shared} shared</li> : null}
      {best.length ? <li className={verified ? "font-semibold text-people" : "text-text"}>Best: {verified ? "verified" : "draft"}</li> : null}
      {ai.length ? (
        <li className="text-process">
          AI answer
          {gapTotal ? (
            <span className="text-product">
              {" "}
              · {gapTotal} {gapTotal === 1 ? "gap" : "gaps"}
            </span>
          ) : null}
        </li>
      ) : null}
    </ul>
  );
}

function OwnAnswer({ a }: { a: MyAnswer }) {
  return (
    <li className="rounded-lg border border-line bg-surface-2 p-3">
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
        <Chip tone={a.kind === "interview" ? "people" : undefined}>{KIND_LABELS[a.kind]}</Chip>
        {a.sourceTitle && a.sourceDocId ? (
          <Link href={`/sources/${a.sourceDocId}`} className="font-semibold text-accent-text hover:underline">
            {a.sourceTitle}
          </Link>
        ) : null}
        <span>{dateLabel(a.createdAt)}</span>
        {a.score !== null ? <span className="font-semibold text-ink">Score {a.score}</span> : null}
        {a.kind === "written" ? null : (
          <Link href={`/practice/attempts/${a.attemptId}`} className="ml-auto inline-flex items-center gap-1 font-semibold text-accent-text hover:underline" title="Open this answer with its feedback">
            <ExternalLink className="size-3.5" aria-hidden />
            Open
          </Link>
        )}
      </div>
      <p className="max-h-72 overflow-y-auto text-sm leading-relaxed whitespace-pre-line text-ink">{a.text}</p>
    </li>
  );
}

/** The label of a question's Answers toggle, such as "Answers (2 yours, AI)". */
export function answersLabel({ mine, best, ai }: QuestionAnswers, shared = 0): string {
  const parts = [mine.length ? `${mine.length} yours` : null, shared ? `${shared} shared` : null, best.length ? "best" : null, ai.length ? "AI" : null].filter(Boolean);
  return parts.length ? `Answers (${parts.join(", ")})` : "Answers: none yet";
}

/**
 * Everything the user and Claude have answered for one bank question: the
 * user's own answers (interview transcripts and practice), their best answer
 * from the library and Claude's AI answer, with gaps outlined.
 */
export function AnswersPanel({
  answers,
  facts,
  back,
  together,
  stacked = false,
}: {
  /** One column (the detail panel is narrow), instead of yours beside best and AI on wide screens. */
  stacked?: boolean;
  /** The "Asked together" part, shown across the top when the question has any. */
  together?: ReactNode;
  answers: QuestionAnswers;
  facts: ReadonlyMap<string, { text: string; verified: boolean }>;
  back: string;
}) {
  const { mine, best, ai } = answers;
  return (
    <div className="text-xs">
      {/* Full table width on desktop: your answers on the left, your best answer and the AI answer on the right. */}
      {together ? <div className="mb-3">{together}</div> : null}
      <div className={`grid gap-4 rounded-lg border border-line bg-surface p-4 ${stacked ? "" : "xl:grid-cols-2"}`}>
        <section className="min-w-0">
          <h4 className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink">
            <MessageSquareText className="size-4" aria-hidden />
            Your answers
          </h4>
          {mine.length ? (
            <ul className="space-y-2">
              {mine.slice(0, SHOW_MINE).map((a) => (
                <OwnAnswer key={a.attemptId} a={a} />
              ))}
              {mine.length > SHOW_MINE ? <li className="text-muted">and {mine.length - SHOW_MINE} older, on the Progress page</li> : null}
            </ul>
          ) : (
            <p className="text-muted">None yet. Answers come from interview transcripts you import, from Practice, and from Add a question.</p>
          )}
        </section>

        <div className="min-w-0 space-y-4">
        {best.length ? (
          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink">
              <BookmarkPlus className="size-4" aria-hidden />
              My best answer
            </h4>
            <ul className="space-y-2">
              {best.map((b) => (
                <li key={b.id} className="rounded-lg border border-line bg-surface-2 p-3">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-muted">
                    <Chip tone={b.status === "verified" ? "people" : undefined}>{LIBRARY_STATUS_LABELS[b.status]}</Chip>
                    <span>{METHOD_LABELS[b.methodology]}</span>
                    {b.origin === "ai" ? <span>from an AI answer</span> : null}
                    {b.gaps ? <span className="text-product">{b.gaps} {b.gaps === 1 ? "gap" : "gaps"}</span> : null}
                    <Link href={`/library/${b.id}`} className="ml-auto inline-flex items-center gap-1 font-semibold text-accent-text hover:underline" title="Open in My best answers to edit or verify">
                      <ExternalLink className="size-3.5" aria-hidden />
                      Open
                    </Link>
                  </div>
                  <p className="text-sm leading-relaxed text-ink">{b.text}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section>
          <h4 className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink">
            <Sparkles className="size-4" aria-hidden />
            AI answer
          </h4>
          {ai.length ? (
            <ul className="space-y-2">
              {ai.map((a) => {
                const verifiedBest = best.find((b) => b.methodology === a.methodology && b.status === "verified");
                return (
                  <li key={a.id} className="rounded-lg border border-process/40 bg-surface-2 p-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-muted">
                      <Chip tone="process">AI · {METHOD_LABELS[a.methodology]}</Chip>
                      {a.gaps ? <Chip tone="product">{a.gaps} {a.gaps === 1 ? "gap" : "gaps"} to fill</Chip> : <Chip tone="people">No gaps</Chip>}
                      <span>
                        {dateLabel(a.updatedAt)}
                        {a.model ? ` · ${modelLabel(a.model)}` : ""} · from {a.factCount} verified {a.factCount === 1 ? "fact" : "facts"}
                        {a.basedOnMine ? " and your own answer" : ""}
                      </span>
                    </div>
                    <CitedAnswer sentences={a.answer} facts={facts} showParts={a.methodology === "demo"} />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {verifiedBest ? (
                        <span className="text-muted">You have a verified best answer for this. Open it to compare before replacing it.</span>
                      ) : (
                        <form action={saveAiAnswerAction.bind(null, a.id, back)}>
                          <button type="submit" title="Copy this AI answer into My best answers as a draft, then check and verify it there" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                            <BookmarkPlus aria-hidden />
                            {best.some((b) => b.methodology === a.methodology) ? "Replace my draft best answer" : "Save to My best answers"}
                          </button>
                        </form>
                      )}
                      <form action={deleteAiAnswerAction.bind(null, a.id, back)}>
                        <button type="submit" title="Delete this AI answer. Your own answers and best answer stay." className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}>
                          <Trash2 aria-hidden />
                          Delete
                        </button>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted">None yet. Tick this question and press AI answers above the table.</p>
          )}
        </section>
        </div>
      </div>
    </div>
  );
}
