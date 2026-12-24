import { ArrowRight, BriefcaseBusiness, CircleCheck, Hourglass, TrendingUp } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { stageLook } from "@/components/status-pill";
import { CornerIcon } from "@/components/ui";
import type { JobStage } from "@/lib/db/schema";
import { OUTCOME_LABELS, STAGE_LABELS } from "@/lib/jobs/labels";
import { jobHref } from "@/lib/links";
import { QUIET_AFTER_DAYS, type PipelineJob, type PipelineStage, type PipelineSummary } from "@/lib/services/pipeline";

/*
 * Home banner, bottom: every job by hiring stage. Stages with no jobs are left
 * out. Server-rendered on the navy banner; colors are checked against navy.
 */

const MAX_BADGES = 4;
const MAX_NAMES = 3;

const COUNT_TONE: Record<JobStage, string> = {
  saved: "text-on-brand-muted",
  applied: "text-white",
  screen: "text-teal",
  onsite: "text-teal",
  offer: "text-[#F2C46B]",
  closed: "text-on-brand-muted",
};

const name = (j: PipelineJob) => j.company ?? j.title;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function stageNote(s: PipelineStage): string {
  if (s.stage === "saved") return "Not applied yet";
  if (s.stage === "applied") {
    const d = s.oldestWaitDays ?? 0;
    return d === 0 ? "Added today" : `${s.jobs.length === 1 ? "Waiting" : "Oldest waiting"} ${plural(d, "day")}`;
  }
  if (s.stage === "closed") {
    return s.outcomes.length ? s.outcomes.map((o) => `${o.count} ${OUTCOME_LABELS[o.outcome].toLowerCase()}`).join(" · ") : "No outcome recorded";
  }
  return `${s.reachedPct ?? 0}% of your jobs got this far`;
}

function StageCell({ s, last }: { s: PipelineStage; last: boolean }) {
  const shown = s.jobs.slice(0, MAX_NAMES);
  const StageIcon = stageLook(s.stage).icon;
  return (
    <div className="relative bg-navy/80 px-4.5 py-4">
      {last ? null : (
        <ArrowRight
          className="absolute top-1/2 -right-3.5 z-10 hidden size-7 -translate-y-1/2 rounded-full bg-navy-2 p-1.5 text-teal ring-1 ring-navy-line lg:block"
          aria-hidden
        />
      )}
      <CornerIcon icon={<StageIcon />} onBrand />
      <div className="relative flex items-center gap-1.5 text-[11px] font-bold tracking-[0.14em] text-on-brand-muted uppercase">
        <StageIcon className="size-3.5 text-teal" aria-hidden />
        {STAGE_LABELS[s.stage]}
      </div>
      <div className="relative">
        <div className="mt-1 flex items-end gap-3">
          <span className={`text-4xl leading-none font-extrabold ${COUNT_TONE[s.stage]}`}>{s.jobs.length}</span>
          <span className="mb-0.5 flex -space-x-1">
            {s.jobs.slice(0, MAX_BADGES).map((j) => (
              <CompanyBadge key={j.id} look={j.look} label={name(j)} />
            ))}
          </span>
        </div>
        <div className="mt-2 truncate text-xs">
          {shown.map((j, i) => (
            <span key={j.id}>
              {i ? ", " : ""}
              <Link href={jobHref(j.id)} className="hover:text-white hover:underline" title={`${name(j)} · ${j.title}`}>
                {name(j)}
              </Link>
            </span>
          ))}
          {s.jobs.length > MAX_NAMES ? ` +${s.jobs.length - MAX_NAMES} more` : ""}
        </div>
        <div className="mt-1 text-xs text-on-brand-muted">{stageNote(s)}</div>
      </div>
    </div>
  );
}

/** The header line for the pipeline view: counts and the usual pace. */
export function pipelineAside(pipeline: PipelineSummary): string {
  return [
    pipeline.saved ? `${pipeline.saved} saved` : null,
    plural(pipeline.total, "job"),
    `${pipeline.active} active`,
    pipeline.medianDaysBetweenStages === null
      ? null
      : pipeline.medianDaysBetweenStages === 0
        ? "stages usually change the same day"
        : `median ${plural(pipeline.medianDaysBetweenStages, "day")} between stages`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Every job by stage; stages with no jobs are left out. Renders nothing with no jobs. */
export function PipelinePanel({ pipeline }: { pipeline: PipelineSummary }) {
  if (!pipeline.stages.length) return null;
  const { stages, quiet } = pipeline;
  const cols = {
    "--pipeline-cols": `repeat(${stages.length}, minmax(0, 1fr)) 260px`,
  } as CSSProperties;

  return (
    <div
      style={cols}
      className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-navy-line bg-navy-line sm:grid-cols-3 lg:[grid-template-columns:var(--pipeline-cols)]"
    >
      {stages.map((s, i) => (
        <StageCell key={s.stage} s={s} last={i === stages.length - 1} />
      ))}
      <div className="flex flex-col justify-center gap-2.5 bg-navy-2/70 px-4.5 py-4 text-sm">
        {quiet ? (
          <Link href={jobHref(quiet.id)} className="flex items-start gap-2 hover:underline">
            <Hourglass className="mt-0.5 size-4 shrink-0 text-[#F2C46B]" aria-hidden />
            <span>
              <b className="text-white">{name(quiet)}</b> quiet {plural(quiet.days, "day")}
            </span>
          </Link>
        ) : (
          <div className="flex items-start gap-2">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-teal" aria-hidden />
            <span>Every active job moved in the last {QUIET_AFTER_DAYS} days</span>
          </div>
        )}
        {pipeline.avgRounds !== null ? (
          <div className="flex items-start gap-2">
            <TrendingUp className="mt-0.5 size-4 shrink-0 text-teal" aria-hidden />
            <span>
              <b className="text-white">{pipeline.avgRounds}</b> {pipeline.avgRounds === 1 ? "round" : "rounds"} per job on average
            </span>
          </div>
        ) : null}
        <Link href="/jobs" className="inline-flex items-center gap-1.5 font-bold text-teal hover:underline">
          <BriefcaseBusiness className="size-4" aria-hidden />
          Open Jobs
        </Link>
      </div>
    </div>
  );
}
