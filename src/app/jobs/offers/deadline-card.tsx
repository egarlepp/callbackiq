import { AlarmClock, CalendarClock, CircleAlert, Handshake, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { FoldCard } from "@/components/fold-card";
import { ButtonLink } from "@/components/ui";
import { daysBetween, formatDate, weekdayShort } from "@/lib/jobs/calendar";
import type { CompanyLook } from "@/lib/jobs/company-look";
import { daysLeftLabel, deadlineClash, deadlineDays, SOON_DAYS } from "@/lib/jobs/offer";
import { jobHref, offerHref, possessive, practiceSetupHref } from "@/lib/links";
import type { JobInterviewAhead, OfferSummary } from "@/lib/services/offers";

/** A label with fewer days than this to sit in is written beside its bar instead. */
const ROOM = 5;

function Lane({ look, company, sub, href, days, children }: { look: CompanyLook; company: string; sub: string; href: string; days: readonly string[]; children: ReactNode }) {
  return (
    <div className="contents">
      <Link href={href} title={`Open ${company}`} className="group flex min-w-0 items-center gap-2.5 py-2 pr-4">
        <CompanyBadge look={look} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold text-ink group-hover:underline">{company}</span>
          <span className="block truncate text-xs text-muted">{sub}</span>
        </span>
      </Link>
      <div className="grid items-center" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((d, i) => (
          <span key={d} aria-hidden className={`h-full border-l border-line ${isWeekend(d) ? "bg-surface-2" : ""}`} style={{ gridRow: 1, gridColumn: i + 1 }} />
        ))}
        {children}
      </div>
    </div>
  );
}

const isWeekend = (date: string) => ["Sat", "Sun"].includes(weekdayShort(date));
const pill = "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-bold whitespace-nowrap";

/** When each offer has to be answered, beside the interviews still ahead at jobs that have not made one. */
export function DeadlineCard({ offers, interviews, today }: { offers: readonly OfferSummary[]; interviews: readonly JobInterviewAhead[]; today: string }) {
  const due = offers.map((o) => ({ ...o, answerBy: o.terms.answerBy }));
  const days = deadlineDays(today, [...due.flatMap((o) => (o.answerBy ? [o.answerBy] : [])), ...interviews.map((i) => i.date)]);
  const next = due.find((o) => o.answerBy);
  const clash = deadlineClash(due, interviews, today);
  /** The 1-based column of a date, kept inside the strip. */
  const column = (date: string) => Math.min(days.length, Math.max(1, daysBetween(today, date) + 1));

  return (
    <FoldCard
      storageKey="offers-deadlines"
      title="Deadlines"
      icon={<CalendarClock />}
      summary={next?.answerBy ? `Next: ${next.company}, ${formatDate(next.answerBy)} · ${daysLeftLabel(today, next.answerBy)}` : "No answer-by dates yet"}
    >
      <div className="relative overflow-x-auto">
        <div className="grid min-w-[44rem]" style={{ gridTemplateColumns: "230px minmax(0, 1fr)" }}>
          <span />
          <div aria-hidden className="grid pb-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((d, i) => (
              <span key={d} title={formatDate(d)} className={`text-center text-xs leading-tight ${i === 0 ? "font-extrabold text-accent-text" : "text-muted"}`}>
                <span className="block text-[10px]">{weekdayShort(d).charAt(0)}</span>
                {Number(d.slice(8))}
              </span>
            ))}
          </div>
          {due.map((o) => {
            const tone = o.answerBy && daysBetween(today, o.answerBy) <= SOON_DAYS ? "bg-danger-soft text-danger" : "bg-product-soft text-product";
            const end = o.answerBy ? column(o.answerBy) : 0;
            const label = o.answerBy ? `Answer by ${formatDate(o.answerBy)} · ${daysLeftLabel(today, o.answerBy)}` : null;
            return (
              <Lane key={o.roleId} look={o.look} company={o.company} sub="Offer" href={offerHref(o.roleId)} days={days}>
                {label === null ? (
                  <span className="z-10 text-xs text-muted" style={{ gridRow: 1, gridColumn: "1 / -1" }}>
                    <span className="bg-surface px-2">No answer-by date yet</span>
                  </span>
                ) : (
                  <>
                    <span className={`z-10 ${pill} ${tone}`} style={{ gridRow: 1, gridColumn: `1 / ${end + 1}` }}>
                      {end >= ROOM * (days.length / 14) ? (
                        <>
                          <AlarmClock className="size-3.5 shrink-0" aria-hidden />
                          {label}
                        </>
                      ) : null}
                    </span>
                    {end < ROOM * (days.length / 14) ? (
                      <span className="z-10 pl-2 text-xs font-bold whitespace-nowrap text-ink" style={{ gridRow: 1, gridColumn: `${end + 1} / -1` }}>
                        {label}
                      </span>
                    ) : null}
                  </>
                )}
              </Lane>
            );
          })}
          {interviews.map((i) => {
            const at = column(i.date);
            const before = at > days.length / 2;
            return (
              <Lane key={i.roleId} look={i.look} company={i.company} sub="Still interviewing" href={jobHref(i.roleId)} days={days}>
                <span className={`z-10 ${pill} justify-center bg-process-soft !px-0 text-process`} style={{ gridRow: 1, gridColumn: at }}>
                  <Users className="size-3.5 shrink-0" aria-hidden />
                </span>
                <span
                  className={`z-10 px-2 text-xs font-bold whitespace-nowrap text-ink ${before ? "text-right" : ""}`}
                  style={{ gridRow: 1, gridColumn: before ? `1 / ${at}` : `${at + 1} / -1` }}
                >
                  {i.name}, {formatDate(i.date)}
                </span>
              </Lane>
            );
          })}
        </div>
      </div>
      {clash ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-product-soft px-4 py-3 text-sm text-ink">
          <CircleAlert className="size-5 shrink-0 text-product" aria-hidden />
          <span className="min-w-60 flex-1">
            <strong>
              {possessive(clash.offer.company)} deadline is {clash.days === 0 ? "the same day as" : clash.days === 1 ? "a day before" : `${clash.days} days before`} {possessive(clash.interview.company)} {clash.interview.name}.
            </strong>{" "}
            Asking {clash.offer.company} for time until {formatDate(clash.askFor)} would let you finish it before you answer.
          </span>
          <ButtonLink href={offerHref(clash.offer.roleId, { more: true })} title={`Open a ready-made note asking ${clash.offer.company} for more time`} variant="secondary" icon={<AlarmClock />}>
            Ask for more time
          </ButtonLink>
          <ButtonLink href={practiceSetupHref({ job: clash.offer.roleId, call: "time" })} title="Rehearse asking for more time out loud before you call" variant="secondary" icon={<Handshake />}>
            Practice asking for time
          </ButtonLink>
        </div>
      ) : null}
    </FoldCard>
  );
}
