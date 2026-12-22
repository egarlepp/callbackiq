import { BookOpen, FileText, FileUp, Lightbulb, ListPlus, Share2, Sparkles, Unlink } from "lucide-react";
import { aiLastRun } from "@/lib/app/server";
import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { acceptPrepQuestionsAction, attachRoundTranscriptAction, draftBestAnswersAction, prepQuestionsAction } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { BestAnswerPanel, bestPanelKey, type BestAnswerParams } from "@/components/best-answer-panel";
import { RowPanelToggle } from "@/components/row-panels";
import { LibraryStatusChip } from "@/components/cited-answer";
import type { LibraryEntryDetail } from "@/lib/services/library";
import { CATEGORY_LABELS, Chip, Field, inputClass, selectClass, tableBleedClass } from "@/components/ui";
import type { PrepQuestionSuggestion } from "@/lib/db/schema";
import type { RoundRecap } from "@/lib/services/round-prep";
import { linkAskedTogetherAction, unlinkAskedTogetherAction } from "../../questions/together-actions";

const STATUS_STEP: Record<string, string> = {
  pending: "Extract questions",
  failed: "Extraction failed: try again",
  parsed: "Review the questions",
  reviewed: "Reviewed",
};

const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`);

/**
 * One interview round's transcript and what came out of it: the questions
 * asked and by whom, your answers, best answers, and questions to prepare for
 * next. Every Claude step runs only when its button is pressed.
 */
export function RoundPanel({
  roleId,
  roundId,
  recap,
  prepQuestions,
  hasKey,
  isPast,
  best,
}: {
  roleId: string;
  roundId: string;
  recap: RoundRecap;
  prepQuestions: PrepQuestionSuggestion[] | null;
  hasKey: boolean;
  isPast: boolean;
  /** Best answers to open under their questions, and where their actions return. */
  best: {
    details: ReadonlyMap<string, LibraryEntryDetail>;
    verifiedFacts: readonly { id: string; type: string; text: string }[];
    here: string;
    params: BestAnswerParams;
  };
}) {
  const tableId = `rq${roundId.slice(0, 8)}`;
  const missingBest = recap.questions.filter((q) => !q.best && q.answer?.trim()).length;
  const togetherForm = `together-${roundId.slice(0, 8)}`;
  // The order each question was asked in (the recap lists them as the transcript did), and who was asked with whom.
  const order = new Map(recap.questions.map((q, i) => [q.questionId, i + 1]));
  const mates = (groupId: string | null, self: string) => (groupId ? recap.questions.filter((x) => x.askedTogetherId === groupId && x.questionId !== self) : []);
  return (
    <div className="space-y-4 rounded-lg border border-line bg-surface-2/50 p-4 text-sm">
      {recap.sources.length ? (
        <ul className="space-y-1.5">
          {recap.sources.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <FileText className="size-4 text-accent-text" aria-hidden />
              <Link href={`/sources/${s.id}`} className="font-bold text-ink hover:underline">
                {s.title}
              </Link>
              <span className="text-muted">· {s.kind === "notes" ? "notes" : "transcript"} ·</span>
              {s.status === "reviewed" ? (
                <span className="text-people">Reviewed</span>
              ) : (
                <Link href={`/sources/${s.id}`} className="font-bold text-product underline">
                  {STATUS_STEP[s.status] ?? s.status}
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted">
          {isPast
            ? "Attach the transcript or your notes. The AI then pulls out each question, who asked it and your answer, for you to review."
            : "After the interview, attach its transcript or your notes here."}
        </p>
      )}

      <details>
        <summary className="inline-flex cursor-pointer items-center gap-1.5 font-bold text-accent-text">
          <FileUp className="size-4" aria-hidden />
          {recap.sources.length ? "Attach another transcript or notes" : "Attach a transcript or notes"}
        </summary>
        <form action={attachRoundTranscriptAction.bind(null, roleId, roundId)} className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
            <Field label="Type">
              <select name="kind" defaultValue="transcript" className={selectClass}>
                <option value="transcript">Transcript</option>
                <option value="notes">Notes</option>
              </select>
            </Field>
            <Field label="Title" hint="optional">
              <input name="title" maxLength={200} className={inputClass} />
            </Field>
          </div>
          <Field label="File" hint=".txt, .md, .docx or .pdf">
            <input name="file" type="file" accept=".txt,.md,.markdown,.docx,.pdf" className="text-sm" />
          </Field>
          <Field label="Or paste it">
            <textarea name="text" rows={6} className={`${inputClass} font-mono`} />
          </Field>
          <label className="flex items-start gap-2">
            <input name="consent" type="checkbox" required className="mt-1 size-4 accent-[var(--accent)]" />
            <span>I may use this transcript: the conversation was recorded with consent, or these are my own notes.</span>
          </label>
          <p className="text-xs text-muted">
            It is encrypted on this computer and filed with this interview, its date and interviewers. Nothing is sent to the AI
            until you press Extract questions on the next page.
          </p>
          <SubmitButton title="Encrypt the sheet, attach it to this interview and open it" icon={<FileUp />} variant="secondary" pending="Encrypting…">
            Attach and open
          </SubmitButton>
        </form>
      </details>

      {recap.questions.length ? (
        <SortableTable
          id={tableId}
          caption="Questions asked in this interview"
          wrapClassName={tableBleedClass}
          tableClassName="w-full border-collapse [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_tbody_tr]:align-top"
          headRowClassName="text-left text-xs text-muted"
          thClassName="py-1.5 pr-3 font-bold"
          tdClassName="py-2 pr-3"
          columns={[
            { key: "pick", label: null, srLabel: "Select", sortable: false, thClassName: "w-8 pr-0", tdClassName: "pr-0" },
            { key: "order", label: <span title="The order the questions were asked in">#</span>, thClassName: "w-10" },
            { key: "question", label: "Question asked" },
            { key: "askedBy", label: "Asked by", tdClassName: "whitespace-nowrap" },
            { key: "answer", label: "Your answer", sortable: false },
            { key: "best", label: "Best answer", tdClassName: "whitespace-nowrap" },
          ]}
          rows={recap.questions.map((q) => {
            const detail = q.best ? best.details.get(q.best.id) : undefined;
            return {
            key: q.questionId,
            panels: detail
              ? [
                  {
                    key: bestPanelKey(detail.entry.methodology),
                    defaultOpen: best.params.bestOpen === detail.entry.id || best.params.bestEdit === detail.entry.id,
                    content: <BestAnswerPanel detail={detail} here={best.here} tableId={tableId} rowKey={q.questionId} params={best.params} verifiedFacts={best.verifiedFacts} />,
                  },
                ]
              : [],
            sort: { order: order.get(q.questionId) ?? null, question: q.text, askedBy: q.askedBy, best: q.best ? (q.best.status === "verified" ? 0 : 1) : null },
            cells: {
              pick: (
                <input
                  type="checkbox"
                  name="togetherQuestionId"
                  value={q.questionId}
                  form={togetherForm}
                  aria-label={`Select: ${q.text.slice(0, 80)}`}
                  className="mt-0.5 size-4 cursor-pointer accent-accent"
                />
              ),
              order: <span className="font-semibold text-muted">{order.get(q.questionId)}</span>,
              question: (
                <>
                  <div className="font-semibold text-ink">{q.text}</div>
                  <div className="text-xs text-muted">{CATEGORY_LABELS[q.category] ?? q.category}</div>
                  {q.askedTogetherId && mates(q.askedTogetherId, q.questionId).length ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Chip tone="process">
                        <Share2 className="mr-1 inline size-3" aria-hidden />
                        Asked together with {mates(q.askedTogetherId, q.questionId).map((m) => `#${order.get(m.questionId)}`).join(", ")}
                      </Chip>
                      <form action={unlinkAskedTogetherAction.bind(null, q.questionId, q.askedTogetherId, best.here)}>
                        <button type="submit" title="Take this question out of the group asked together" className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text hover:underline">
                          <Unlink className="size-3" aria-hidden />
                          Unlink
                        </button>
                      </form>
                    </div>
                  ) : null}
                </>
              ),
              askedBy: (
                <>
                  {q.askedBy ?? <span className="text-muted">Unknown</span>}
                  {q.askedByRole ? <div className="text-xs text-muted">{q.askedByRole}</div> : null}
                </>
              ),
              answer: q.answer ? (
                q.answer.length > 140 ? (
                  <details>
                    <summary className="cursor-pointer">{clip(q.answer, 140)}</summary>
                    <p className="mt-1 whitespace-pre-wrap">{q.answer}</p>
                  </details>
                ) : (
                  q.answer
                )
              ) : mates(q.askedTogetherId, q.questionId).some((m) => m.answer?.trim()) ? (
                <span className="text-process" title="You answered these questions together; the answer is saved under the other one">
                  Shared: see #{mates(q.askedTogetherId, q.questionId).filter((m) => m.answer?.trim()).map((m) => order.get(m.questionId)).join(", #")}
                </span>
              ) : (
                <span className="text-muted">Not in the transcript</span>
              ),
              best: detail ? (
                <RowPanelToggle rowKey={q.questionId} panelKey={bestPanelKey(detail.entry.methodology)} title="Show or hide your best answer under this question">
                  <LibraryStatusChip status={detail.entry.status} stale={detail.entry.stale} />
                  {detail.entry.status === "verified" && !detail.entry.stale ? null : <span>check it</span>}
                </RowPanelToggle>
              ) : (
                <span className="text-muted">None yet</span>
              ),
            },
          };
          })}
        />
      ) : null}

      {recap.questions.length > 1 ? (
        <form id={togetherForm} action={linkAskedTogetherAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="back" value={best.here} />
          <input type="hidden" name="togetherKey" value={`round:${roundId}`} />
          <SubmitButton title="Link the ticked questions as asked together: each stays its own question and shows the answer you gave to all of them" icon={<Share2 />} variant="secondary" pending="Linking…">
            Link ticked as asked together
          </SubmitButton>
          <span className="text-xs text-muted">Tick questions the interviewer asked in one go that you answered in one reply.</span>
        </form>
      ) : null}

      {recap.questions.length ? (
        <div className="flex flex-wrap items-center gap-3">
          <form action={draftBestAnswersAction.bind(null, roleId, roundId)}>
            <SubmitButton
              lastRun={aiLastRun(`best-answers:${roundId}`)}
              title="The AI drafts a best answer for each question that has none (uses your AI service)"
              icon={<BookOpen />}
              variant="secondary"
              disabled={!hasKey || missingBest === 0}
              pending="Drafting… about 15 seconds an answer"
            >
              {missingBest ? `Draft best answers (${missingBest})` : "Every answer has a best answer"}
            </SubmitButton>
          </form>
          <form action={prepQuestionsAction.bind(null, roleId, roundId)}>
            <SubmitButton
              lastRun={aiLastRun(`prep-questions:${roundId}`)}
              title="The AI suggests questions to prepare for this interview (uses your AI service)"
              icon={<Lightbulb />}
              variant="secondary"
              disabled={!hasKey}
              pending="Thinking…"
            >
              {prepQuestions?.length ? "Suggest prep questions again" : "Suggest prep questions"}
            </SubmitButton>
          </form>
          <span className="text-xs text-muted">
            {hasKey ? "Best answers use only your verified facts and are saved as drafts in the Library." : "Connect an AI service in Settings to use these."}
          </span>
        </div>
      ) : null}

      {prepQuestions?.length ? (
        <form action={acceptPrepQuestionsAction.bind(null, roleId, roundId)} className="space-y-2 rounded-lg border border-accent/40 bg-surface p-3">
          <div className="flex items-center gap-2 font-bold text-ink">
            <Sparkles className="size-4 text-accent-text" aria-hidden />
            Questions to prepare for next
          </div>
          <ul className="space-y-2">
            {prepQuestions.map((q, i) => (
              <li key={i}>
                <label className="flex items-start gap-2">
                  <input type="checkbox" name="pick" value={i} defaultChecked className="mt-1 size-4 accent-[var(--accent)]" />
                  <span>
                    <span className="font-semibold text-ink">{q.text}</span> <Chip>{CATEGORY_LABELS[q.category] ?? q.category}</Chip>
                    <span className="block text-xs text-muted">{q.why}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <SubmitButton title="Add the ticked questions to your question bank" icon={<ListPlus />} variant="secondary" pending="Adding…">
            Add the ticked ones to my bank
          </SubmitButton>
          <p className="text-xs text-muted">They are tagged with this job as expected (not asked) questions, so targeted practice picks them up.</p>
        </form>
      ) : null}
    </div>
  );
}
