import { Gift, History, Trash2 } from "lucide-react";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, Chip, PageHeader } from "@/components/ui";
import { negotiationAi } from "@/lib/app/negotiation-ai";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { formatDate, localIsoDate } from "@/lib/jobs/calendar";
import { CALLS, isCallKind, isManner, MANNER_LABELS } from "@/lib/jobs/negotiation";
import { offerHref, practiceCallHref, practiceSetupHref } from "@/lib/links";
import { listPractices, shareable, type PracticeSummary } from "@/lib/services/negotiation";
import { getOffer, liveOffers } from "@/lib/services/offers";
import { deletePracticeAction } from "./actions";
import { PracticeSetup } from "./setup";

export const dynamic = "force-dynamic";

function PastPractices({ practices }: { practices: readonly PracticeSummary[] }) {
  return (
    <Card title="Earlier practices" icon={<History />} padded={false} className="mt-6">
      <ul>
        {practices.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 text-sm first:border-t-0">
            <Link href={practiceCallHref(p.id)} title={p.ended ? "See how this call went" : "Go on with this call"} className="min-w-60 flex-1 hover:underline">
              <span className="font-bold text-ink">{CALLS[p.kind].label}</span>{" "}
              <span className="text-muted">
                {p.company} · {MANNER_LABELS[p.manner].toLowerCase()} recruiter · {formatDate(localIsoDate(p.createdAt))}
              </span>
            </Link>
            <Chip tone={p.withAi ? "product" : undefined}>{p.withAi ? "With the AI" : "On your own"}</Chip>
            <span className="w-32 text-muted">{!p.ended ? "Not finished" : p.checked ? `${p.met} of ${p.checked} checks met` : "Not checked yet"}</span>
            <form action={deletePracticeAction.bind(null, p.id)}>
              <SubmitButton title="Delete this practice and what was said in it" icon={<Trash2 />} iconOnly>
                Delete practice
              </SubmitButton>
            </form>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default async function NegotiationSetupPage({ searchParams }: { searchParams: Promise<{ job?: string; call?: string; manner?: string; error?: string }> }) {
  const sp = await searchParams;
  const { db } = (await requireUnlocked()).database;
  const live = liveOffers(db);
  const picked = live.find((o) => o.roleId === sp.job) ?? live[0];
  const offer = picked ? getOffer(db, picked.roleId) : null;
  const crumbs = [{ label: "Offers", href: "/jobs/offers" }, ...(picked ? [{ label: picked.company, href: offerHref(picked.roleId) }] : [])];

  if (!picked || !offer)
    return (
      <>
        <PageHeader title="Practice negotiating" crumbs={crumbs}>
          Rehearse a pay conversation out loud before you have it.
        </PageHeader>
        <Card title="No offer to practice with yet" icon={<Gift />}>
          <p className="mb-4 text-sm">A practice is about one of your offers: its terms, what you&apos;ll ask for and the number you won&apos;t go below. Write the offer down first.</p>
          <ButtonLink href="/jobs/offers/new" title="Write down an offer one of your jobs made" icon={<Gift />}>
            Add an offer
          </ButtonLink>
        </Card>
      </>
    );

  const kind = isCallKind(sp.call) ? sp.call : "more";
  const manner = isManner(sp.manner) ? sp.manner : "friendly";
  const share = shareable(offer);
  const practices = listPractices(db, [picked.roleId]);
  return (
    <>
      <PageHeader title="Practice negotiating" crumbs={crumbs}>
        Rehearse one pay conversation out loud for {picked.role} at {picked.company}. Nothing you agree to in a practice changes your offer.
      </PageHeader>
      {sp.error ? <Banner tone="error">{friendlyError(sp.error)}</Banner> : null}
      {live.length > 1 ? (
        <nav aria-label="Which offer" className="mb-6 flex flex-wrap items-center gap-2 text-sm">
          <span className="mr-1 font-bold text-ink">Which offer</span>
          {live.map((o) => (
            <Link
              key={o.roleId}
              href={practiceSetupHref({ job: o.roleId, call: kind, manner })}
              title={`Practice for ${o.role} at ${o.company}`}
              aria-current={o.roleId === picked.roleId ? "true" : undefined}
              className={`rounded-full border px-3.5 py-1.5 font-bold ${o.roleId === picked.roleId ? "border-accent bg-accent text-on-accent" : "border-line-2 text-muted hover:text-ink"}`}
            >
              {o.company}
            </Link>
          ))}
        </nav>
      ) : null}
      <PracticeSetup
        key={`${picked.roleId}:${kind}:${manner}`}
        roleId={picked.roleId}
        company={picked.company}
        start={{ kind, manner }}
        terms={share.terms.map((t) => `${t.label} ${t.value}`).join(", ")}
        asks={share.asks.map((a) => `${a.label} ${a.value}`).join(", ") + (share.asks.some((a) => a.reason) ? ", and why" : "")}
        ai={await negotiationAi()}
      />
      {practices.length ? <PastPractices practices={practices} /> : null}
    </>
  );
}
