"use client";

import { Pencil, Save, X } from "lucide-react";
import { titleCase } from "@/lib/text/title-case";
import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, inputClass } from "@/components/ui";
import { parseCompetencyMarkdown, WEIGHT_HEADINGS, type MarkdownCompetency } from "@/lib/jobs/competency-markdown";

const WEIGHT_NOTE: Record<string, string> = { "3": "weight 3", "2": "weight 2", "1": "weight 1", null: "weight 2, your own" };

/** The competencies drawn from their Markdown: a heading per weight, the evidence quoted under each name. */
function CompetencyList({ list }: { list: readonly MarkdownCompetency[] }) {
  if (!list.length) return <p className="text-sm text-muted">No competencies yet. Analyze the job description, or add your own under a “## Yours” heading.</p>;
  return (
    <div className="space-y-4">
      {WEIGHT_HEADINGS.map(({ weight, heading }) => {
        const items = list.filter((c) => c.weight === weight);
        if (!items.length) return null;
        return (
          <section key={heading}>
            <h3 className="mb-1.5 text-base font-bold text-ink">
              {heading} <span className="text-xs font-semibold text-muted">· {WEIGHT_NOTE[String(weight)]}</span>
            </h3>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              {items.map((c) => (
                <li key={c.name}>
                  <span className="font-bold text-ink">{titleCase(c.name)}</span>
                  {c.evidence ? <span className="mt-0.5 block border-l-[3px] border-line-2 pl-2.5 text-muted italic">{c.evidence}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Job Fit's Competencies tab: the list read from Markdown, and an editor for
 * that Markdown with a live preview. The heading sets the weight.
 */
export function CompetencyEditor({
  markdown,
  action,
  startEditing = false,
}: {
  markdown: string;
  action: (form: FormData) => void | Promise<void>;
  startEditing?: boolean;
}) {
  const [editing, setEditing] = useState(startEditing);
  const [text, setText] = useState(markdown);
  const saved = parseCompetencyMarkdown(markdown);
  const draft = parseCompetencyMarkdown(text);
  if (!editing) {
    return (
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            From Analyze with Claude: each competency the posting asks for, its weight, and the posting&apos;s words behind it.
          </p>
          <button
            type="button"
            title="Edit the competencies, their weights and evidence as Markdown"
            onClick={() => setEditing(true)}
            className={buttonClass("secondary")}
          >
            <Pencil aria-hidden />
            Edit as Markdown
          </button>
        </div>
        <CompetencyList list={saved.ok ? saved.competencies : []} />
      </div>
    );
  }
  return (
    <form action={action} className="grid gap-4 lg:grid-cols-2">
      <div className="min-w-0">
        <label htmlFor="competency-markdown" className="mb-1.5 block text-xs font-bold tracking-wide text-muted uppercase">
          Markdown
        </label>
        <textarea
          id="competency-markdown"
          name="competencies"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={Math.min(30, Math.max(10, text.split("\n").length + 2))}
          spellCheck={false}
          className={`${inputClass} font-mono text-[13px] leading-relaxed`}
        />
        <p className="mt-2 text-xs text-muted">
          The heading sets the weight: <b>## Core</b>, <b>## Important</b>, <b>## Nice to have</b> or <b>## Yours</b>. Put each competency on a “- ” line and
          its evidence from the posting on a “&gt; ” line under it. A competency you add has no questions until you analyze again, and analyzing again replaces
          your edits.
        </p>
        {!draft.ok ? (
          <p role="alert" className="mt-2 text-sm font-semibold text-danger">
            {draft.error}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <SubmitButton title="Save the competencies, weights and evidence" icon={<Save />} pending="Saving…" disabled={!draft.ok}>
            Save competencies
          </SubmitButton>
          <button
            type="button"
            title="Stop editing and keep the saved competencies"
            onClick={() => {
              setText(markdown);
              setEditing(false);
            }}
            className={buttonClass("secondary")}
          >
            <X aria-hidden />
            Cancel
          </button>
        </div>
      </div>
      <div className="min-w-0">
        <span className="mb-1.5 block text-xs font-bold tracking-wide text-muted uppercase">Preview</span>
        <div className="rounded-lg border border-line bg-surface-2 p-4">
          <CompetencyList list={draft.ok ? draft.competencies : []} />
        </div>
      </div>
    </form>
  );
}
