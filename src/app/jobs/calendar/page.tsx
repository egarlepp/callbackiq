import { CalendarClock, CircleAlert, Eye, EyeOff, MapPin, RefreshCw, Settings, Unlink, Users, Video } from "lucide-react";
import Link from "next/link";
import { RefreshBanner } from "@/components/calendar-refresh-banner";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, Chip, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { ROUND_SUGGESTIONS } from "@/lib/jobs/labels";
import { calendarInbox, LOOKBACK_DAYS, type AttentionItem, type CalendarInbox, type CandidateEvent } from "@/lib/services/calendar-sync";
import { refreshFeedsAction } from "../../settings/calendars/actions";
import { acknowledgeChangeAction, assignEventAction, unlinkEventAction } from "./actions";
import { AssignForm } from "./assign-form";

export const dynamic = "force-dynamic";

const timeFmt = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });

const STATE_LABELS: Record<AttentionItem["state"], string> = { ok: "Changed", cancelled: "Cancelled", missing: "Gone from calendar" };

function CandidateCard({ c, jobs }: { c: CandidateEvent; jobs: CalendarInbox["jobs"] }) {
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-start gap-4 border-b border-line px-5 py-4">
        <CalendarClock className="mt-1 size-5 shrink-0 text-accent-text" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold text-ink">{c.summary}</h3>
          <p className="text-sm font-semibold text-ink">
            {c.when}
            {c.allDay ? " (all day)" : ""}
            {c.theirTime ? <span className="font-normal text-muted"> · {c.theirTime} their time</span> : null}
            <span className="font-normal text-muted"> · {c.feedName}</span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
            {c.invited.length ? (
              <span className="inline-flex items-center gap-1.5">
                <Users className="size-3.5" aria-hidden />
                {c.invited.join(", ")}
              </span>
            ) : null}
            {c.meetingUrl ? (
              <span className="inline-flex items-center gap-1.5">
                <Video className="size-3.5" aria-hidden />
                Meeting link included
              </span>
            ) : c.location ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-3.5" aria-hidden />
                {c.location}
              </span>
            ) : null}
          </div>
          {c.reasons.length ? <p className="mt-1.5 text-[13px] text-muted">Why it is listed: {c.reasons.join("; ")}.</p> : null}
        </div>
        {c.suggestion ? <Chip tone="people">Suggested: {c.suggestion.label}</Chip> : null}
      </div>
      <div className="px-5 py-4">
        <AssignForm
          action={assignEventAction}
          uid={c.uid}
          jobs={jobs}
          suggestedRoleId={c.suggestion?.roleId ?? null}
          roundName={c.roundName}
          interviewers={c.interviewers}
        />
      </div>
    </Card>
  );
}

function CandidateList({ title, items, jobs }: { title: string; items: readonly CandidateEvent[]; jobs: CalendarInbox["jobs"] }) {
  if (!items.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-bold text-ink">{title}</h2>
      <ol className="flex flex-col gap-4">
        {items.map((c) => (
          <li key={c.uid}>
            <CandidateCard c={c} jobs={jobs} />
          </li>
        ))}
      </ol>
    </section>
  );
}

