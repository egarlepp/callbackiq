import { DetailKindPill } from "@/components/person-detail-ui";
import { ArrowLeft, BookOpen, Building2, CalendarDays, Clock, Layers, MessageSquare, Target, UserRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PrintButton } from "@/components/sheet-print-button";
import { Breadcrumbs, MetricCard, tableWrapClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { backToInterviewLabel, interviewHref, jobCrumbs } from "@/lib/links";
import { markedLines } from "@/lib/cheatsheet/model";
import type { SheetItem } from "@/lib/db/schema";
import { formatDate } from "@/lib/jobs/calendar";
import { countdown } from "@/lib/jobs/prep";
import { timeline, totalMinutes } from "@/lib/jobs/run-of-show";
import { CARD_SOURCE_LABELS } from "@/lib/services/interview-page";
import { interviewPath, loadInterview, peopleLine, whenLine } from "../shared";

const PRINT_CSS = `
@media print{
  body *{visibility:hidden}
  .dossier,.dossier *{visibility:visible}
  .dossier{position:absolute;left:0;top:0;width:100%}
  .dossier-noprint{display:none!important}
  .dossier section{break-inside:avoid-page}
}`;

const TOC = [
  ["summary", "Summary"],
  ["interviewer", "The interviewer"],
  ["company", "The company"],
  ["fit", "Role fit"],
  ["questions", "Likely questions"],
  ["ask", "Questions to ask"],
  ["plan", "Run of show"],
  ["logistics", "Logistics"],
] as const;

function H2({ id, icon, children }: { id: string; icon: ReactNode; children: ReactNode }) {
  return (
    <h2 id={id} className="mt-10 mb-3 flex scroll-mt-4 items-center gap-2.5 text-2xl font-extrabold text-ink [&_svg]:size-5 [&_svg]:text-accent-text">
      {icon}
      {children}
    </h2>
  );
}

const lineText = (it: SheetItem) => (it.label ? `${it.label}: ${it.text}` : it.text);

/** The interview page as one long read, with the interviewer first; prints cleanly. */
export default async function InterviewDossierPage({ params }: { params: Promise<{ roleId: string; roundId: string }> }) {
  const { roleId, roundId } = await params;
  const ctx = await requireUnlocked();
  const p = loadInterview(ctx.database.db, roleId, roundId);
  const s = p.sheet?.content.sections ?? {};
  const common = s.common ?? [];
  const companyLines = [...(s.snapshot ?? []), ...(s.sells ?? []), ...(s.news ?? [])];
  const base = interviewPath(p.job.id, p.round.id);
  const interviewerTitle = p.people.length > 1 ? "The interviewers" : "The interviewer";
  const marked = p.sheet ? markedLines(p.sheet.content) : 0;

  return (
    <div className="dossier grid items-start gap-8 lg:grid-cols-[13rem_minmax(0,52rem)_16rem]">
      <style>{PRINT_CSS}</style>
      <nav aria-label="Contents" className="dossier-noprint lg:sticky lg:top-[calc(var(--pinned-top,0px)+1rem)]">
        <div className="text-xs font-bold tracking-widest text-accent-text uppercase">Contents</div>
        <ol className="mt-3 space-y-0.5 text-sm">
          {TOC.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="block rounded-md px-3 py-1.5 font-semibold text-muted hover:bg-surface-2 hover:text-ink">
                {id === "interviewer" ? interviewerTitle : label}
              </a>
            </li>
          ))}
        </ol>
        <div className="mt-5 flex flex-col gap-2">
          <PrintButton />
          <Link href={base} title="Return to the interview page" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent-text">
            <ArrowLeft className="size-4" aria-hidden />
            {backToInterviewLabel(p.number)}
          </Link>
        </div>
      </nav>

      <article className="min-w-0 text-base leading-relaxed text-text">
        <Breadcrumbs className="dossier-noprint" items={[...jobCrumbs(p.job), { label: `Interview ${p.number}`, href: interviewHref(p.job.id, p.round.id) }]} />
        <div className="text-xs font-bold tracking-widest text-accent-text uppercase">
          {p.job.company ? `${p.job.company} · ` : ""}Interview {p.number} · {whenLine(p)}
        </div>
        <h1 id="summary" className="mt-2 scroll-mt-4 text-4xl leading-tight font-extrabold tracking-tight text-ink">
          Briefing: {p.round.name}
          {p.people.length ? ` with ${new Intl.ListFormat("en-US").format(p.people.map((x) => x.name))}` : ""}
          <span className="text-accent">.</span>
        </h1>
        <p className="mt-4 text-lg text-muted">
          {p.sheet?.content.headline || `${p.job.title}${p.job.company ? ` at ${p.job.company}` : ""}. ${p.round.name}${p.people.length ? ` with ${peopleLine(p)}` : ""}.`}
        </p>

        <H2 id="interviewer" icon={<UserRound />}>
          {interviewerTitle}
        </H2>
        {p.people.length ? (
          <div className="space-y-4">
            {p.people.map((x) => (
              <section key={x.id} className="grid overflow-hidden rounded-xl border border-line bg-surface md:grid-cols-2">
                <div className="bg-navy p-5 text-on-brand">
                  <div className="flex items-center gap-3">
                    <div className="grid size-14 shrink-0 place-items-center rounded-full bg-teal text-xl font-extrabold text-navy" aria-hidden>
                      {x.name
                        .split(/\s+/)
                        .map((w) => w[0])
                        .slice(0, 2)
                        .join("")
                        .toUpperCase()}
                    </div>
                    <div>
                      <div className="text-2xl font-extrabold text-white">{x.name}</div>
                      <div className="font-bold text-teal">{[x.profile?.headline ?? x.title, x.role].filter(Boolean).join(" · ") || "No profile yet"}</div>
                    </div>
                  </div>
                  {x.profile?.roles.length ? (
                    <ul className="mt-4 space-y-1 text-sm text-white">
                      {x.profile.roles.slice(0, 5).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-3 text-xs">
                    {x.profileAt ? `From their LinkedIn PDF, read ${formatDate(x.profileAt.toISOString().slice(0, 10), true)} · summary only` : "Add their LinkedIn profile on the cheat sheet page."}
                  </div>
                </div>
                <div className="space-y-3 p-5 text-sm">
                  {x.profile?.summary ? (
                    <div>
                      <div className="text-xs font-bold tracking-widest text-accent-text uppercase">Background</div>
                      <p className="mt-1 text-ink">{x.profile.summary}</p>
                    </div>
                  ) : null}
                  {x.profile?.insights?.cares.length ? (
                    <div>
                      <div className="text-xs font-bold tracking-widest text-accent-text uppercase">Likely to care about</div>
                      <ul className="mt-1 list-disc pl-4 text-ink" title="The AI's reading of their profile, not something they said">
                        {x.profile.insights.cares.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {x.profile?.insights?.common.length ? (
                    <div>
                      <div className="text-xs font-bold tracking-widest text-accent-text uppercase">In common with you</div>
                      <ul className="mt-1 list-disc pl-4 text-ink">
                        {x.profile.insights.common.map((c) => (
                          <li key={c.text}>{c.text}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {common.length ? (
                    <div>
                      <div className="text-xs font-bold tracking-widest text-accent-text uppercase">Common ground</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {common.map((c, i) => (
                          <span key={i} className="rounded-full bg-people-soft px-2.5 py-1 text-ink">
                            {lineText(c)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {p.shared[x.id]?.length ? (
                    <div>
                      <div className="text-xs font-bold tracking-widest text-accent-text uppercase">What they&rsquo;ve shared</div>
                      <ul className="mt-1.5 space-y-1">
                        {(p.shared[x.id] ?? []).map((d) => (
                          <li key={d.id} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-x-2">
                            <DetailKindPill kind={d.kind} />
                            <span className="text-ink">{d.detail}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {!x.profile?.summary && !common.length && !p.shared[x.id]?.length ? <p className="text-muted">Nothing more on them yet.</p> : null}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <p className="text-muted">No interviewers on this interview yet.</p>
        )}

        <H2 id="company" icon={<Building2 />}>
          The company
        </H2>
        {p.job.about ? <p>{p.job.about}</p> : null}
        {companyLines.length ? (
          <ul className="mt-3 list-disc space-y-1 pl-5">
            {companyLines.map((it, i) => (
              <li key={i}>
                {lineText(it)}
                {it.sources.length ? <sup className="ml-0.5 text-accent-text">{it.sources.map((n) => n + 1).join(",")}</sup> : null}
              </li>
            ))}
          </ul>
        ) : !p.job.about ? (
          <p className="text-muted">No company notes yet. A cheat sheet or company research fills this in.</p>
        ) : null}

        <H2 id="fit" icon={<Target />}>
          Role fit
        </H2>
        {p.coverage.length ? (
          <div className={tableWrapClass}>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-surface-2 text-left">
                  <th className="px-3 py-2.5">They want</th>
                  <th className="px-3 py-2.5">Questions</th>
                  <th className="px-3 py-2.5">Practiced</th>
                  <th className="px-3 py-2.5">Verified answers</th>
                </tr>
              </thead>
              <tbody>
                {p.coverage.map((c) => {
                  const verified = c.verifiedAnswers.classic + c.verifiedAnswers.demo;
                  return (
                    <tr key={c.name} className="border-t border-line">
                      <td className="px-3 py-2.5 font-semibold text-ink">{c.name}</td>
                      <td className="px-3 py-2.5">{c.questions}</td>
                      <td className="px-3 py-2.5">
                        {c.practiced}
                        {c.averageScore !== null ? ` · avg ${Math.round(c.averageScore)}` : ""}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${verified ? "bg-people-soft text-people" : "bg-product-soft text-product"}`}>
                          {verified ? `${verified} verified` : "Gap"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted">Analyze the job description under Targeting to see the competencies and how your answers cover them.</p>
        )}
        {(s.risks ?? []).length ? (
          <div className="mt-3 rounded-xl bg-danger-soft p-4 text-sm text-ink">
            <strong className="text-danger">Knockout risks, own them first.</strong>
            <ul className="mt-1 list-disc pl-5">
              {(s.risks ?? []).map((r, i) => (
                <li key={i}>{lineText(r)}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <H2 id="questions" icon={<Layers />}>
          Likely questions and your best answers
        </H2>
        {p.cards.length ? (
          <div className="space-y-3">
            {p.cards.map((c) => (
              <section key={c.key} className="rounded-xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <strong className="text-ink">{c.question}</strong>
                  <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-accent-text">{CARD_SOURCE_LABELS[c.source]}</span>
                </div>
                <p className="mt-1.5 text-[15px] text-muted">{c.best?.text ?? c.sheetText ?? "No best answer yet."}</p>
              </section>
            ))}
          </div>
        ) : (
          <p className="text-muted">No likely questions yet.</p>
        )}

        <H2 id="ask" icon={<MessageSquare />}>
          Questions to ask
        </H2>
        {p.askQuestions.length ? (
          <ol className="list-decimal space-y-1 pl-6">
            {p.askQuestions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
        ) : (
          <p className="text-muted">None yet. Add them on the interview page.</p>
        )}

        <H2 id="plan" icon={<Clock />}>
          Run of show · {totalMinutes(p.runOfShow)} minutes
        </H2>
        <ol className="space-y-2">
          {timeline(p.runOfShow).map((seg, i) => (
            <li key={i} className="grid grid-cols-[5rem_1fr] gap-3">
              <span className="font-extrabold text-ink">
                {seg.start}–{seg.end}
              </span>
              <span>
                <strong className="text-ink">{seg.title}.</strong> {seg.land}
              </span>
            </li>
          ))}
        </ol>

        <H2 id="logistics" icon={<CalendarDays />}>
          Logistics
        </H2>
        <p>
          {whenLine(p)}
          {p.people.length ? `, with ${peopleLine(p)}` : ""}.{p.round.notes ? ` ${p.round.notes}` : ""}
        </p>
      </article>

      <aside className="dossier-noprint space-y-3 text-sm lg:sticky lg:top-[calc(var(--pinned-top,0px)+1rem)]">
        <MetricCard
          label={p.paused ? "On hold" : p.isPast ? "Took place" : "Starts"}
          icon={<Clock />}
          value={p.paused ? "Paused" : countdown(p.today, p.round.date)}
          detail={`Prep ${p.prep.filter((x) => x.done).length} of ${p.prep.length} done`}
        />
        {p.sheet?.sources.length ? (
          <div className="rounded-xl border border-line bg-surface p-4">
            <div className="text-xs font-bold tracking-widest text-accent-text uppercase">Sources</div>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              {p.sheet.sources.map((src, i) => (
                <li key={i}>
                  <a href={src.url} target="_blank" rel="noreferrer noopener" className="text-accent-text hover:underline">
                    {src.title}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        {marked ? (
          <div className="rounded-xl bg-product-soft p-4">
            <div className="font-bold text-product">
              {marked} {marked === 1 ? "line" : "lines"} to check
            </div>
            <div className="mt-1 text-ink">Marked on the cheat sheet: a detail to fill in, or a line without a source or verified fact.</div>
            <Link href={`/jobs/${p.job.id}/sheet/${p.round.id}`} className="mt-1 inline-flex items-center gap-1 font-bold text-accent-text">
              <BookOpen className="size-3.5" aria-hidden />
              Open the cheat sheet
            </Link>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
