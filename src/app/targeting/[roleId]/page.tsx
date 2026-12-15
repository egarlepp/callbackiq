import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { notFound } from "next/navigation";
import { analyzeRoleAction, saveCompetenciesAction, startTargetedPracticeAction } from "../actions";
import { LibraryStatusChip } from "@/components/cited-answer";
import { BestAnswerPanel, bestPanelKey, pathWithout, type BestAnswerParams } from "@/components/best-answer-panel";
import { RowPanelToggle } from "@/components/row-panels";
import { SubmitButton } from "@/components/submit-button";
import { Layers, Mic, Save, Sparkles } from "lucide-react";
import { jobCrumbs } from "@/lib/links";
import {
  Banner,
  ButtonLink,
  CATEGORY_LABELS,
  CATEGORY_TONES,
  Chip,
  inputClass,
  METHODOLOGY_HINTS,
  METHODOLOGY_LABELS,
  PageHeader,
  SectionLabel,
  } from "@/components/ui";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { getLibraryEntryDetails, listVerifiedFacts } from "@/lib/services/library";
import { getRoleTargeting } from "@/lib/services/targeting";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const WEIGHT_LABELS: Record<number, string> = { 3: "Core", 2: "Important", 1: "Nice to have" };
const RELEVANCE_LABELS: Record<number, string> = { 3: "High", 2: "Medium", 1: "Low" };

