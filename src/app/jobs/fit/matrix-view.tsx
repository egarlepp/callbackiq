import Link from "next/link";
import { LibraryStatusChip } from "@/components/cited-answer";
import { tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { FIT_WEIGHT_LABELS } from "@/lib/jobs/fit";
import type { RoleTargeting, TargetQuestion } from "@/lib/services/targeting";

export const MATRIX_FILTERS = [
  { id: "all", label: "All questions", title: "Every question that tests this job's competencies" },
  { id: "unpracticed", label: "Not practiced", title: "Questions you have not practiced yet" },
  { id: "nobest", label: "No best answer", title: "Questions with no verified best answer yet" },
] as const;
export type MatrixFilter = (typeof MATRIX_FILTERS)[number]["id"];

const norm = (s: string) => s.trim().toLowerCase();
const hasBest = (q: TargetQuestion) => Object.values(q.library).some((e) => e?.status === "verified" && !e.stale);

/** A practiced question's cell gets darker as its score rises; an unpracticed one is grey. */
function cellClass(q: TargetQuestion): string {
  if (q.seenCount === 0 || q.rollingScore === null) return "bg-line text-muted";
  if (q.rollingScore >= 75) return "bg-accent text-on-accent";
  if (q.rollingScore >= 55) return "bg-accent/60 text-ink";
  return "bg-accent/25 text-ink";
}

/** Job Fit, view 3: questions down, competencies across. An empty column is a gap. */
export function MatrixView({ t, filter, filterHref }: { t: RoleTargeting; filter: MatrixFilter; filterHref: (f: MatrixFilter) => string }) {
  const rows = t.questions.filter((q) => (filter === "unpracticed" ? q.seenCount === 0 : filter === "nobest" ? !hasBest(q) : true));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Which questions" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
          {MATRIX_FILTERS.map((f) => (
            <Link
              key={f.id}
              href={filterHref(f.id)}
              title={f.title}
              aria-current={f.id === filter ? "true" : undefined}
              className={`rounded-md px-3 py-1.5 text-xs font-bold ${f.id === filter ? "bg-thead text-white" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
            >
              {f.label}
              {f.id === "all" ? ` (${t.questions.length})` : ""}
            </Link>
          ))}
        </nav>
        <span className="text-xs text-muted">Darker cell: practiced with a higher score. Grey: not practiced yet.</span>
      </div>
      <div className={tableWrapClass}>
        <table className={tableClass}>
          <caption className="sr-only">Questions against competencies</caption>
          <thead>
            <tr>
              <th className={`${thClass} min-w-72`}>Question</th>
              {t.coverage.map((c) => (
                <th key={c.name} className={`${thClass} w-28 align-bottom text-xs whitespace-normal`}>
                  {c.name}
                  <span className="block font-semibold opacity-70">{c.weight ? FIT_WEIGHT_LABELS[c.weight] : "Yours"}</span>
                </th>
              ))}
              <th className={thClass}>Best answer</th>
              <th className={thClass}>Score</th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((q) => (
                <tr key={q.id}>
                  <td className={tdClass}>{q.text}</td>
                  {t.coverage.map((c) => (
                    <td key={c.name} className={`${tdClass} text-center`}>
                      {q.competencies.some((x) => norm(x) === norm(c.name)) ? (
                        <span
                          className={`inline-flex h-6 w-8 items-center justify-center rounded-md text-xs font-extrabold ${cellClass(q)}`}
                          title={`${c.name}: ${q.seenCount ? `practiced ${q.seenCount}×, score ${Math.round(q.rollingScore ?? 0)}` : "not practiced yet"}`}
                        >
                          ●
                        </span>
                      ) : null}
                    </td>
                  ))}
                  <td className={tdClass}>
                    <span className="flex flex-col items-start gap-1">
                      {Object.values(q.library).map((e) => (e ? <LibraryStatusChip key={e.id} status={e.status} stale={e.stale} /> : null))}
                      {!Object.keys(q.library).length ? <span className="text-xs text-muted">None yet</span> : null}
                    </span>
                  </td>
                  <td className={tdClass}>{q.seenCount ? Math.round(q.rollingScore ?? 0) : "–"}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td className={`${tdClass} text-muted`} colSpan={t.coverage.length + 3}>
                  No questions match.
                </td>
              </tr>
            )}
            <tr className="bg-surface-2">
              <td className={`${tdClass} font-bold`}>Covered</td>
              {t.coverage.map((c) => (
                <td key={c.name} className={`${tdClass} text-center`}>
                  <span
                    className={`inline-flex rounded-md px-1.5 py-0.5 text-xs font-extrabold ${c.questions ? "bg-people-soft text-people" : "bg-danger-soft text-danger"}`}
                    title={c.questions ? `${c.practiced} of ${c.questions} questions practiced` : "No question tests this yet"}
                  >
                    {c.questions ? `${c.practiced}/${c.questions}` : "0"}
                  </span>
                </td>
              ))}
              <td className={tdClass} colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
