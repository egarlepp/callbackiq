"use client";

import { MessageSquarePlus, Plus, Save, Tags, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, CATEGORY_LABELS, inputClass, selectClass } from "@/components/ui";
import { findSimilar } from "@/lib/services/dedup";
import { addQuestionAction, suggestQuestionCategoriesAction } from "./actions";
import { CategoryPicker, type CategoryOption } from "@/components/category-picker";

/** Fewest characters before the panel looks for look-alikes in the bank. */
const SIMILAR_MIN_CHARS = 12;

/**
 * Add a question: one question typed by hand, with your answer if you have
 * one. While you type it lists bank questions worded alike, so a repeat can go
 * onto the question you already have instead of becoming a second one.
 */
export function AddQuestionPanel({
  back,
  closeHref,
  bank,
  categories,
  workCategories,
  jobs,
  defaultRoleId,
}: {
  /** The filtered list to return to. */
  back: string;
  closeHref: string;
  bank: readonly { id: string; text: string }[];
  categories: readonly string[];
  /** The user's category list (Hiring, Coaching...). */
  workCategories: CategoryOption[];
  jobs: readonly { id: string; label: string }[];
  defaultRoleId?: string;
}) {
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState("");
  const [target, setTarget] = useState<"new" | "existing">("new");
  const [mergeInto, setMergeInto] = useState("");
  const picks = useRef<string[]>([]);
  const [suggestion, setSuggestion] = useState<{ n: number; selected: string[]; ids: string[]; proposed: string[] }>({ n: 0, selected: [], ids: [], proposed: [] });
  const [suggestNote, setSuggestNote] = useState<string | null>(null);
  const [suggesting, startSuggest] = useTransition();
  const suggest = () =>
    startSuggest(async () => {
      setSuggestNote(null);
      const out = await suggestQuestionCategoriesAction(text, answer);
      if ("error" in out) {
        setSuggestNote(out.error);
        return;
      }
      const selected = [...new Set([...picks.current, ...out.ids])];
      setSuggestion((s) => ({ n: s.n + 1, selected, ids: out.ids, proposed: out.proposed }));
      setSuggestNote(out.ids.length || out.proposed.length ? null : "No category on your list fits this question.");
    });

  const similar = useMemo(() => (text.trim().length >= SIMILAR_MIN_CHARS ? findSimilar(text, bank, { limit: 3 }) : []), [text, bank]);
  const picked = similar.find((s) => s.id === mergeInto) ?? similar[0];
  const onExisting = target === "existing" && picked;

  return (
    <section aria-labelledby="add-question-title" className="mb-5 rounded-xl border-2 border-accent bg-surface p-5">
      <div className="mb-3 flex items-center gap-2">
        <MessageSquarePlus className="size-5 text-accent-text" aria-hidden />
        <h2 id="add-question-title" className="text-lg font-extrabold text-ink">
          Add a question
        </h2>
        <Link href={closeHref} title="Close without adding" className={buttonClass("ghost", "ml-auto min-h-9 px-2.5")}>
          <X aria-hidden />
          <span className="sr-only">Close</span>
        </Link>
      </div>
      <form action={addQuestionAction} className="space-y-4">
        <input type="hidden" name="back" value={back} />
        <label className="block">
          <span className="mb-1 block text-sm font-bold text-ink">Question</span>
          <textarea
            name="text"
            required
            minLength={5}
            maxLength={1000}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Tell me about a time you turned around a deal that was slipping."
            className={inputClass}
          />
        </label>

        {similar.length ? (
          <fieldset className="rounded-lg border border-line bg-surface-2 p-3 text-sm">
            <legend className="px-1 text-xs font-bold tracking-wide text-muted uppercase">Already in your bank?</legend>
            <label className="flex items-start gap-2 py-1">
              <input type="radio" name="target" value="new" checked={target === "new"} onChange={() => setTarget("new")} className="mt-1" />
              <span>Add it as a new question</span>
            </label>
            {similar.map((s) => (
              <label key={s.id} className="flex items-start gap-2 py-1">
                <input
                  type="radio"
                  name="pick"
                  checked={target === "existing" && picked?.id === s.id}
                  onChange={() => {
                    setTarget("existing");
                    setMergeInto(s.id);
                  }}
                  className="mt-1"
                />
                <span>
                  Same as <span className="font-semibold text-ink">“{s.text}”</span>{" "}
                  <span className="text-xs text-muted">({Math.round(s.score * 100)}% alike)</span>
                </span>
              </label>
            ))}
            {onExisting ? <input type="hidden" name="target" value="existing" /> : null}
            {onExisting ? <input type="hidden" name="mergeInto" value={picked.id} /> : null}
            {onExisting ? <p className="mt-1 text-xs text-muted">Your answer and job go onto that question; its wording stays as it is.</p> : null}
          </fieldset>
        ) : null}

        <label className="block">
          <span className="mb-1 block text-sm font-bold text-ink">
            Other ways it is asked <span className="font-normal text-muted">(optional, one per line)</span>
          </span>
          <textarea
            name="wordings"
            rows={2}
            maxLength={8000}
            placeholder={"What deal got away from you?\nDescribe a loss and what you changed afterwards."}
            className={inputClass}
          />
          <span className="mt-1 block text-xs text-muted">Saved under the question as “Also asked as”. They share its answers and practice history, and imports match them too.</span>
        </label>

        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col">
            <span className="mb-1 text-sm font-bold text-ink">Type</span>
            <select name="category" defaultValue="behavioral" disabled={Boolean(onExisting)} className={selectClass}>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c] ?? c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-56 flex-1 flex-col">
            <span className="mb-1 text-sm font-bold text-ink">
              Theme <span className="font-normal text-muted">(optional)</span>
            </span>
            <input name="theme" list="theme-choices" maxLength={200} placeholder="Pick or type a theme" className={inputClass} />
          </label>
          <label className="flex min-w-56 flex-1 flex-col">
            <span className="mb-1 text-sm font-bold text-ink">
              Job <span className="font-normal text-muted">(optional)</span>
            </span>
            <select name="roleId" defaultValue={defaultRoleId ?? ""} className={selectClass}>
              <option value="">No job</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <CategoryPicker
              key={suggestion.n}
              name="categories"
              options={workCategories}
              selected={suggestion.selected}
              suggested={suggestion.ids}
              proposed={suggestion.proposed}
              onChange={(v) => {
                picks.current = v;
              }}
            />
          </div>
          {workCategories.length ? (
            <button
              type="button"
              onClick={suggest}
              disabled={suggesting || text.trim().length < 5}
              title="Send this question, the start of your answer and your category list to the AI model picked for Suggest question categories; it ticks the ones that fit. Nothing is saved until you save the question"
              className={buttonClass("secondary", "min-h-9 px-3 text-sm")}
            >
              {suggesting ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Tags aria-hidden />}
              {suggesting ? "Suggesting…" : "Suggest categories"}
            </button>
          ) : null}
        </div>
        {suggestNote ? (
          <p className="text-sm text-muted" role="status">
            {suggestNote}
          </p>
        ) : null}

        <label className="block">
          <span className="mb-1 block text-sm font-bold text-ink">
            Your answer <span className="font-normal text-muted">(optional)</span>
          </span>
          <textarea
            name="answer"
            maxLength={20000}
            rows={5}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="What you said, or what you plan to say. It shows under Your answers, and AI answers build on it."
            className={inputClass}
          />
        </label>
        {answer.trim() ? (
          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <legend className="sr-only">Where this answer comes from</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="answerKind" value="prep" defaultChecked />
              An answer I wrote
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="answerKind" value="interview" />
              What I said in an interview
            </label>
          </fieldset>
        ) : null}

        <div className="flex flex-wrap gap-2.5">
          <SubmitButton title="Add this question to the bank" icon={<Save aria-hidden />} pending="Saving…">
            {onExisting ? "Add to that question" : "Save question"}
          </SubmitButton>
          <SubmitButton title="Add this question and keep this panel open for the next one" variant="secondary" name="next" value="another" icon={<Plus aria-hidden />} pending="Saving…">
            Save and add another
          </SubmitButton>
        </div>
      </form>
    </section>
  );
}
