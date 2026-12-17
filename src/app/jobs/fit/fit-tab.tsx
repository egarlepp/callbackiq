import { BriefcaseBusiness, ExternalLink, FilePlus2, FileText, Layers, Mic, Save, Sparkles, X } from "lucide-react";
import { aiLastRun } from "@/lib/app/server";
import Link from "next/link";
import { BestAnswerPanel, bestPanelKey, type BestAnswerParams } from "@/components/best-answer-panel";
import { LibraryStatusChip } from "@/components/cited-answer";
import { CompanyBadge } from "@/components/company-badge";
import { RowPanelToggle } from "@/components/row-panels";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  CATEGORY_LABELS,
  CATEGORY_TONES,
  Chip,
  inputClass,
  METHODOLOGY_HINTS,
  METHODOLOGY_LABELS,
  SectionLabel,
} from "@/components/ui";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { competencyPercent, FIT_WEIGHT_LABELS, fitTone, type FitView } from "@/lib/jobs/fit";
import { highlightPostingBlocks, parsePosting } from "@/lib/jobs/posting";
import { PostingActions } from "@/components/posting-actions";
import { PostingView } from "@/components/posting-view";
import { STAGE_LABELS } from "@/lib/jobs/labels";
import { jobFitHref, jobHref } from "@/lib/links";
import type { JobFitSummary } from "@/lib/services/job-fit";
import type { JobOption, JobSummary } from "@/lib/services/jobs";
import type { LibraryEntryDetail } from "@/lib/services/library";
import { postingNeedsOrganizing, type RoleTargeting, type TargetQuestion } from "@/lib/services/targeting";
import { analyzeRoleAction, saveCompetenciesAction, startTargetedPracticeAction } from "./actions";
import { FitMeter } from "./fit-meter";
import { JobDescriptionForm } from "./jd-form";
import { MatrixView, type MatrixFilter } from "./matrix-view";
import { ReadinessView } from "./readiness-view";
import { SideBySideView, type SideCompetency } from "./side-view";
import { FitViewSwitch } from "./view-switch";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const RELEVANCE_LABELS: Record<number, string> = { 3: "High", 2: "Medium", 1: "Low" };
const norm = (s: string) => s.trim().toLowerCase();

export interface FitTabProps {
  jobs: readonly JobSummary[];
  fits: ReadonlyMap<string, JobFitSummary>;
  selected: JobSummary | null;
  t: RoleTargeting | null;
  view: FitView;
  comp: string | null;
  matrix: MatrixFilter;
  adding: boolean;
  hasKey: boolean;
  jobOptions: readonly JobOption[];
  details: Map<string, LibraryEntryDetail>;
  verifiedFacts: readonly { id: string; type: string; text: string }[];
  /** This page as it is now, minus one-off notices, for best-answer panels to come back to. */
  here: string;
  /** This page with some of its Job Fit parameters changed (undefined drops one). */
  hrefWith: (changes: Partial<Record<"view" | "comp" | "mx", string | undefined>>, hash?: string) => string;
  panelParams: BestAnswerParams;
  notices: { error?: string; analyzed?: boolean; saved?: boolean; added?: boolean; deleted?: boolean; organized?: "1" | "0" };
}

function questionStatus(q: TargetQuestion): SideCompetency["list"][number]["status"] {
  const entries = Object.values(q.library);
  if (entries.some((e) => e?.status === "verified" && !e.stale)) return "ready";
  if (entries.length) return "draft";
  if (q.seenCount) return "practiced";
  return q.predicted ? "predicted" : "new";
}

