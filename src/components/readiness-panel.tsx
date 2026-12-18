import { ArrowRight, Check, CircleDashed, FileUser, MessagesSquare, NotebookTabs, Repeat2, Target, UsersRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { CornerIcon } from "@/components/ui";
import { formatTime, relativeDay, weekdayShort } from "@/lib/jobs/calendar";
import { interviewHref } from "@/lib/links";
import { CHECK_NAMES, type ReadinessCheckKey, type ReadinessSummary } from "@/lib/services/readiness";

/*
 * Home banner, Readiness view: one card per upcoming interview with how much
 * prep material is in place and the next gap to close. Colors checked on navy.
 */

const CHECK_ICONS: Record<ReadinessCheckKey, ReactNode> = {
  sheet: <NotebookTabs aria-hidden />,
  people: <UsersRound aria-hidden />,
  practiced: <Repeat2 aria-hidden />,
  ask: <MessagesSquare aria-hidden />,
  cv: <FileUser aria-hidden />,
};

const tone = (pct: number) => (pct >= 75 ? { text: "text-teal", bar: "bg-teal" } : pct >= 40 ? { text: "text-[#F2C46B]", bar: "bg-[#F2C46B]" } : { text: "text-[#F08A7E]", bar: "bg-[#F08A7E]" });

export const READINESS_ASIDE = "Cheat sheet · interviewer profiles · likely questions practiced · questions to ask · CV";

export function ReadinessPanel({ readiness, today }: { readiness: ReadinessSummary; today: string }) {
  const { interviews } = readiness;
  if (!interviews.length) return null;
  const cols = interviews.length === 3 ? "lg:grid-cols-[repeat(3,minmax(0,1fr))_220px]" : interviews.length === 2 ? "lg:grid-cols-[repeat(2,minmax(0,1fr))_220px]" : "lg:grid-cols-[minmax(0,1fr)_220px]";
  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${cols}`}>
      {interviews.map((r) => {
        const e = r.event;
        const who = e.company ?? e.title;
        const t = tone(r.percent);
        return (
          <div key={e.id} className="flex flex-col rounded-xl border border-navy-line bg-navy-2/70 p-4">
            <Link href={interviewHref(e.roleId, e.id)} className="flex items-center gap-2.5 hover:underline">
              <CompanyBadge look={e.look} size="md" label={who} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold text-white">
                  {who} <span className="font-semibold text-on-brand">· {e.name}</span>
                </span>
                <span className="block text-xs text-on-brand-muted">
                  {weekdayShort(e.date)}
                  {e.time ? ` ${formatTime(e.time)}` : ""} · {relativeDay(today, e.date).toLowerCase()}
                </span>
              </span>
            </Link>
            <div className="mt-3 flex items-center gap-3" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.percent} aria-label={`${who} readiness`}>
              <span className={`text-3xl leading-none font-extrabold ${t.text}`}>{r.percent}%</span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-navy-line">
                <span className={`block h-full rounded-full ${t.bar}`} style={{ width: `${r.percent}%` }} />
              </span>
            </div>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {r.checks.map((c) => (
                <li key={c.key}>
                  <Link
                    href={c.href}
                    title={CHECK_NAMES[c.key]}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold [&_svg]:size-3.5 ${
                      c.value >= 1 ? "bg-teal/15 text-teal" : "border border-dashed border-navy-trace text-on-brand-muted hover:text-white"
                    }`}
                  >
                    {c.value >= 1 ? <Check aria-hidden /> : CHECK_ICONS[c.key]}
                    {c.label}
                  </Link>
                </li>
              ))}
            </ul>
            {r.next ? (
              <Link href={r.next.href} className="mt-auto inline-flex items-center gap-1.5 pt-3 text-xs font-bold text-teal hover:underline">
                <ArrowRight className="size-3.5" aria-hidden />
                Next: {r.next.todo}
              </Link>
            ) : (
              <span className="mt-auto inline-flex items-center gap-1.5 pt-3 text-xs font-bold text-teal">
                <Check className="size-3.5" aria-hidden />
                Everything in place
              </span>
            )}
          </div>
        );
      })}
      <div className="relative flex flex-col justify-between gap-3 rounded-xl border border-navy-line bg-navy/60 p-4 [&>*:not([aria-hidden])]:relative">
        <CornerIcon icon={<Target />} onBrand />
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.14em] text-on-brand-muted uppercase">
            <Target className="size-3.5 text-teal" aria-hidden />
            Next {interviews.length === 1 ? "interview" : `${interviews.length} interviews`}</div>
          <div className="mt-1 text-3xl font-extrabold text-white">{readiness.average}%</div>
          <div className="text-xs">ready on average</div>
        </div>
        {readiness.weakest ? (
          <div className="flex items-start gap-1.5 text-xs">
            <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-[#F2C46B]" aria-hidden />
            Most missing: {CHECK_NAMES[readiness.weakest].toLowerCase()}
          </div>
        ) : null}
      </div>
    </div>
  );
}
