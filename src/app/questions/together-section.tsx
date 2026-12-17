import { CircleAlert, ExternalLink, Share2, Unlink, X } from "lucide-react";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { Chip } from "@/components/ui";
import { interviewHref } from "@/lib/links";
import type { TogetherGroup, TogetherSuggestion } from "@/lib/services/asked-together";
import { acceptTogetherAction, dismissTogetherAction, unlinkAskedTogetherAction } from "./together-actions";

/** Small text buttons inside the hint, so it stays a line or two in the table. */
const HINT_BUTTON = "inline-flex items-center gap-1 font-bold text-accent-text hover:underline";

const dateLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Answers a question shares with others asked with it: saved under another question of one of its groups. */
export function sharedAnswerCount(questionId: string, groups: readonly TogetherGroup[] | undefined): number {
  return (groups ?? []).reduce((n, g) => n + g.answers.filter((a) => a.questionId !== questionId).length, 0);
}

/** The teal "Asked together with N others" chip, one per interview. */
export function TogetherChips({ questionId, groups }: { questionId: string; groups: readonly TogetherGroup[] | undefined }) {
  if (!groups?.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {groups.map((g) => {
        const others = g.questions.filter((q) => q.id !== questionId);
        return (
          <span key={g.id} title={`Asked together with: ${others.map((q) => q.text).join(" / ")}`}>
            <Chip tone="process">
              <Share2 className="mr-1 inline size-3" aria-hidden />
              Asked together with {others.length === 1 ? "1 other" : `${others.length} others`} · {g.label}
            </Chip>
          </span>
        );
      })}
    </div>
  );
}

/** The amber "Possibly asked together" hint, with Link and Not together. */
export function TogetherHint({ suggestion, back }: { suggestion: TogetherSuggestion; back: string }) {
  return (
    <div className="mt-1.5 rounded-md border border-product/40 bg-product-soft px-2.5 py-1.5 text-[13px]">
      <div className="flex items-start gap-1.5 text-product">
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          <strong>Possibly asked together</strong> with “{suggestion.withText}” · {suggestion.label}. This one has no answer of its own; that one does.
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 pl-5">
        <form action={acceptTogetherAction.bind(null, suggestion.sourceId, suggestion.withSourceId, back)}>
          <button type="submit" title="Link the two as asked together, so the answer shows on both" className={HINT_BUTTON}>
            <Share2 className="size-3.5" aria-hidden />
            Link as asked together
          </button>
        </form>
        <form action={dismissTogetherAction.bind(null, suggestion.sourceId, back)}>
          <button type="submit" title="They were not asked together: stop suggesting this" className={HINT_BUTTON}>
            <X className="size-3.5" aria-hidden />
            Not together
          </button>
        </form>
      </div>
    </div>
  );
}

/**
 * The Answers fold-out's "Asked together" part: for each interview the
 * question was asked together with others in, the questions in the order asked
 * and the answer given to them, saved under whichever question it came with.
 */
export function TogetherAnswers({ questionId, groups, back }: { questionId: string; groups: readonly TogetherGroup[] | undefined; back: string }) {
  if (!groups?.length) return null;
  return (
    <section className="min-w-0 rounded-lg border border-line bg-surface p-4 xl:col-span-2">
      {groups.map((g) => (
        <div key={g.id} className="space-y-2 [&+&]:mt-4 [&+&]:border-t [&+&]:border-line [&+&]:pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
              <Share2 className="size-4" aria-hidden />
              Shared answer
            </h4>
            <span className="text-muted">
              · you answered these together in{" "}
              {g.roleId && g.roundId ? (
                <Link href={interviewHref(g.roleId, g.roundId)} className="font-semibold text-accent-text hover:underline">
                  {g.label}
                </Link>
              ) : (
                g.label
              )}
            </span>
            <form action={unlinkAskedTogetherAction.bind(null, questionId, g.id, back)} className="ml-auto">
              <SubmitButton title="Take this question out of the group; the answer stays with the question it is saved under" icon={<Unlink aria-hidden />} variant="ghost" pending="Unlinking…">
                Unlink this question
              </SubmitButton>
            </form>
          </div>
          <p className="text-[13px] text-muted">This answer covered:</p>
          <ol className="list-inside list-decimal space-y-0.5 text-[13px]">
            {g.questions.map((q) => (
              <li key={q.id} className={q.id === questionId ? "font-semibold text-accent-text" : "text-text"}>
                {q.text}
                {q.id === questionId ? <span className="font-normal text-muted"> · this question</span> : null}
                {g.answers.some((a) => a.questionId === q.id) ? <span className="font-normal text-muted"> · the answer is saved under this one</span> : null}
              </li>
            ))}
          </ol>
          {g.answers.length ? (
            <ul className="space-y-2">
              {g.answers.map((a) => (
                <li key={a.attemptId} className="rounded-r-lg border-l-4 border-accent bg-surface-2 p-3">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Chip tone="people">Interview</Chip>
                    <span>{dateLabel(a.createdAt)}</span>
                    {a.score !== null ? <span className="font-semibold text-ink">Score {a.score}</span> : null}
                    <Link href={`/practice/attempts/${a.attemptId}`} className="ml-auto inline-flex items-center gap-1 font-semibold text-accent-text hover:underline" title="Open this answer with its feedback, on the question it is saved under">
                      <ExternalLink className="size-3.5" aria-hidden />
                      Open
                    </Link>
                  </div>
                  <p className="max-h-72 overflow-y-auto text-sm leading-relaxed whitespace-pre-line text-ink">{a.text}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">No answer from that interview was saved under any of these questions.</p>
          )}
        </div>
      ))}
    </section>
  );
}