export default async function RoleTargetingPage({
  params,
  searchParams,
}: {
  params: Promise<{ roleId: string }>;
  searchParams: Promise<{ error?: string; analyzed?: string; saved?: string } & BestAnswerParams & Record<string, string | string[] | undefined>>;
}) {
  const { roleId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const t = getRoleTargeting(ctx.database.db, roleId);
  if (!t) notFound();
  const { role, analysis, coverage, questions } = t;
  const hasKey = (await claudeStatus()).keySource !== null;
  const title = role.company ? `${role.title} at ${role.company}` : role.title;
  const details = getLibraryEntryDetails(
    ctx.database.db,
    questions.flatMap((q) => METHODOLOGIES.flatMap((m) => (q.library[m] ? [q.library[m].id] : []))),
  );
  const verifiedFacts = sp.bestEdit && details.has(sp.bestEdit) ? listVerifiedFacts(ctx.database.db) : [];
  const here = pathWithout(`/targeting/${role.id}`, sp, ["error", "analyzed", "saved"]);
  const panelParams: BestAnswerParams = { bestOpen: sp.bestOpen, bestEdit: sp.bestEdit, bestDone: sp.bestDone, bestError: sp.bestError };

  return (
    <>
      <PageHeader
        title={title}
        crumbs={[{ label: "Job descriptions", href: "/targeting" }, ...jobCrumbs({ id: role.id, title: role.title, company: role.company, companyId: role.companyId }).slice(1)]}
      >
        {role.analyzedAt
          ? `Analyzed ${dateFmt.format(role.analyzedAt)}${role.analyzedModel ? ` with ${role.analyzedModel}` : ""}.`
          : "Not analyzed yet."}{" "}
        <Link href="/targeting" className="font-semibold text-accent-text underline">All targets</Link>
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.analyzed ? <Banner tone="ok">Analysis saved. Your competencies and question ratings below are up to date.</Banner> : null}
      {sp.saved ? <Banner tone="ok">Competencies saved.</Banner> : null}
      {sp.bestDone === "deleted" ? <Banner tone="ok">Best answer deleted.</Banner> : null}

      {t.jobDescription ? (
        <section className="mb-8 flex flex-wrap items-center gap-4">
          <form action={analyzeRoleAction.bind(null, role.id)}>
            <SubmitButton title="Claude reads the job description and lists its competencies (uses your API key)" icon={<Sparkles />} pending="Analyzing… (up to a minute)" disabled={!hasKey} variant={role.analyzedAt ? "secondary" : "primary"}>
              {role.analyzedAt ? "Analyze again" : "Analyze with Claude"}
            </SubmitButton>
          </form>
          <p className="max-w-xl text-xs text-muted">
            Sends the job description and your bank&apos;s question wording (not your answers) to the Claude API. Analyzing again
            replaces the ratings and your competency edits; questions it predicted before stay in your bank.
            {!hasKey ? " Add a Claude API key in Settings to analyze." : ""}
          </p>
        </section>
      ) : (
        <Banner tone="info">This role has no job description. Add one on the <Link href="/targeting" className="font-semibold text-accent-text underline">Target a job</Link> page.</Banner>
      )}

      {analysis?.summary ? <p className="mb-8 max-w-3xl text-sm leading-relaxed">{analysis.summary}</p> : null}

      {coverage.length ? (
        <section className="mb-10">
          <h2 className="mb-1 text-lg font-bold text-ink">Coverage</h2>
          <p className="mb-3 text-sm text-muted">
            How ready you are on each competency: questions that test it, how many you have practiced and your rolling score on
            them, and how many have a verified best answer in your library.
          </p>
          <SortableTable
            id="cov"
            caption="Competency coverage"
            columns={[
              { key: "name", label: "Competency" },
              { key: "weight", label: "Weight" },
              { key: "questions", label: "Questions" },
              { key: "practiced", label: "Practiced" },
              { key: "score", label: "Score" },
              ...METHODOLOGIES.map((m) => ({ key: `best-${m}`, label: `Best answers: ${METHODOLOGY_LABELS[m]}` })),
            ]}
            rows={coverage.map((c) => ({
              key: c.name,
              sort: {
                name: c.name,
                weight: c.weight ?? 0,
                questions: c.questions,
                practiced: c.practiced,
                score: c.averageScore,
                ...Object.fromEntries(METHODOLOGIES.map((m) => [`best-${m}`, c.verifiedAnswers[m]])),
              },
              cells: {
                name: (
                  <>
                    <span className="font-bold text-ink">{c.name}</span>
                    {c.evidence ? <span className="block text-xs text-muted">“{c.evidence}”</span> : null}
                  </>
                ),
                weight: c.weight ? WEIGHT_LABELS[c.weight] : "Yours",
                questions: <span className={c.questions === 0 ? "font-bold text-product" : ""}>{c.questions}</span>,
                practiced: c.practiced,
                score: c.averageScore ?? "–",
                ...Object.fromEntries(METHODOLOGIES.map((m) => [`best-${m}`, c.verifiedAnswers[m]])),
              },
            }))}
          />
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-bold text-accent-text">Edit competencies</summary>
            <form action={saveCompetenciesAction.bind(null, role.id)} className="mt-3 max-w-md space-y-3">
              <textarea name="competencies" rows={Math.max(4, role.competencies.length + 1)} defaultValue={role.competencies.join("\n")} className={inputClass} aria-label="Competencies, one per line" />
              <p className="text-xs text-muted">One per line. A competency you add has no questions until you analyze again.</p>
              <SubmitButton title="Save your edits to the competencies" variant="secondary" icon={<Save />} pending="Saving…">Save competencies</SubmitButton>
            </form>
          </details>
        </section>
      ) : null}

      {questions.length ? (
        <section className="mb-10">
          <h2 className="mb-3 text-lg font-bold text-ink">Practice for this role</h2>
          <form action={startTargetedPracticeAction.bind(null, role.id)} className="mb-6 space-y-5 rounded-xl border border-line bg-surface p-6">
            <fieldset className="flex flex-wrap gap-6">
              <legend className="mb-3"><SectionLabel className="mb-0">Answer methodology</SectionLabel></legend>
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
              Only the {questions.length} questions below come up. High-relevance questions come up about twice as often as low ones, and
              each answer is scored with this role&apos;s competencies in mind.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <SubmitButton title="Practice questions weighted to this job's competencies" icon={<Mic />} pending="Starting…">Start targeted practice</SubmitButton>
              <ButtonLink title="Flashcard drill of best answers for this job" href={`/library/drill?role=${role.id}`} variant="secondary" icon={<Layers />}>
                Drill best answers for this role
              </ButtonLink>
            </div>
          </form>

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
                const detail = entry ? details.get(entry.id) : undefined;
                return detail
                  ? [
                      {
                        key: bestPanelKey(m),
                        defaultOpen: sp.bestOpen === detail.entry.id || sp.bestEdit === detail.entry.id,
                        content: <BestAnswerPanel detail={detail} here={here} tableId="tq" rowKey={q.id} params={panelParams} verifiedFacts={verifiedFacts} />,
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
                      return entry && details.has(entry.id) ? (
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
      ) : role.analyzedAt ? (
        <p className="text-sm">No questions in your bank were rated relevant to this role, and none were predicted.</p>
      ) : null}

      {t.jobDescription?.text ? (
        <details className="mb-8">
          <summary className="cursor-pointer text-sm font-bold text-accent-text">Job description</summary>
          <p className="mt-2 whitespace-pre-wrap rounded-md bg-surface-2 p-4 text-sm leading-relaxed">{t.jobDescription.text}</p>
        </details>
      ) : null}
    </>
  );
}
