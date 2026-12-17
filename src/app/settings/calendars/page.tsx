import { CalendarSearch, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { CalendarSetupHelp } from "@/components/calendar-setup-help";
import { SubmitButton } from "@/components/submit-button";
import { Banner, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { MAX_FEEDS } from "@/lib/calendar/feed-store";
import { listFeeds } from "@/lib/services/calendar-sync";
import { SettingsShell } from "../settings-nav";
import { addFeedAction, refreshFeedsAction, removeFeedAction } from "./actions";
import { AddFeedForm } from "./feed-form";
import { RefreshBanner } from "@/components/calendar-refresh-banner";

export const dynamic = "force-dynamic";

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

export default async function CalendarSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ removed?: string; error?: string; refreshed?: string; failed?: string; changed?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const feeds = await listFeeds(ctx);

  return (
    <>
      <PageHeader title="Calendars" eyebrow="Settings">
        Connect the calendars your interview invites land in. CallbackIQ reads them, lists the events that look like interviews, and you choose the job each one belongs to.
      </PageHeader>
      {sp.removed ? <Banner tone="ok">Calendar removed. Interviews already added from it stay on their jobs.</Banner> : null}
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <RefreshBanner sp={sp} />
      <SettingsShell current="/settings/calendars">
        <section className="card overflow-hidden rounded-xl border border-line bg-surface">
          <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
            <h2 className="text-lg font-bold text-ink">Connected calendars</h2>
            <div className="flex flex-wrap items-center gap-2">
              {feeds.length ? (
                <form action={refreshFeedsAction.bind(null, "/settings/calendars")}>
                  <SubmitButton title="Read your calendar feeds again now" variant="secondary" icon={<RefreshCw />} pending="Refreshing…">
                    Refresh
                  </SubmitButton>
                </form>
              ) : null}
              <Link href="/jobs/calendar" className="inline-flex min-h-10 items-center gap-2 rounded-md bg-teal px-4 text-sm font-bold text-navy hover:brightness-110">
                <CalendarSearch className="size-4" aria-hidden />
                Calendar invites
              </Link>
            </div>
          </div>
          {feeds.length ? (
            <ul className="divide-y divide-line">
              {feeds.map((f) => (
                <li key={f.id} className="flex flex-wrap items-start gap-4 px-5 py-4 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-ink">
                      {f.name} <span className="font-semibold text-muted">· {f.service}</span>
                    </div>
                    {f.lastError ? (
                      <p className="mt-1 font-semibold text-danger">{f.lastError}</p>
                    ) : (
                      <p className="mt-1 text-muted">
                        {f.lastFetchedAt ? `Read ${when.format(f.lastFetchedAt)}` : "Not read yet"}
                        {f.lastEventCount !== null ? ` · ${f.lastEventCount} ${f.lastEventCount === 1 ? "event" : "events"} in the feed` : ""}
                        {f.linked ? ` · ${f.linked} ${f.linked === 1 ? "interview" : "interviews"} followed` : ""}
                      </p>
                    )}
                  </div>
                  <form action={removeFeedAction.bind(null, f.id)}>
                    <SubmitButton title="Remove this calendar feed" variant="danger" icon={<Trash2 />} pending="Removing…">
                      Remove
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No calendars yet. Follow the steps below to get your calendar&apos;s private link, then paste it here.</p>
          )}
          <div className="border-t border-line p-5">
            {feeds.length >= MAX_FEEDS ? (
              <p className="text-sm text-muted">You have connected {MAX_FEEDS} calendars, the most allowed. Remove one to add another.</p>
            ) : (
              <AddFeedForm action={addFeedAction} disabled={false} />
            )}
          </div>
        </section>

        <section>
          <h2 className="mb-2.5 text-lg font-bold">Get your calendar&apos;s private link</h2>
          <CalendarSetupHelp />
        </section>
      </SettingsShell>
    </>
  );
}
