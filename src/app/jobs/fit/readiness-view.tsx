import { FoldCard } from "@/components/fold-card";
import { titleCase } from "@/lib/text/title-case";
import { ChevronRight, Gauge, ListChecks, MessagesSquare, Mic, Star, Target, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { MetricCard } from "@/components/ui";
import { competencyPercent, FIT_WEIGHT_LABELS, type JobReadiness } from "@/lib/jobs/fit";
import type { RoleTargeting } from "@/lib/services/targeting";
import { FitMeter } from "./fit-meter";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const bestCount = (c: RoleTargeting["coverage"][number]) => Object.values(c.verifiedAnswers).reduce((a, b) => a + b, 0);

/** Job Fit, view 1: the numbers, the gaps, then one card per competency. */
export function ReadinessView({ t, readiness, compHref }: { t: RoleTargeting; readiness: JobReadiness; compHref: (name: string) => string }) {
  const core = t.coverage.filter((c) => c.weight === 3).length;
  const predicted = t.questions.filter((q) => q.predicted).length;
  const practiced = t.questions.filter((q) => q.seenCount > 0);
  const scores = practiced.map((q) => q.rollingScore).filter((s): s is number => s !== null);
  const verified = t.questions.filter((q) => Object.values(q.library).some((e) => e?.status === "verified" && !e.stale)).length;
  return (
    <div className="space-y-5">
      <FoldCard
        storageKey="job-fit:readiness"
        title="Readiness"
        icon={<Gauge />}
        actions={t.role.analyzedAt ? <span className="text-xs text-muted">Analyzed {dateFmt.format(t.role.analyzedAt)}</span> : null}
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <MetricCard
              label="Readiness"
              value={`${readiness.percent}%`}
              detail={<FitMeter percent={readiness.percent} label="Readiness" bare className="mt-1.5" />}
              icon={<Target />}
            />
            <MetricCard label="Competencies" value={readiness.total} detail={core ? `${core} core` : "None marked core"} icon={<ListChecks />} />
            <MetricCard
              label="Questions"
              value={t.questions.length}
              detail={predicted ? `${predicted} predicted from the posting` : "That test them"}
              icon={<MessagesSquare />}
            />
            <MetricCard
              label="Practiced"
              value={practiced.length}
              detail={scores.length ? `Average score ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}` : "Not yet"}
              icon={<Mic />}
            />
            <MetricCard label="Best answers" value={verified} detail="Verified and up to date" icon={<Star />} />
          </div>

          {readiness.gaps.length ? (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm">
              <TriangleAlert className="size-4 text-danger" aria-hidden />
              <span className="font-bold text-danger">{plural(readiness.gaps.length, "competency has", "competencies have")} no questions yet</span>
              <span className="text-muted">
                {readiness.gaps.map(titleCase).join(", ")}. Analyze again to have Claude predict questions, or add your own in the{" "}
                <Link href="/questions" className="font-semibold text-accent-text underline">
                  Question bank
                </Link>{" "}
                and tag them with this job.
              </span>
            </div>
          ) : null}

          {t.analysis?.summary ? <p className="text-sm leading-relaxed">{t.analysis.summary}</p> : null}
        </div>
      </FoldCard>

      <FoldCard
        storageKey="job-fit:competencies"
        title="Competencies"
        icon={<Target />}
        actions={<span className="text-xs text-muted">{plural(t.coverage.length, "competency", "competencies")}, weighted</span>}
      >
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {t.coverage.map((c) => {
            const pct = competencyPercent(c);
            const best = bestCount(c);
            return (
              <li key={c.name} className="flex flex-col rounded-xl border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <span className="font-bold text-ink">{titleCase(c.name)}</span>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${c.weight === 3 ? "bg-accent/15 text-accent-text" : "border border-line-2 text-muted"}`}
                  >
                    {c.weight ? FIT_WEIGHT_LABELS[c.weight] : "Yours"}
                  </span>
                </div>
                {c.evidence ? <p className="mt-1 text-xs text-muted italic">“{c.evidence}”</p> : null}
                <FitMeter percent={pct} label={`${titleCase(c.name)} readiness`} bare className="mt-3" />
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  <span>
                    <b className="text-ink">{c.questions}</b> {c.questions === 1 ? "question" : "questions"}
                  </span>
                  <span>
                    <b className="text-ink">{c.practiced}</b> practiced
                  </span>
                  <span>
                    score <b className="text-ink">{c.averageScore ?? "–"}</b>
                  </span>
                  <span>
                    <b className="text-ink">{best}</b> best {best === 1 ? "answer" : "answers"}
                  </span>
                </p>
                <div className="mt-auto pt-3 text-sm">
                  {c.questions ? (
                    <Link
                      href={compHref(c.name)}
                      title={`Show the questions that test ${titleCase(c.name)}`}
                      className="inline-flex items-center gap-1 font-bold text-accent-text hover:underline"
                    >
                      See these {c.questions} <ChevronRight className="size-4" aria-hidden />
                    </Link>
                  ) : (
                    <span className="font-bold text-danger">No questions yet</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </FoldCard>
    </div>
  );
}
