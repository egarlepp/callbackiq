import { ChevronLeft, ChevronRight, Play, Save, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CategoryChip, CategoryPicker, type CategoryOption } from "@/components/category-picker";
import { RegionCheckboxes } from "@/components/region-checkboxes";
import { RegionChips } from "@/components/region-chips";
import { buttonClass, CATEGORY_LABELS, CATEGORY_TONES, CellLink, Chip, inputClass } from "@/components/ui";
import { companyHref, interviewHref, jobHref, personHref } from "@/lib/links";
import { PREP_LABELS, PREP_TONES } from "@/lib/questions/prep-status";
import type { QuestionAnswers } from "@/lib/services/bank-answers";
import type { TogetherGroup } from "@/lib/services/asked-together";
import type { BankRow } from "@/lib/services/overview";
import { startPracticeAction } from "../practice/actions";
import { setQuestionTagsAction } from "./actions";
import { AnswersPanel } from "./answers-panel";
import { TogetherAnswers, TogetherChips } from "./together-section";
import { WordingsPanel } from "./wordings-panel";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-3">
      <h3 className="mb-2 text-[11px] font-extrabold tracking-widest text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

/**
 * The Question bank's detail panel: one question with everything that used
 * to fold out under its row (categories and tags, other wordings, answers),
 * where it was asked, and Practice. Opened by clicking a question
 * (?open=<id>); the list beside it keeps its filters, sort and page.
 */
