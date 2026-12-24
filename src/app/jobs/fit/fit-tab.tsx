import { FoldCard } from "@/components/fold-card";
import { Archive, BriefcaseBusiness, ChevronDown, ExternalLink, FilePlus2, FileText, Layers, Mic, Sparkles } from "lucide-react";
import Link from "next/link";
import { isClosedJob, splitJobs } from "@/lib/jobs/open-closed";
import type { BestAnswerParams } from "@/components/best-answer-panel";
import { CompanyBadge } from "@/components/company-badge";
import { PostingActions } from "@/components/posting-actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Chip, METHODOLOGY_HINTS, METHODOLOGY_LABELS, SectionLabel } from "@/components/ui";
import { aiLastRun } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { competencyPercent, FIT_WEIGHT_LABELS, fitTone, type FitView } from "@/lib/jobs/fit";
import type { FitQuestionState } from "@/lib/jobs/fit-questions";
import { highlightPostingBlocks } from "@/lib/jobs/posting";
import { STAGE_LABELS } from "@/lib/jobs/labels";
import { jobFitHref, jobHref } from "@/lib/links";
import type { Paged } from "@/lib/questions/bank-view";
import type { JobFitSummary } from "@/lib/services/job-fit";
import type { JobOption, JobSummary } from "@/lib/services/jobs";
import type { LibraryEntryDetail } from "@/lib/services/library";
import { postingNeedsOrganizing, type RoleTargeting, type TargetQuestion } from "@/lib/services/targeting";
import { analyzeRoleAction, startTargetedPracticeAction } from "./actions";
import { FitMeter } from "./fit-meter";
import { JobDescriptionCard, type JdTab } from "./jd-card";
import { JobDescriptionForm } from "./jd-form";
import { MatrixView } from "./matrix-view";
import { FitQuestionsCard, type FitQuestionHref } from "./questions-card";
import { ReadinessView } from "./readiness-view";
import { SideBySideView, type SideCompetency } from "./side-view";
import { FitViewSwitch } from "./view-switch";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const norm = (s: string) => s.trim().toLowerCase();

