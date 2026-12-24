import { Gift, Handshake, Info, Plus, Scale, ShieldCheck, TrendingUp, Wallet } from "lucide-react";
import { ButtonLink, Card, MetricCard, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { practiceSetupHref } from "@/lib/links";
import { localIsoDate } from "@/lib/jobs/calendar";
import { companyLook } from "@/lib/jobs/company-look";
import { equityFallToFlip, formatMoney, worth } from "@/lib/jobs/offer";
import { jobFitSummaries } from "@/lib/services/job-fit";
import { listJobs } from "@/lib/services/jobs";
import { getCompareSettings, interviewsAhead, liveOffers } from "@/lib/services/offers";
import { JobsTabs } from "../jobs-tabs";
import { CompareCard, type CompareColumn } from "./compare-card";
import { DeadlineCard } from "./deadline-card";

export const dynamic = "force-dynamic";

/** The three things the numbers say: who pays most, who pays most for certain, and what would change the order. */
function PayMetrics({ columns, currency }: { columns: readonly CompareColumn[]; currency: string }) {
  const priced = columns.filter((c) => c.terms.base !== null).map((c) => ({ name: c.company, worth: worth(c.terms, c.terms.rate) }));
  const money = (n: number) => formatMoney(n, currency);
  const [first, second] = [...priced].sort((a, b) => b.worth.yearOne - a.worth.yearOne);
  const [sure, sureNext] = [...priced].sort((a, b) => b.worth.certain - a.worth.certain);
  if (!first || !sure) return null;
  if (!second || !sureNext) {
    return (
      <div className="grid gap-3 md:grid-cols-3">
        <MetricCard icon={<TrendingUp />} label={`${first.name}, year one`} value={money(first.worth.yearOne)} detail={`${money(first.worth.later)} in later years`} />
        <MetricCard icon={<ShieldCheck />} label="Certain" value={money(first.worth.certain)} detail="without the bonus or equity" />
        <MetricCard icon={<Wallet />} label="Nothing to compare it with yet" value="Add your pay today" detail="See what moving is worth" href="/jobs/offers/today" title="Write down what your job pays today" />
      </div>
    );
  }
  const fall = equityFallToFlip(first.worth, second.worth);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <MetricCard icon={<TrendingUp />} label="Highest total" value={first.name} detail={`${money(first.worth.yearOne - second.worth.yearOne)} more in year one than ${second.name}`} />
      <MetricCard icon={<ShieldCheck />} label="Highest certain pay" value={sure.name} detail={`${money(sure.worth.certain - sureNext.worth.certain)} more you can count on than ${sureNext.name}`} />
      {fall !== null ? (
        <MetricCard icon={<Scale />} label={`${second.name} pays more if`} value={`Equity falls ${fall}% or more`} detail={`at ${first.name}, from what it is worth today`} />
      ) : (
        <MetricCard icon={<Scale />} label="If share prices fall" value={`${first.name} still pays most`} detail={first.worth.equity > 0 ? "Even if its equity is worth nothing" : "None of its total is equity"} />
      )}
    </div>
  );
}

export default async function OffersPage() {
  const { db } = (await requireUnlocked()).database;
  const now = localIsoDate(new Date());
  const offers = liveOffers(db);
  const { weights, currency, today } = getCompareSettings(db);
  const columns: CompareColumn[] = offers.map((o) => ({ key: o.roleId, roleId: o.roleId, company: o.company, role: o.role, look: o.look, terms: o.terms, ratings: o.ratings, answerBy: o.terms.answerBy }));
  if (today)
    columns.push({
      key: "today",
      roleId: null,
      company: today.company ?? "Your job today",
      role: today.role ?? "Where you are now",
      look: companyLook(today.company ?? "Your job today", null, null),
      terms: { ...today, rate: 1 },
      ratings: today.ratings,
      answerBy: null,
    });
  const analyzed = [...jobFitSummaries(db).values()].filter((f) => f.readiness).length;

  return (
    <>
      <PageHeader
        title="Jobs"
        actions={
          <>
            {today || !offers.length ? null : (
              <ButtonLink href="/jobs/offers/today" title="Write down what your job pays today, to hold offers against" variant="secondary" icon={<Wallet />}>
                Add your pay today
              </ButtonLink>
            )}
            {offers.length ? (
              <ButtonLink href={practiceSetupHref()} title="Rehearse a pay conversation out loud before you have it" variant="secondary" icon={<Handshake />}>
                Practice negotiating
              </ButtonLink>
            ) : null}
            <ButtonLink href="/jobs/offers/new" title="Write down an offer one of your jobs made" icon={<Plus />}>
              Add an offer
            </ButtonLink>
          </>
        }
      >
        Offers side by side, what each is worth and when you have to answer. It stays on this computer, unless you tick some of it for the AI in a negotiation practice.
      </PageHeader>
      <JobsTabs active="offers" jobs={listJobs(db, now).length} analyzed={analyzed} offers={offers.length} />
      {offers.length ? (
        <div className="space-y-6">
          <DeadlineCard offers={offers} interviews={interviewsAhead(db, now)} today={now} />
          <PayMetrics columns={columns} currency={currency} />
          <CompareCard columns={columns} weights={weights} currency={currency} today={now} />
          <p className="flex items-start gap-2 text-xs text-muted">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>Before tax, and with no cost-of-living adjustment. Offers in another currency use a rate you type in. Anything they agreed to is counted in. The AI plays no part on this page.</span>
          </p>
        </div>
      ) : (
        <Card title="No offers to answer yet" icon={<Gift />}>
          <p className="text-sm">
            When a job makes you an offer, write it down here. You get its deadline on Home and on the job&apos;s calendar, what it is worth in year one and later, and a place to plan what you will ask for. A second offer, or your pay today, gives you something to hold it against.
          </p>
        </Card>
      )}
    </>
  );
}