export default async function CalendarInvitesPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string; error?: string; refreshed?: string; failed?: string; changed?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const all = sp.all === "1";
  const inbox = await calendarInbox(ctx, { all });
  const refresh = refreshFeedsAction.bind(null, "/jobs/calendar");

  if (!inbox.feeds.length) {
    return (
      <>
        <PageHeader title="Calendar invites" eyebrow="Jobs">
          Pick interviews straight from your Google or Outlook calendar instead of typing them in.
        </PageHeader>
        <Card>
          <div className="flex flex-col items-start gap-3 text-sm">
            <p>No calendar connected yet. Connect one in Settings: it takes a minute, and the steps are on that page.</p>
            <ButtonLink title="Add a calendar feed in Settings" href="/settings/calendars" icon={<Settings />}>
              Connect a calendar
            </ButtonLink>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <datalist id="round-names">
        {ROUND_SUGGESTIONS.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <PageHeader
        title="Calendar invites"
        eyebrow="Jobs"
        actions={
          <>
            <form action={refresh}>
              <SubmitButton title="Read your calendar feeds again now" variant="secondary" icon={<RefreshCw />} pending="Refreshing…">
                Refresh
              </SubmitButton>
            </form>
            <ButtonLink title="Manage your calendar feeds in Settings" href="/settings/calendars" variant="ghost" icon={<Settings />}>
              Calendars
            </ButtonLink>
          </>
        }
      >
        Events from {inbox.feeds.map((f) => f.name).join(" and ")} that look like interviews, coming up and from the past {LOOKBACK_DAYS / 7} weeks. Choose the job for each one; nothing is added until you do.
        {inbox.fetchedAt ? ` Last read at ${timeFmt.format(inbox.fetchedAt)}.` : ""}
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <RefreshBanner sp={sp} />
      {inbox.feeds.some((f) => f.lastError) ? (
        <Banner tone="warn">
          {inbox.feeds
            .filter((f) => f.lastError)
            .map((f) => `${f.name}: ${f.lastError}`)
            .join(" ")}
        </Banner>
      ) : null}

      <div className="flex flex-col gap-6">
        {inbox.attention.length ? (
          <Card title="Changed in your calendar" padded={false}>
            <ul className="divide-y divide-line">
              {inbox.attention.map((a) => (
                <li key={a.roundId} className="flex flex-wrap items-start gap-4 px-5 py-4 text-sm">
                  <CircleAlert className={`mt-0.5 size-4 shrink-0 ${a.state === "ok" ? "text-accent-text" : "text-danger"}`} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-ink">
                      <Link href={`/jobs/${a.roleId}#interviews`} className="hover:underline">
                        {a.round}, {a.job}
                      </Link>{" "}
                      <Chip tone={a.state === "ok" ? undefined : "danger"}>{STATE_LABELS[a.state]}</Chip>
                    </div>
                    {a.note ? <p className="mt-1">{a.note}</p> : null}
                    {a.state !== "ok" ? <p className="mt-1 text-muted">The interview is still on the job. Delete it there if it is not happening, or stop following the invite.</p> : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {a.note ? (
                      <form action={acknowledgeChangeAction.bind(null, null, a.roundId)}>
                        <SubmitButton title="Accept the change from the calendar invite" variant="secondary" icon={<Eye />} pending="Saving…">
                          Got it
                        </SubmitButton>
                      </form>
                    ) : null}
                    {a.state !== "ok" ? (
                      <form action={unlinkEventAction.bind(null, null, a.roundId)}>
                        <SubmitButton title="Stop updating this interview from its calendar invite" variant="ghost" icon={<Unlink />} pending="Saving…">
                          Stop following
                        </SubmitButton>
                      </form>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {!inbox.fetchedAt ? (
          <Card>
            <p className="text-sm">Your calendars have not been read since you unlocked. Click Refresh to read them now.</p>
          </Card>
        ) : inbox.candidates.length ? (
          <>
            <CandidateList title="Coming up" items={inbox.candidates.filter((c) => !c.past)} jobs={inbox.jobs} />
            <CandidateList title={`Earlier (past ${LOOKBACK_DAYS / 7} weeks)`} items={inbox.candidates.filter((c) => c.past)} jobs={inbox.jobs} />
          </>
        ) : (
          <Card>
            <p className="text-sm">
              No events {all ? "" : "that look like interviews "}to add, coming up or from the past {LOOKBACK_DAYS / 7} weeks.
              {inbox.assigned ? ` ${inbox.assigned} ${inbox.assigned === 1 ? "is" : "are"} already on a job.` : ""} A just-booked interview can take a while to reach the feed; add it by hand
              on the job page if you can&apos;t wait.
            </p>
          </Card>
        )}

        {inbox.fetchedAt ? (
          <p className="text-sm text-muted">
            {all ? (
              <Link href="/jobs/calendar" className="inline-flex items-center gap-1.5 font-bold text-accent-text">
                <EyeOff className="size-4" aria-hidden />
                Show likely interviews only
              </Link>
            ) : inbox.hidden ? (
              <Link href="/jobs/calendar?all=1" className="inline-flex items-center gap-1.5 font-bold text-accent-text">
                <Eye className="size-4" aria-hidden />
                Show {inbox.hidden} other {inbox.hidden === 1 ? "event" : "events"}
              </Link>
            ) : null}{" "}
            Events you don&apos;t add are not saved, and nothing from your calendar is sent to Claude.
          </p>
        ) : null}
      </div>
    </>
  );
}