export interface FitTabProps {
  jobs: readonly JobSummary[];
  /** All jobs in one list; otherwise open jobs first and closed ones folded under them. */
  together: boolean;
  fits: ReadonlyMap<string, JobFitSummary>;
  selected: JobSummary | null;
  t: RoleTargeting | null;
  view: FitView;
  adding: boolean;
  hasKey: boolean;
  jobOptions: readonly JobOption[];
  details: Map<string, LibraryEntryDetail>;
  verifiedFacts: readonly { id: string; type: string; text: string }[];
  /** This page as it is now, minus one-off notices, for best-answer panels to come back to. */
  here: string;
  /** This page with another view. */
  viewHref: (view: FitView) => string;
  questions: FitQuestionState;
  paged: (Paged<TargetQuestion> & { matching: TargetQuestion[] }) | null;
  questionHref: FitQuestionHref;
  /** The page's state the question filter form carries along. */
  questionHidden: Record<string, string>;
  jdTab: JdTab | null;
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

/** Jobs › Job Fit: the jobs and practice on the left, the picked job's cards on the right. */
export function FitTab(p: FitTabProps) {
  const { jobs, fits, selected, t } = p;
  if (!jobs.length) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8 text-center">
        <BriefcaseBusiness className="mx-auto size-8 text-accent" aria-hidden />
        <p className="mt-3 font-bold text-ink">No jobs yet.</p>
        <p className="mt-1 text-sm text-muted">Add a job, then its job description, and Job Fit shows what the posting asks for and how ready you are.</p>
        <ButtonLink title="Add a job you applied for, are talking to, or want to save for later" href="/jobs/new" icon={<BriefcaseBusiness />} className="mt-4">
          Add a job
        </ButtonLink>
      </div>
    );
  }
  const { saved, open, closed } = splitJobs(jobs);
  const closedSelected = !p.adding && !!selected && isClosedJob(selected);
  const jobList = (list: readonly JobSummary[]) => (
    <ul className="space-y-0.5">
      {list.map((j) => {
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
  );
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="space-y-5 lg:sticky lg:top-32">
        <FoldCard storageKey="job-fit:jobs" title="Jobs" icon={<BriefcaseBusiness />} padded={false}>
          <nav aria-label="Jobs" className="p-2">
            {p.together ? (
              jobList(jobs)
            ) : (
              <>
                {jobList(open)}
                {saved.length ? (
                  <div className="mt-1 border-t border-line pt-1">
                    <p className="px-2.5 py-1.5 text-xs font-bold tracking-wide text-muted uppercase">Saved, not applied yet</p>
                    {jobList(saved)}
                  </div>
                ) : null}
                {closed.length ? (
                  <details open={closedSelected} className="group mt-1 border-t border-line pt-1">
                    <summary
                      title="Show or hide the closed jobs"
                      className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-bold tracking-wide text-muted uppercase hover:bg-surface-2"
                    >
                      <Archive className="size-3.5" aria-hidden />
                      Closed
                      <span className="rounded-full bg-surface-2 px-2 normal-case">{closed.length}</span>
                      <ChevronDown className="ml-auto size-4 transition group-open:rotate-180" aria-hidden />
                    </summary>
                    {jobList(closed)}
                  </details>
                ) : null}
              </>
            )}
          </nav>
        </FoldCard>
        {selected && t?.questions.length && !p.adding ? <PracticeCard roleId={selected.id} count={t.questions.length} /> : null}
      </div>

      <div className="min-w-0 space-y-5">
        {p.notices.error ? <Banner tone="error">{p.notices.error}</Banner> : null}
        {p.notices.added ? <Banner tone="ok">Job description added. Analyze it to see what it asks for.</Banner> : null}
        {p.notices.analyzed ? <Banner tone="ok">Analysis saved. The competencies and question ratings below are up to date.</Banner> : null}
        {p.notices.saved ? <Banner tone="ok">Competencies saved.</Banner> : null}
        {p.notices.organized === "1" ? <Banner tone="ok">The job description is organized as Markdown. Its wording is unchanged.</Banner> : null}
        {p.notices.organized === "0" ? <Banner tone="ok">The job description had nothing more to organize.</Banner> : null}
        {p.notices.deleted ? <Banner tone="ok">Best answer deleted.</Banner> : null}
        {p.adding ? (
          <FoldCard storageKey="job-fit:add-jd" title="Add a job description" icon={<FilePlus2 />}>
            <JobDescriptionForm jobs={p.jobOptions} />
          </FoldCard>
        ) : selected ? (
          <JobPane {...p} selected={selected} t={t} />
        ) : null}
      </div>
    </div>
  );
}

/** Practice for the picked job, in the left column so it is one click away whatever the view. */
function PracticeCard({ roleId, count }: { roleId: string; count: number }) {
  return (
    <FoldCard storageKey="job-fit:practice" id="practice" className="scroll-mt-32" title="Practice for this job" icon={<Mic />}>
      <form action={startTargetedPracticeAction.bind(null, roleId)} className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="mb-2">
            <SectionLabel className="mb-0">Answer methodology</SectionLabel>
          </legend>
          {METHODOLOGIES.map((m) => (
            <label
              key={m}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line-2 p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2"
            >
              <input type="radio" name="methodology" value={m} defaultChecked={m === DEFAULT_METHODOLOGY} className="mt-1 accent-[var(--accent)]" />
              <span>
                <span className="font-bold text-ink">{METHODOLOGY_LABELS[m]}</span>
                <span className="block text-xs text-muted">{METHODOLOGY_HINTS[m]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-xs text-muted">
          Only this job&apos;s {count} questions come up. High-relevance ones come up about twice as often, and each answer is scored with this job&apos;s
          competencies in mind.
        </p>
        <div className="flex flex-col gap-2 [&>*]:w-full [&>*]:justify-center">
          <SubmitButton title="Practice questions weighted to this job's competencies" icon={<Mic />} pending="Starting…">
            Start targeted practice
          </SubmitButton>
          <ButtonLink
            title="Flashcard drill of best answers for this job"
            href={`/library/drill?role=${roleId}`}
            variant="secondary"
            icon={<Layers />}
            className="w-full justify-center"
          >
            Drill best answers
          </ButtonLink>
        </div>
      </form>
    </FoldCard>
  );
}

function JobPane(p: FitTabProps & { selected: JobSummary }) {
  const { selected: j, t, fits } = p;
  const fit = fits.get(j.id);
  const readiness = fit?.readiness ?? null;
  const download = t?.jobDescription?.fileId ? `/api/jobs/${j.id}/files/${t.jobDescription.fileId}?download=1` : null;
  const postingActions = t?.jobDescription ? (
    <PostingActions
      roleId={j.id}
      originalName={t.jobDescription.fileName}
      originalHref={download}
      needsOrganizing={postingNeedsOrganizing(t.jobDescription.text)}
      returnTo="fit"
    />
  ) : null;
  const viewHrefs = { readiness: p.viewHref("readiness"), side: p.viewHref("side"), matrix: p.viewHref("matrix") };
  const side = p.view === "side" && !!readiness && !!t?.jobDescription?.text;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <CompanyBadge look={j.look} size="md" />
          <div className="min-w-0">
            <h2 className="text-xl font-extrabold text-ink">{j.title}</h2>
            <p className="text-sm text-muted">
              {[
                j.company,
                STAGE_LABELS[j.stage],
                j.hold ? (j.hold.round ? `${j.hold.round.name} paused` : "job paused") : null,
                t?.role.analyzedAt ? `analyzed ${dateFmt.format(t.role.analyzedAt)}${t.role.analyzedModel ? ` with ${t.role.analyzedModel}` : ""}` : null,
              ]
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
                  p.hasKey ? "The AI reads the job description and lists its competencies (uses your AI service)" : "Connect an AI service in Settings to analyze"
                }
                icon={<Sparkles />}
                pending="Starting…"
                disabled={!p.hasKey}
                variant={t.role.analyzedAt ? "secondary" : "primary"}
              >
                {t.role.analyzedAt ? "Analyze again" : "Analyze with AI"}
              </SubmitButton>
            </form>
          ) : null}
        </div>
      </div>

      {!t?.jobDescription ? (
        <FoldCard storageKey="job-fit:add-jd" title="Add this job's description" icon={<FilePlus2 />}>
          <p className="mb-4 text-sm text-muted">Then analyze it, and Job Fit shows the competencies it asks for and how ready you are on each.</p>
          <JobDescriptionForm jobs={p.jobOptions} fixedJob={j.id} />
        </FoldCard>
      ) : !readiness ? (
        <FoldCard storageKey="job-fit:jd-added" title={`Job description added ${dateFmt.format(t.jobDescription.addedAt)}`} icon={<FileText />}>
          <p className="text-sm text-muted">
            Not analyzed yet. Analyze with AI sends the job description and your bank&apos;s question wording (not your answers) to the AI. It lists
            the competencies the interviews will test, rates your questions against them and predicts up to ten you don&apos;t have yet.
            {!p.hasKey ? " Connect an AI service in Settings to analyze." : ""}
          </p>
          {t.role.analyzedAt && !t.role.competencies.length ? (
            <p className="mt-2 text-sm text-muted">The last analysis found no competencies. Add your own on the Competencies tab below, or analyze again.</p>
          ) : null}
        </FoldCard>
      ) : side ? (
        <SideBySideView
          posting={highlightPostingBlocks(
            t.jobDescription.text ?? "",
            t.coverage.map((c) => c.evidence),
          )}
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
            list: t.questions
              .filter((q) => q.competencies.some((x) => norm(x) === norm(c.name)))
              .map((q) => ({ id: q.id, text: q.text, status: questionStatus(q) })),
            href: p.questionHref({ comp: c.name, page: undefined }, "fit-questions"),
          }))}
          downloads={postingActions}
          editHref={`${jobFitHref(j.id, { view: "side" })}&jd=competencies#job-description`}
        />
      ) : p.view === "matrix" ? (
        <MatrixView t={t} rows={p.paged?.items ?? []} />
      ) : (
        <ReadinessView t={t} readiness={readiness} compHref={(name) => p.questionHref({ comp: name, page: undefined }, "fit-questions")} />
      )}

      {t?.jobDescription ? (
        <JobDescriptionCard
          roleId={j.id}
          t={t}
          postingActions={postingActions}
          jobOptions={p.jobOptions}
          initial={p.jdTab}
          showPosting={!side}
          editCompetencies={p.jdTab === "competencies" && !!p.notices.error}
        />
      ) : null}

      {t?.jobDescription && readiness && p.paged ? (
        t.questions.length ? (
          <FitQuestionsCard
            roleId={j.id}
            t={t}
            state={p.questions}
            paged={p.paged}
            details={p.details}
            verifiedFacts={p.verifiedFacts}
            here={p.here}
            panelParams={p.panelParams}
            hrefFor={p.questionHref}
            hidden={p.questionHidden}
          />
        ) : (
          <p className="text-sm">No questions in your bank were rated relevant to this job, and none were predicted.</p>
        )
      ) : null}
    </>
  );
}