/** Jobs › Job Fit: every job down the left with its readiness, the picked job on the right. */
export function FitTab(p: FitTabProps) {
  const { jobs, fits, selected, t } = p;
  if (!jobs.length) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8 text-center">
        <BriefcaseBusiness className="mx-auto size-8 text-accent" aria-hidden />
        <p className="mt-3 font-bold text-ink">No jobs yet.</p>
        <p className="mt-1 text-sm text-muted">Add a job, then its job description, and Job Fit shows what the posting asks for and how ready you are.</p>
        <ButtonLink title="Add a job you applied for or are talking to" href="/jobs/new" icon={<BriefcaseBusiness />} className="mt-4">
          Add a job
        </ButtonLink>
      </div>
    );
  }
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <nav aria-label="Jobs" className="rounded-xl border border-line bg-surface p-2 lg:sticky lg:top-32">
        <SectionLabel className="px-2 pt-1 text-muted">Jobs</SectionLabel>
        <ul className="space-y-0.5">
          {jobs.map((j) => {
            const fit = fits.get(j.id);
            const on = !p.adding && selected?.id === j.id;
            return (
              <li key={j.id}>
                <Link
                  href={jobFitHref(j.id)}
                  aria-current={on ? "page" : undefined}
                  className={`block rounded-lg px-2.5 py-2 ${on ? "bg-accent/15" : "hover:bg-surface-2"}`}
                >
                  <span className="flex items-center gap-2.5">
                    <CompanyBadge look={j.look} />
                    <span className="min-w-0">
                      <span className={`block truncate text-sm font-bold ${on ? "text-accent-text" : "text-ink"}`}>{j.title}</span>
                      <span className="block truncate text-xs text-muted">{j.company ?? "No company"}</span>
                    </span>
                  </span>
                  <span className="mt-1.5 block pl-9">
                    {fit?.readiness ? (
                      <FitMeter percent={fit.readiness.percent} label={`${j.title} readiness`} />
                    ) : fit?.state === "added" ? (
                      <Chip tone="product">Not analyzed</Chip>
                    ) : (
                      <span className="text-xs text-muted">No job description</span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="min-w-0">
        {p.notices.error ? <Banner tone="error">{p.notices.error}</Banner> : null}
        {p.notices.added ? <Banner tone="ok">Job description added. Analyze it to see what it asks for.</Banner> : null}
        {p.notices.analyzed ? <Banner tone="ok">Analysis saved. The competencies and question ratings below are up to date.</Banner> : null}
        {p.notices.saved ? <Banner tone="ok">Competencies saved.</Banner> : null}
        {p.notices.organized === "1" ? <Banner tone="ok">The job description is organized as Markdown. Its wording is unchanged.</Banner> : null}
        {p.notices.organized === "0" ? <Banner tone="ok">The job description had nothing more to organize.</Banner> : null}
        {p.notices.deleted ? <Banner tone="ok">Best answer deleted.</Banner> : null}
        {p.adding ? (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-ink">
              <FilePlus2 className="size-5 text-accent-text" aria-hidden />
              Add a job description
            </h2>
            <JobDescriptionForm jobs={p.jobOptions} />
          </section>
        ) : selected ? (
          <JobPane {...p} selected={selected} t={t} />
        ) : null}
      </div>
    </div>
  );
}

function JobPane(p: FitTabProps & { selected: JobSummary }) {
  const { selected: j, t, fits } = p;
  const fit = fits.get(j.id);
  const readiness = fit?.readiness ?? null;
  const download = t?.jobDescription?.fileId ? `/api/jobs/${j.id}/files/${t.jobDescription.fileId}` : null;
  const postingActions = t?.jobDescription ? (
    <PostingActions
      roleId={j.id}
      originalName={t.jobDescription.fileName}
      originalHref={download}
      needsOrganizing={postingNeedsOrganizing(t.jobDescription.text)}
      returnTo="fit"
    />
  ) : null;
  const viewHrefs = { readiness: p.hrefWith({ view: "readiness" }), side: p.hrefWith({ view: "side" }), matrix: p.hrefWith({ view: "matrix" }) };
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <CompanyBadge look={j.look} size="md" />
          <div className="min-w-0">
            <h2 className="text-xl font-extrabold text-ink">{j.title}</h2>
            <p className="text-sm text-muted">
              {[j.company, STAGE_LABELS[j.stage], t?.role.analyzedAt ? `analyzed ${dateFmt.format(t.role.analyzedAt)}${t.role.analyzedModel ? ` with ${t.role.analyzedModel}` : ""}` : null]
                .filter(Boolean)
                .join(" · ")}
              {" · "}
              <Link href={jobHref(j.id)} className="inline-flex items-center gap-1 font-bold text-accent-text hover:underline">
                Open job page <ExternalLink className="size-3.5" aria-hidden />
              </Link>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {readiness ? <FitViewSwitch current={p.view} hrefs={viewHrefs} /> : null}
          {t?.jobDescription ? (
            <form action={analyzeRoleAction.bind(null, j.id)}>
              <SubmitButton
                lastRun={aiLastRun(`analyze-job:${j.id}`)}
                title={
                  p.hasKey ? "Claude reads the job description and lists its competencies (uses your API key)" : "Add a Claude API key in Settings to analyze"
                }
                icon={<Sparkles />}
                pending="Starting…"
                disabled={!p.hasKey}
                variant={t.role.analyzedAt ? "secondary" : "primary"}
              >
                {t.role.analyzedAt ? "Analyze again" : "Analyze with Claude"}
              </SubmitButton>
            </form>
          ) : null}
          {t?.questions.length ? (
            <ButtonLink title="Practice the questions this job's description tests" href="#practice" icon={<Mic />}>
              Practice for this job
            </ButtonLink>
          ) : null}
        </div>
      </div>

      {!t?.jobDescription ? (
        <section className="rounded-xl border border-line bg-surface p-6">
          <h3 className="mb-1 flex items-center gap-2 font-bold text-ink">
            <FilePlus2 className="size-5 text-accent-text" aria-hidden />
            Add this job&apos;s description
          </h3>
          <p className="mb-4 text-sm text-muted">Then analyze it, and Job Fit shows the competencies it asks for and how ready you are on each.</p>
          <JobDescriptionForm jobs={p.jobOptions} fixedJob={j.id} />
        </section>
      ) : !readiness ? (
        <section className="rounded-xl border border-line bg-surface p-6 text-sm">
          <h3 className="mb-1 flex items-center gap-2 font-bold text-ink">
            <FileText className="size-5 text-accent-text" aria-hidden />
            Job description added {dateFmt.format(t.jobDescription.addedAt)}
          </h3>
          <p className="max-w-2xl text-muted">
            Not analyzed yet. Analyze with Claude sends the job description and your bank&apos;s question wording (not your answers) to the Claude API. It
            lists the competencies the interviews will test, rates your questions against them and predicts up to ten you don&apos;t have yet.
            {!p.hasKey ? " Add a Claude API key in Settings to analyze." : ""}
          </p>
          {t.role.analyzedAt && !t.role.competencies.length ? <p className="mt-2 text-muted">The last analysis found no competencies. Edit them below or analyze again.</p> : null}
        </section>
      ) : p.view === "side" && t.jobDescription.text ? (
        <SideBySideView
          posting={highlightPostingBlocks(t.jobDescription.text, t.coverage.map((c) => c.evidence))}
          competencies={t.coverage.map((c) => ({
            name: c.name,
            weightLabel: (c.weight ? FIT_WEIGHT_LABELS[c.weight] : undefined) ?? "Yours",
            tone: (() => {
              const tone = fitTone(competencyPercent(c));
              return tone === "none" ? "poor" : tone;
            })(),
            questions: c.questions,
            practiced: c.practiced,
            score: c.averageScore,
            best: Object.values(c.verifiedAnswers).reduce((a, b) => a + b, 0),
            list: t.questions.filter((q) => q.competencies.some((x) => norm(x) === norm(c.name))).map((q) => ({ id: q.id, text: q.text, status: questionStatus(q) })),
            href: p.hrefWith({ comp: c.name }, "fit-questions"),
          }))}
          downloads={postingActions}
          editHref="#edit-competencies"
        />
      ) : p.view === "matrix" ? (
        <MatrixView t={t} filter={p.matrix} filterHref={(f) => p.hrefWith({ mx: f === "all" ? undefined : f })} />
      ) : (
        <ReadinessView t={t} readiness={readiness} compHref={(name) => p.hrefWith({ comp: name }, "fit-questions")} />
      )}

      {t?.jobDescription && readiness ? <FitDetails {...p} t={t} download={download} /> : null}

      {t?.jobDescription ? (
        <div className="mt-8 space-y-3">
          {t.jobDescription.text && (p.view !== "side" || !readiness) ? (
            <details className="rounded-xl border border-line bg-surface px-5 py-3">
              <summary className="cursor-pointer text-sm font-bold text-accent-text">Read the job description</summary>
              <div className="mt-3 mb-2">{postingActions}</div>
              <PostingView blocks={parsePosting(t.jobDescription.text)} className="max-h-[40rem] overflow-y-auto rounded-md bg-surface-2 p-5" />
            </details>
          ) : null}
          <details className="rounded-xl border border-line bg-surface px-5 py-3">
            <summary className="cursor-pointer text-sm font-bold text-accent-text">Replace the job description</summary>
            <div className="mt-3">
              <JobDescriptionForm jobs={p.jobOptions} fixedJob={j.id} />
            </div>
          </details>
        </div>
      ) : null}
    </>
  );
}

function FitDetails(p: FitTabProps & { selected: JobSummary; t: RoleTargeting; download: string | null }) {
  const { t, selected: j } = p;
  const comp = p.comp && t.coverage.some((c) => norm(c.name) === norm(p.comp ?? "")) ? p.comp : null;
  const questions = comp ? t.questions.filter((q) => q.competencies.some((c) => norm(c) === norm(comp))) : t.questions;
  return (
    <>
      {t.questions.length ? (
        <section id="practice" className="mt-8 scroll-mt-32">
          <h3 className="mb-3 text-lg font-bold text-ink">Practice for this job</h3>
          <form action={startTargetedPracticeAction.bind(null, j.id)} className="space-y-5 rounded-xl border border-line bg-surface p-6">
            <fieldset className="flex flex-wrap gap-6">
              <legend className="mb-3">
                <SectionLabel className="mb-0">Answer methodology</SectionLabel>
              </legend>
              {METHODOLOGIES.map((m) => (
                <label
                  key={m}
                  className="flex max-w-sm cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2"
                >
                  <input type="radio" name="methodology" value={m} defaultChecked={m === DEFAULT_METHODOLOGY} className="mt-1 accent-[var(--accent)]" />
                  <span>
                    <span className="font-bold text-ink">{METHODOLOGY_LABELS[m]}</span>
                    <span className="block text-muted">{METHODOLOGY_HINTS[m]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="text-xs text-muted">
              Only this job&apos;s {t.questions.length} questions come up. High-relevance questions come up about twice as often as low ones, and each answer is
              scored with this job&apos;s competencies in mind.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <SubmitButton title="Practice questions weighted to this job's competencies" icon={<Mic />} pending="Starting…">
                Start targeted practice
              </SubmitButton>
              <ButtonLink title="Flashcard drill of best answers for this job" href={`/library/drill?role=${j.id}`} variant="secondary" icon={<Layers />}>
                Drill best answers for this job
              </ButtonLink>
            </div>
          </form>
        </section>
      ) : null}

      {t.questions.length ? (
        <section id="fit-questions" className="mt-8 scroll-mt-32">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h3 className="text-lg font-bold text-ink">Questions for this job</h3>
            {comp ? (
              <Link
                href={p.hrefWith({ comp: undefined }, "fit-questions")}
                title="Show every question for this job again"
                className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-xs font-bold text-accent-text hover:bg-accent/25"
              >
                {comp} · {questions.length}
                <X className="size-3.5" aria-hidden />
              </Link>
            ) : null}
          </div>
          <SortableTable
            id="tq"
            caption="Questions for this job"
            columns={[
              { key: "question", label: "Question" },
              { key: "relevance", label: "Relevance" },
              { key: "practiced", label: "Practiced" },
              { key: "best", label: "Best answer", sortable: false },
            ]}
            rows={questions.map((q) => ({
              key: q.id,
              panels: METHODOLOGIES.flatMap((m) => {
                const entry = q.library[m];
                const detail = entry ? p.details.get(entry.id) : undefined;
                return detail
                  ? [
                      {
                        key: bestPanelKey(m),
                        defaultOpen: p.panelParams.bestOpen === detail.entry.id || p.panelParams.bestEdit === detail.entry.id,
                        content: <BestAnswerPanel detail={detail} here={p.here} tableId="tq" rowKey={q.id} params={p.panelParams} verifiedFacts={p.verifiedFacts} />,
                      },
                    ]
                  : [];
              }),
              sort: { question: q.text, relevance: q.relevance, practiced: q.seenCount ? (q.rollingScore ?? 0) : null },
              cells: {
                question: (
                  <>
                    {q.text}
                    <span className="mt-1 flex flex-wrap gap-1">
                      <Chip tone={CATEGORY_TONES[q.category]}>{CATEGORY_LABELS[q.category]}</Chip>
                      {q.predicted ? <Chip tone="product">Predicted from the job description</Chip> : null}
                      {q.competencies.map((c) => (
                        <Chip key={c}>{c}</Chip>
                      ))}
                    </span>
                  </>
                ),
                relevance: RELEVANCE_LABELS[q.relevance] ?? q.relevance,
                practiced: q.seenCount ? `${q.seenCount}× · ${Math.round(q.rollingScore ?? 0)}` : "Not yet",
                best: (
                  <span className="flex flex-col gap-1">
                    {METHODOLOGIES.map((m) => {
                      const entry = q.library[m];
                      return entry && p.details.has(entry.id) ? (
                        <RowPanelToggle key={m} rowKey={q.id} panelKey={bestPanelKey(m)} title={`Show or hide your ${METHODOLOGY_LABELS[m]} best answer under this question`}>
                          <span className="text-xs font-normal text-muted">{m === "classic" ? "Classic" : "Demo"}</span>
                          <LibraryStatusChip status={entry.status} stale={entry.stale} />
                        </RowPanelToggle>
                      ) : null;
                    })}
                    {!q.library.classic && !q.library.demo ? <span className="text-xs text-muted">None yet</span> : null}
                  </span>
                ),
              },
            }))}
          />
        </section>
      ) : (
        <p className="mt-8 text-sm">No questions in your bank were rated relevant to this job, and none were predicted.</p>
      )}

      <details id="edit-competencies" className="mt-8 scroll-mt-32 rounded-xl border border-line bg-surface px-5 py-3">
        <summary className="cursor-pointer text-sm font-bold text-accent-text">Edit competencies</summary>
        <form action={saveCompetenciesAction.bind(null, j.id)} className="mt-3 max-w-md space-y-3">
          <textarea
            name="competencies"
            rows={Math.max(4, t.role.competencies.length + 1)}
            defaultValue={t.role.competencies.join("\n")}
            className={inputClass}
            aria-label="Competencies, one per line"
          />
          <p className="text-xs text-muted">One per line. A competency you add has no questions until you analyze again. Analyzing again replaces your edits.</p>
          <SubmitButton title="Save your edits to the competencies" variant="secondary" icon={<Save />} pending="Saving…">
            Save competencies
          </SubmitButton>
        </form>
      </details>
    </>
  );
}
