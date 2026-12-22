"use client";

import { Paperclip } from "lucide-react";
import { useState } from "react";
import { attachSheetAction } from "@/app/cheat-sheets/actions";
import { JobInterviewPicker } from "@/components/job-interview-picker";
import { SubmitButton } from "@/components/submit-button";
import { Field, inputClass, selectClass } from "@/components/ui";
import { usePageLink } from "@/components/use-page-link";
import { attachFields, MAX_SHEET_NAME, type AttachPlace } from "@/lib/cheatsheet/attach-fields";
import type { JobOption } from "@/lib/services/jobs";

/*
 * Attach a cheat sheet you already have (from an earlier meeting, or one you
 * built yourself): upload the file or paste its text, then tie it to a job
 * or a company. Picking a round or an interview fills in the name and the
 * meeting date. Used in a job's Artifacts card and on the Cheat sheets page.
 */

type Tie =
  | {
      kind: "job";
      roleId: string;
      company: string | null;
      /** The job's interviews; picking one makes the sheet that interview's own. */
      rounds: readonly { id: string; name: string; date: string; hasSheet?: boolean }[];
      /** The job's rounds (hiring process), for a round with no interview yet. */
      steps?: readonly { id: string; number: number; name: string; interview?: string | null; date?: string | null }[];
      /** Preselected choice, such as "step:<id>" from a round's "Attach a sheet". */
      initial?: string;
    }
  | {
      kind: "any";
      jobs: readonly JobOption[];
      /** By job id: interviews (id) and rounds ("step:<id>"), each with a label, a name and the interview's date. */
      rounds: Readonly<Record<string, readonly { id: string; label: string; name: string; date: string | null }[]>>;
      companies: readonly string[];
    };

type JobTieProps = Extract<Tie, { kind: "job" }>;

/** The round or interview a choice such as "step:<id>", "round:<id>" or a bare interview id stands for. */
function placeOf(tie: Tie, pick: string): AttachPlace | null {
  if (tie.kind === "any") {
    const r = Object.values(tie.rounds).flat().find((x) => x.id === pick);
    return r ? { name: r.name, date: r.date, fixedDate: !r.id.startsWith("step:") } : null;
  }
  const step = tie.steps?.find((s) => pick === `step:${s.id}`);
  if (step) return { name: step.name, date: step.date ?? null, fixedDate: false };
  const round = tie.rounds.find((r) => pick === `round:${r.id}`);
  return round ? { name: round.name, date: round.date, fixedDate: true } : null;
}

function isJobChoice(tie: JobTieProps, pick: string): boolean {
  return pick === "job" || (pick === "company" && tie.company !== null) || placeOf(tie, pick) !== null;
}

export function AttachSheetForm({ tie, back }: { tie: Tie; back: string }) {
  const [pick, setPick] = useState(() => (tie.kind === "job" ? (tie.initial && isJobChoice(tie, tie.initial) ? tie.initial : "job") : ""));
  const [title, setTitle] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const place = placeOf(tie, pick);
  const fields = attachFields(place, { title, date });

  // An Attach link beside another round leads back to this same form, so the pick follows the link.
  usePageLink((url) => {
    const asked = url.searchParams.get("attach") === "1" ? url.searchParams.get("tie") : null;
    if (asked && tie.kind === "job" && isJobChoice(tie, asked)) setPick(asked);
  });

  return (
    <form action={attachSheetAction} className="space-y-4">
      <input type="hidden" name="back" value={back} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="The sheet" hint=".html, .pdf, .md, .txt or .json">
          <input type="file" name="file" accept=".html,.htm,.pdf,.md,.markdown,.txt,.json" className="block w-full text-sm" />
        </Field>
        <Field label="Or paste its text">
          <textarea name="text" rows={2} className={`${inputClass} text-sm`} />
        </Field>
        <Field label="Name" hint={fields.dateFixed ? "optional; the interview's name if blank" : "optional; the file name if blank"}>
          <input
            name="title"
            maxLength={MAX_SHEET_NAME}
            placeholder="Intro call with the CEO"
            value={fields.title}
            onChange={(e) => setTitle(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="Meeting date" hint={fields.dateFixed ? "the interview's own date" : "optional"}>
          <input
            type="date"
            name="meetingDate"
            value={fields.date}
            readOnly={fields.dateFixed}
            onChange={(e) => setDate(e.target.value)}
            className={`${inputClass} read-only:text-muted`}
          />
        </Field>
      </div>

      {tie.kind === "job" ? <JobTie tie={tie} pick={pick} onPick={setPick} /> : (
        <div className="grid gap-4 md:grid-cols-3">
          <JobInterviewPicker
            jobs={tie.jobs}
            rounds={tie.rounds}
            onPick={setPick}
            emptyLabel="No job: use the company below"
            noInterviewLabel="No, the job as a whole"
            pickLabel="For a round or interview"
          />
          <Field label="Or a company" hint="used when no job is picked">
            <input name="company" list="attach-companies" maxLength={160} className={inputClass} />
            <datalist id="attach-companies">
              {tie.companies.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
        </div>
      )}

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="sort" value="1" className="mt-0.5 size-4 accent-[var(--accent)]" />
        <span>If the file has no clear sections (a PDF, say), let Claude sort it into them, word for word. A few cents.</span>
      </label>
      <p className="text-xs text-muted">
        It opens in the same one-page layout as your other sheets, and the file itself is kept, encrypted, so you can also view it exactly as
        it was. A long study guide opens as the file. Up to 5 MB. Scripts in an HTML file are switched off here; open it in a browser tab to
        use its buttons, filters and quizzes.
      </p>
      <SubmitButton title="Encrypt the sheet and attach it" icon={<Paperclip />} pending="Attaching…">
        Attach sheet
      </SubmitButton>
    </form>
  );
}

/**
 * One "Tie it to" list for a job: the job as a whole, the company, one of
 * its rounds, or one of its interviews. An interview's sheet belongs to the
 * interview's round too, so a round is only needed when nothing is booked
 * for it yet (or for a second sheet beside the interview's own).
 */
function JobTie({ tie, pick, onPick }: { tie: JobTieProps; pick: string; onPick: (pick: string) => void }) {
  const steps = tie.steps ?? [];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <input type="hidden" name="roleId" value={tie.roleId} />
      {tie.company ? <input type="hidden" name="company" value={tie.company} /> : null}
      <Field label="Tie it to" hint="a round, an interview, the job or the company">
        <select name="tie" value={pick} onChange={(e) => onPick(e.target.value)} className={`${selectClass} w-full`}>
          <option value="job">This job as a whole</option>
          {tie.company ? <option value="company">{tie.company} only (any job there)</option> : null}
          {steps.length ? (
            <optgroup label="A round">
              {steps.map((s) => (
                <option key={s.id} value={`step:${s.id}`}>
                  Round {s.number}: {s.name}
                  {s.interview ? ` (kept beside ${s.interview}'s sheet)` : ""}
                </option>
              ))}
            </optgroup>
          ) : null}
          {tie.rounds.length ? (
            <optgroup label="An interview (its round comes with it)">
              {tie.rounds.map((r) => (
                <option key={r.id} value={`round:${r.id}`}>
                  {r.name} ({r.date}){r.hasSheet ? " (has a sheet: replaced, undo once)" : ""}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </Field>
      <p className="self-end pb-2 text-xs text-muted">
        Picking an interview makes this its sheet, and it shows on that interview&apos;s round. No interview booked yet? Pick the round: it
        shows there now and stays when you book it.
      </p>
    </div>
  );
}