export function QuestionDetail({
  q,
  statusLabel,
  answers,
  together,
  facts,
  back,
  closeHref,
  prevHref,
  nextHref,
  position,
  categoryOptions,
  roundChoices,
  regionChoices,
}: {
  q: BankRow;
  statusLabel: string;
  answers: QuestionAnswers;
  together: readonly TogetherGroup[] | undefined;
  facts: ReadonlyMap<string, { text: string; verified: boolean }>;
  /** This page with the panel open, to come back to after a save. */
  back: string;
  closeHref: string;
  prevHref: string | null;
  nextHref: string | null;
  /** Such as "3 of 25 on this page", or null when the question is not on the page shown. */
  position: string | null;
  categoryOptions: CategoryOption[];
  roundChoices: readonly string[];
  regionChoices: readonly string[];
}) {
  const manyJobs = q.jobs.length > 1;
  const jobOf = new Map(q.jobs.map((j) => [j.roleId, j]));
  const navLink = (href: string | null, label: string, icon: ReactNode) =>
    href ? (
      <Link href={href} scroll={false} title={label} className="inline-flex size-8 items-center justify-center rounded-md text-ink hover:bg-surface-2 [&_svg]:size-4">
        {icon}
        <span className="sr-only">{label}</span>
      </Link>
    ) : (
      <span aria-hidden className="inline-flex size-8 items-center justify-center text-muted opacity-40 [&_svg]:size-4">
        {icon}
      </span>
    );
  return (
    <div id="question-detail" className="space-y-3 rounded-xl border border-line bg-surface p-4 text-sm">
      <div className="flex items-center gap-1 text-xs text-muted">
        <span className="flex-1">{position ?? "Not on this page of the list"}</span>
        {navLink(prevHref, "Previous question in the list", <ChevronLeft aria-hidden />)}
        {navLink(nextHref, "Next question in the list", <ChevronRight aria-hidden />)}
        <Link href={closeHref} scroll={false} title="Close this panel" className="inline-flex size-8 items-center justify-center rounded-md text-ink hover:bg-surface-2 [&_svg]:size-4">
          <X aria-hidden />
          <span className="sr-only">Close</span>
        </Link>
      </div>
      <h2 className="text-base leading-snug font-bold text-ink">{q.text}</h2>
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip tone={CATEGORY_TONES[q.category]}>{CATEGORY_LABELS[q.category] ?? q.category}</Chip>
        {q.categories.map((c) => (
          <CategoryChip key={c.id} name={c.name} hex={c.hex} />
        ))}
        {q.theme ? <Chip>{q.theme}</Chip> : null}
        <RegionChips regions={q.regions} empty={<></>} />
        {q.needsDetail ? <Chip tone="danger">Needs my detail</Chip> : null}
        {q.tailor ? <Chip tone="product">Tailor per company</Chip> : null}
        {q.hasUpgrade ? <Chip tone="people">Answer upgrade</Chip> : null}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
        <dt className="text-muted">Status</dt>
        <dd className="font-semibold text-ink">
          {statusLabel}
          {q.progress.bestScore !== null ? <span className="font-normal text-muted"> · best score {q.progress.bestScore}</span> : null}
        </dd>
        <dt className="text-muted">Prep</dt>
        <dd className={q.prepStatus ? `font-semibold ${PREP_TONES[q.prepStatus]}` : "text-muted"}>{q.prepStatus ? PREP_LABELS[q.prepStatus] : "Not set"}</dd>
        {q.askedIn.length ? (
          <>
            <dt className="text-muted">Asked in</dt>
            <dd>{q.askedIn.join(", ")}</dd>
          </>
        ) : null}
        {q.timesAsked ? (
          <>
            <dt className="text-muted">Asked</dt>
            <dd>
              {q.timesAsked} {q.timesAsked === 1 ? "time" : "times"}
            </dd>
          </>
        ) : null}
        {q.competencies.length ? (
          <>
            <dt className="text-muted">Tests</dt>
            <dd>{q.competencies.join(", ")}</dd>
          </>
        ) : null}
      </dl>
      <form action={startPracticeAction}>
        <input type="hidden" name="question" value={q.id} />
        <button type="submit" title="Practice this question" className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}>
          <Play aria-hidden />
          Practice
        </button>
      </form>

      {q.companyLinks.length || q.jobs.length || q.rounds.length || q.askers.length ? (
        <Section title="Where it was asked">
          <ul className="space-y-1 text-[13px]">
            {q.companyLinks.length ? (
              <li>
                <span className="text-muted">Company: </span>
                {q.companyLinks.map((c, i) => (
                  <span key={c.id}>
                    {i ? ", " : ""}
                    <CellLink href={companyHref(c.id)}>{c.name}</CellLink>
                  </span>
                ))}
              </li>
            ) : null}
            {q.jobs.length ? (
              <li>
                <span className="text-muted">Job: </span>
                {q.jobs.map((j, i) => (
                  <span key={j.roleId}>
                    {i ? ", " : ""}
                    <CellLink href={jobHref(j.roleId)}>{j.company ? `${j.title} (${j.company})` : j.title}</CellLink>
                  </span>
                ))}
              </li>
            ) : null}
            {q.rounds.map((r) => (
              <li key={r.roundId}>
                <span className="text-muted">Interview: </span>
                {manyJobs ? <span className="text-muted">{jobOf.get(r.roleId)?.company ?? jobOf.get(r.roleId)?.title}: </span> : null}
                <CellLink href={interviewHref(r.roleId, r.roundId)} title={`Interview on ${r.date}`}>
                  Round {r.number}
                </CellLink>
                <span className="text-muted"> · {r.name}</span>
              </li>
            ))}
            {q.askers.map((a) => (
              <li key={a.name}>
                <span className="text-muted">Asked by: </span>
                {a.id && a.companyId ? <CellLink href={personHref(a.companyId, a.id)}>{a.name}</CellLink> : a.name}
                {a.detail ? <span className="text-muted"> · {a.detail}</span> : null}
              </li>
            ))}
          </ul>
          <TogetherChips questionId={q.id} groups={together} />
        </Section>
      ) : null}

      <Section title="Answers">
        <AnswersPanel stacked answers={answers} facts={facts} back={back} together={together?.length ? <TogetherAnswers questionId={q.id} groups={together} back={back} /> : null} />
      </Section>

      <Section title={q.wordings.length ? `Other wordings (${q.wordings.length})` : "Other wordings"}>
        <WordingsPanel questionId={q.id} wordings={q.wordings} back={back} />
      </Section>

      <Section title="Categories, theme, rounds and regions">
        <form action={setQuestionTagsAction.bind(null, q.id, back)} className="space-y-3 text-xs">
          <input type="hidden" name="categoriesShown" value="1" />
          <CategoryPicker name="categories" options={categoryOptions} selected={q.categories.map((c) => c.id)} />
          <label className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-ink">Theme</span>
            <input name="theme" list="theme-choices" defaultValue={q.theme ?? ""} maxLength={200} placeholder="Pick or type a theme" className={`${inputClass} min-h-9 py-1 text-[13px]`} />
          </label>
          <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <legend className="mb-1 font-bold text-ink">Asked in</legend>
            {[...new Set([...roundChoices, ...q.askedIn])].map((r) => (
              <label key={r} className="flex items-center gap-1.5">
                <input type="checkbox" name="round" value={r} defaultChecked={q.askedIn.includes(r)} />
                {r}
              </label>
            ))}
            <input name="roundOther" maxLength={200} placeholder="Other rounds, comma separated" className={`${inputClass} min-h-9 py-1 text-[13px]`} />
          </fieldset>
          <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <legend className="mb-1 font-bold text-ink">Region</legend>
            <input type="hidden" name="regionsShown" value="1" />
            <RegionCheckboxes name="region" choices={[...new Set([...regionChoices, ...q.regions])]} defaultValue={q.regions} />
          </fieldset>
          <button title="Save this question's categories, theme, rounds and regions" type="submit" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
            <Save aria-hidden />
            Save
          </button>
        </form>
      </Section>
    </div>
  );
}
